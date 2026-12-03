import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { auditLogs, leads } from "@/db/schema";
import { enrichLead } from "@/lib/enrichment";
import { extractLeadWithLlm } from "@/lib/llm";
import { computeDeterministicTriage } from "@/lib/triage";
import type { IngestApiResponse, LeadStatus } from "@/lib/types";
import { computeLeadHash, type ValidatedIngestInput } from "@/lib/validation";
import { deliverOutboundWebhook } from "@/lib/webhook";

/**
 * Executes the full single-lead intake pipeline:
 * 1. Deduplication check (external_id or normalized content hash)
 * 2. Gemini structured extraction + Zod validation + fallback
 * 3. Live DNS/MX & SSRF-protected website enrichment
 * 4. Deterministic triage routing
 * 5. Persistence + audit trail + outbound webhook (if AUTO_QUALIFIED)
 */
export async function processLeadPipeline(
  input: ValidatedIngestInput,
  options?: { batchId?: string | null }
): Promise<IngestApiResponse> {
  const db = getDb();
  const contentHash = computeLeadHash(input.source, input.raw_text);

  // 1. Check for existing duplicate by external_id (if supplied) or contentHash.
  let existing = input.external_id
    ? (
        await db
          .select()
          .from(leads)
          .where(eq(leads.externalId, input.external_id))
          .limit(1)
      )[0]
    : undefined;

  if (!existing) {
    existing = (
      await db
        .select()
        .from(leads)
        .where(eq(leads.contentHash, contentHash))
        .limit(1)
    )[0];
  }

  if (existing) {
    await db
      .update(leads)
      .set({
        duplicateHits: sql`${leads.duplicateHits} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(leads.id, existing.id));

    await db.insert(auditLogs).values({
      leadId: existing.id,
      stage: "DEDUPE",
      outcome: "SKIPPED",
      message: `Duplicate lead submission detected (source=${input.source}); returned existing record.`,
      metadata: {
        content_hash: contentHash,
        external_id: input.external_id,
      },
    });

    return {
      lead_id: existing.id,
      status: existing.status as LeadStatus,
      extracted: existing.extracted,
      enrichment: existing.enrichment,
      routing_reason: existing.routingReason,
      duplicate: true,
    };
  }

  const leadId = `lead_${randomUUID().slice(0, 12)}`;

  // 2. Structured LLM extraction with retry + safe fallback
  const llmOutcome = await extractLeadWithLlm(input.source, input.raw_text);

  // 3. Live external enrichment with SSRF protection and graceful degradation
  const enrichment = await enrichLead(llmOutcome.extracted);

  // 4. Deterministic triage routing
  const triage = computeDeterministicTriage({
    rawText: input.raw_text,
    extracted: llmOutcome.extracted,
    enrichment,
    llmFallback: llmOutcome.fallbackUsed,
    llmError: llmOutcome.error,
  });

  // 5. Persist lead + step-by-step audit trace (handle rare concurrent duplicate race cleanly)
  try {
    await db.insert(leads).values({
      id: leadId,
      contentHash,
      externalId: input.external_id,
      source: input.source,
      rawText: input.raw_text,
      status: triage.status,
      extracted: llmOutcome.extracted,
      enrichment,
      routingReason: triage.routing_reason,
      webhookStatus: "NOT_TRIGGERED",
      batchId: options?.batchId ?? null,
    });
  } catch (insertErr: unknown) {
    const pgCode =
      typeof insertErr === "object" && insertErr !== null && "code" in insertErr
        ? String((insertErr as { code: unknown }).code)
        : "";
    if (pgCode === "23505") {
      const winner = (
        await db.select().from(leads).where(eq(leads.contentHash, contentHash)).limit(1)
      )[0];
      if (winner) {
        return {
          lead_id: winner.id,
          status: winner.status as LeadStatus,
          extracted: winner.extracted,
          enrichment: winner.enrichment,
          routing_reason: winner.routingReason,
          duplicate: true,
        };
      }
    }
    throw insertErr;
  }

  await db.insert(auditLogs).values([
    {
      leadId,
      stage: "INGEST",
      outcome: "SUCCESS",
      message: `Lead ingested from channel '${input.source}'.`,
      metadata: { external_id: input.external_id, batch_id: options?.batchId ?? null },
    },
    {
      leadId,
      stage: "LLM_EXTRACT",
      outcome: llmOutcome.fallbackUsed ? "WARN" : "SUCCESS",
      message: llmOutcome.fallbackUsed
        ? `LLM fallback used after ${llmOutcome.attempts} attempt(s): ${llmOutcome.error}`
        : `Extracted structured fields via Gemini in ${llmOutcome.attempts} attempt(s).`,
      metadata: {
        intent: llmOutcome.extracted.intent,
        confidence_score: llmOutcome.extracted.confidence_score,
        missing_fields: llmOutcome.extracted.missing_fields,
      },
    },
    {
      leadId,
      stage: "ENRICHMENT",
      outcome: enrichment.enrichment_errors.length > 0 ? "WARN" : "SUCCESS",
      message:
        enrichment.enrichment_errors.length > 0
          ? `Enrichment completed with ${enrichment.enrichment_errors.length} warning(s).`
          : "Live DNS/MX and website verification completed cleanly.",
      metadata: { ...enrichment },
    },
    {
      leadId,
      stage: "TRIAGE",
      outcome: "SUCCESS",
      message: triage.routing_reason,
      metadata: { status: triage.status },
    },
  ]);

  // 6. Trigger outbound webhook automatically if AUTO_QUALIFIED
  if (triage.status === "AUTO_QUALIFIED") {
    await deliverOutboundWebhook({
      leadId,
      status: triage.status,
      source: input.source,
      externalId: input.external_id,
      extracted: llmOutcome.extracted,
      enrichment,
      routingReason: triage.routing_reason,
    });
  }

  return {
    lead_id: leadId,
    status: triage.status,
    extracted: llmOutcome.extracted,
    enrichment,
    routing_reason: triage.routing_reason,
  };
}
