import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { leads } from "@/db/schema";

const VALID_STATUSES = new Set(["AUTO_QUALIFIED", "NEEDS_REVIEW", "APPROVED", "REJECTED"]);

export async function queryFilteredLeads(params: {
  status?: string | null;
  query?: string | null;
  limit?: number;
}) {
  const statusParam = (params.status ?? "ALL").toUpperCase();
  const query = (params.query ?? "").trim().toLowerCase();
  const limit = params.limit ?? 200;

  const db = getDb();
  let items = await db
    .select()
    .from(leads)
    .where(VALID_STATUSES.has(statusParam) ? eq(leads.status, statusParam) : undefined)
    .orderBy(desc(leads.createdAt))
    .limit(limit);

  if (query.length > 0) {
    items = items.filter((item) => {
      const haystacks = [
        item.id,
        item.rawText,
        item.source,
        item.externalId ?? "",
        item.extracted.contact_name ?? "",
        item.extracted.email ?? "",
        item.extracted.company_name ?? "",
        item.extracted.company_domain ?? "",
        item.extracted.summary ?? "",
      ];
      return haystacks.some((h) => h.toLowerCase().includes(query));
    });
  }

  return { items, normalizedStatus: VALID_STATUSES.has(statusParam) ? statusParam : "ALL" };
}
