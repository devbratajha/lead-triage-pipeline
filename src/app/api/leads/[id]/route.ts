import { asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { auditLogs, leads } from "@/db/schema";
import { normalizeExtractedLead, ExtractedLeadSchema } from "@/lib/validation";
import { deliverOutboundWebhook } from "@/lib/webhook";
import type { LeadStatus } from "@/lib/types";

const PatchLeadSchema = z.object({
  action: z.enum(["SAVE_EDITS", "APPROVE", "REJECT"]).optional().default("SAVE_EDITS"),
  extracted: ExtractedLeadSchema.partial().optional(),
  reviewer_note: z.string().max(500).optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const db = getDb();

    const rows = await db.select().from(leads).where(eq(leads.id, id)).limit(1);
    const lead = rows[0];
    if (!lead) {
      return NextResponse.json({ error: "Lead not found." }, { status: 404 });
    }

    const trace = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.leadId, id))
      .orderBy(asc(auditLogs.createdAt), asc(auditLogs.id));

    return NextResponse.json({ lead, audit_logs: trace });
  } catch (err) {
    console.error("GET /api/leads/[id] failed:", err);
    return NextResponse.json({ error: "Failed to load lead details." }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = await request.json().catch(() => null);
    const parsed = PatchLeadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid update payload.", details: parsed.error.issues },
        { status: 400 }
      );
    }

    const db = getDb();
    const existingRows = await db.select().from(leads).where(eq(leads.id, id)).limit(1);
    const existing = existingRows[0];
    if (!existing) {
      return NextResponse.json({ error: "Lead not found." }, { status: 404 });
    }

    const updatedExtracted = parsed.data.extracted
      ? normalizeExtractedLead({
          ...existing.extracted,
          ...parsed.data.extracted,
        })
      : existing.extracted;

    const action = parsed.data.action;
    let nextStatus = existing.status as LeadStatus;
    let nextReason = existing.routingReason;

    if (action === "APPROVE") {
      nextStatus = "APPROVED";
      nextReason = parsed.data.reviewer_note
        ? `Manually APPROVED by reviewer: ${parsed.data.reviewer_note}`
        : "Manually APPROVED by reviewer from human review queue.";
    } else if (action === "REJECT") {
      nextStatus = "REJECTED";
      nextReason = parsed.data.reviewer_note
        ? `Manually REJECTED by reviewer: ${parsed.data.reviewer_note}`
        : "Manually REJECTED by reviewer from human review queue.";
    }

    const now = new Date();
    await db
      .update(leads)
      .set({
        extracted: updatedExtracted,
        status: nextStatus,
        routingReason: nextReason,
        updatedAt: now,
      })
      .where(eq(leads.id, id));

    await db.insert(auditLogs).values({
      leadId: id,
      stage: "REVIEW",
      outcome: "SUCCESS",
      message:
        action === "SAVE_EDITS"
          ? "Reviewer updated extracted lead fields."
          : `Reviewer marked lead as ${nextStatus}.`,
      metadata: {
        action,
        previous_status: existing.status,
        new_status: nextStatus,
      },
    });

    if (action === "APPROVE") {
      await deliverOutboundWebhook({
        leadId: id,
        status: nextStatus,
        source: existing.source,
        externalId: existing.externalId,
        extracted: updatedExtracted,
        enrichment: existing.enrichment,
        routingReason: nextReason,
      });
    }

    const [updatedLead] = await db.select().from(leads).where(eq(leads.id, id)).limit(1);
    const trace = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.leadId, id))
      .orderBy(asc(auditLogs.createdAt), asc(auditLogs.id));

    return NextResponse.json({ lead: updatedLead, audit_logs: trace });
  } catch (err) {
    console.error("PATCH /api/leads/[id] failed:", err);
    return NextResponse.json({ error: "Failed to update lead." }, { status: 500 });
  }
}
