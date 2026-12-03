import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { auditLogs, leads, settings } from "@/db/schema";
import { assertSafePublicUrl } from "@/lib/enrichment";
import type { EnrichmentResult, ExtractedLead, LeadStatus, WebhookStatus } from "@/lib/types";

export const WEBHOOK_SETTING_KEY = "outbound_webhook_url";
const WEBHOOK_TIMEOUT_MS = 8_000;

export interface WebhookLeadPayload {
  event: "lead.qualified";
  lead_id: string;
  status: LeadStatus;
  source: string;
  external_id: string | null;
  extracted: ExtractedLead;
  enrichment: EnrichmentResult;
  routing_reason: string;
  triggered_at: string;
}

export async function getConfiguredWebhookUrl(): Promise<string | null> {
  const db = getDb();
  const rows = await db
    .select()
    .from(settings)
    .where(eq(settings.key, WEBHOOK_SETTING_KEY))
    .limit(1);

  const value = rows[0]?.value?.trim();
  return value && value.length > 0 ? value : null;
}

function formatWebhookBody(targetUrl: URL, payload: WebhookLeadPayload): string {
  const host = targetUrl.hostname.toLowerCase();
  const summaryLine = `Qualified Lead [${payload.status}] (${payload.lead_id}): ${
    payload.extracted.contact_name ?? "Unknown contact"
  } @ ${payload.extracted.company_name ?? payload.extracted.company_domain ?? "Unknown company"} — ${
    payload.extracted.summary
  }`;

  if (host === "discord.com" || host === "discordapp.com" || host.endsWith(".discord.com")) {
    return JSON.stringify({
      content: summaryLine.slice(0, 1900),
      ...payload,
    });
  }

  if (host === "hooks.slack.com") {
    return JSON.stringify({
      text: summaryLine,
      ...payload,
    });
  }

  return JSON.stringify(payload);
}

export interface WebhookDeliveryResult {
  webhookStatus: WebhookStatus;
  responseCode: number | null;
  error: string | null;
}

/**
 * Delivers a qualified lead JSON payload to the configured outbound webhook URL,
 * persists the delivery outcome on the lead record, and appends an audit log entry.
 */
export async function deliverOutboundWebhook(params: {
  leadId: string;
  status: LeadStatus;
  source: string;
  externalId: string | null;
  extracted: ExtractedLead;
  enrichment: EnrichmentResult;
  routingReason: string;
}): Promise<WebhookDeliveryResult> {
  const db = getDb();
  const webhookUrl = await getConfiguredWebhookUrl();
  const now = new Date();

  if (!webhookUrl) {
    await db
      .update(leads)
      .set({
        webhookStatus: "NO_URL",
        webhookResponseCode: null,
        webhookError: "No outbound webhook URL configured.",
        webhookLastAttemptAt: now,
        updatedAt: now,
      })
      .where(eq(leads.id, params.leadId));

    await db.insert(auditLogs).values({
      leadId: params.leadId,
      stage: "WEBHOOK",
      outcome: "SKIPPED",
      message: "Outbound webhook skipped: no destination URL configured in settings.",
    });

    return { webhookStatus: "NO_URL", responseCode: null, error: "No webhook URL configured." };
  }

  const safety = await assertSafePublicUrl(webhookUrl);
  if (!safety.safe) {
    await db
      .update(leads)
      .set({
        webhookStatus: "FAILED",
        webhookResponseCode: null,
        webhookError: safety.reason,
        webhookLastAttemptAt: now,
        updatedAt: now,
      })
      .where(eq(leads.id, params.leadId));

    await db.insert(auditLogs).values({
      leadId: params.leadId,
      stage: "WEBHOOK",
      outcome: "ERROR",
      message: `Outbound webhook blocked by URL safety check: ${safety.reason}`,
    });

    return { webhookStatus: "FAILED", responseCode: null, error: safety.reason };
  }

  const payload: WebhookLeadPayload = {
    event: "lead.qualified",
    lead_id: params.leadId,
    status: params.status,
    source: params.source,
    external_id: params.externalId,
    extracted: params.extracted,
    enrichment: params.enrichment,
    routing_reason: params.routingReason,
    triggered_at: now.toISOString(),
  };

  try {
    const res = await fetch(safety.url.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "LeadTriagePipeline/1.0",
      },
      body: formatWebhookBody(safety.url, payload),
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });

    if (!res.ok) {
      const errorText = (await res.text().catch(() => "")).slice(0, 300);
      const errMsg = `Destination returned HTTP ${res.status}${errorText ? `: ${errorText}` : ""}`;

      await db
        .update(leads)
        .set({
          webhookStatus: "FAILED",
          webhookResponseCode: res.status,
          webhookError: errMsg,
          webhookLastAttemptAt: now,
          updatedAt: now,
        })
        .where(eq(leads.id, params.leadId));

      await db.insert(auditLogs).values({
        leadId: params.leadId,
        stage: "WEBHOOK",
        outcome: "ERROR",
        message: `Outbound webhook failed (${errMsg}).`,
        metadata: { url: safety.url.origin + safety.url.pathname, status_code: res.status },
      });

      return { webhookStatus: "FAILED", responseCode: res.status, error: errMsg };
    }

    await db
      .update(leads)
      .set({
        webhookStatus: "SENT",
        webhookResponseCode: res.status,
        webhookError: null,
        webhookLastAttemptAt: now,
        updatedAt: now,
      })
      .where(eq(leads.id, params.leadId));

    await db.insert(auditLogs).values({
      leadId: params.leadId,
      stage: "WEBHOOK",
      outcome: "SUCCESS",
      message: `Outbound webhook delivered successfully (HTTP ${res.status}).`,
      metadata: { url: safety.url.origin + safety.url.pathname, status_code: res.status },
    });

    return { webhookStatus: "SENT", responseCode: res.status, error: null };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);

    await db
      .update(leads)
      .set({
        webhookStatus: "FAILED",
        webhookResponseCode: null,
        webhookError: errMsg,
        webhookLastAttemptAt: now,
        updatedAt: now,
      })
      .where(eq(leads.id, params.leadId));

    await db.insert(auditLogs).values({
      leadId: params.leadId,
      stage: "WEBHOOK",
      outcome: "ERROR",
      message: `Outbound webhook request error: ${errMsg}`,
      metadata: { url: safety.url.origin + safety.url.pathname },
    });

    return { webhookStatus: "FAILED", responseCode: null, error: errMsg };
  }
}
