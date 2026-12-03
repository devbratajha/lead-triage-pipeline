import Papa from "papaparse";
import { NextResponse } from "next/server";
import { queryFilteredLeads } from "@/db/queries";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const { items, normalizedStatus } = await queryFilteredLeads({
      status: searchParams.get("status"),
      query: searchParams.get("q"),
      limit: 500,
    });

    const csvRows = items.map((item) => ({
      lead_id: item.id,
      status: item.status,
      source: item.source,
      external_id: item.externalId ?? "",
      contact_name: item.extracted.contact_name ?? "",
      email: item.extracted.email ?? "",
      company_name: item.extracted.company_name ?? "",
      company_domain: item.extracted.company_domain ?? "",
      intent: item.extracted.intent,
      urgency: item.extracted.urgency,
      budget: item.extracted.budget ?? "",
      confidence_score: item.extracted.confidence_score,
      missing_fields: item.extracted.missing_fields.join("; "),
      summary: item.extracted.summary,
      domain_valid: item.enrichment.domain_valid,
      is_free_email: item.enrichment.is_free_email,
      website_live: item.enrichment.website_live,
      website_status_code: item.enrichment.website_status_code ?? "",
      website_title: item.enrichment.website_title ?? "",
      enrichment_errors: item.enrichment.enrichment_errors.join("; "),
      routing_reason: item.routingReason,
      webhook_status: item.webhookStatus,
      duplicate_hits: item.duplicateHits,
      created_at: item.createdAt.toISOString(),
      raw_text: item.rawText,
    }));

    const csvString = Papa.unparse(csvRows);
    const filenameTag = normalizedStatus.toLowerCase();

    return new NextResponse(csvString, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="leads-${filenameTag}.csv"`,
      },
    });
  } catch (err) {
    console.error("GET /api/export failed:", err);
    return NextResponse.json({ error: "Failed to export CSV." }, { status: 500 });
  }
}
