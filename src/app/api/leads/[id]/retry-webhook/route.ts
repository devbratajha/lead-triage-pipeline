import { asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { auditLogs, leads } from "@/db/schema";
import type { LeadStatus } from "@/lib/types";
import { deliverOutboundWebhook } from "@/lib/webhook";

export async function POST(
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

    const delivery = await deliverOutboundWebhook({
      leadId: lead.id,
      status: lead.status as LeadStatus,
      source: lead.source,
      externalId: lead.externalId,
      extracted: lead.extracted,
      enrichment: lead.enrichment,
      routingReason: lead.routingReason,
    });

    const [updatedLead] = await db.select().from(leads).where(eq(leads.id, id)).limit(1);
    const trace = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.leadId, id))
      .orderBy(asc(auditLogs.createdAt), asc(auditLogs.id));

    return NextResponse.json({ delivery, lead: updatedLead, audit_logs: trace });
  } catch (err) {
    console.error("POST /api/leads/[id]/retry-webhook failed:", err);
    return NextResponse.json({ error: "Failed to retry webhook." }, { status: 500 });
  }
}
