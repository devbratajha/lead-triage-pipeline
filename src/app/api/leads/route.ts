import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { queryFilteredLeads } from "@/db/queries";
import { leads } from "@/db/schema";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const statusParam = searchParams.get("status");
    const query = searchParams.get("q");

    const db = getDb();

    const statusRows = await db
      .select({
        status: leads.status,
        count: sql<number>`count(*)::int`,
      })
      .from(leads)
      .groupBy(leads.status);

    const counts: Record<string, number> = {
      ALL: 0,
      AUTO_QUALIFIED: 0,
      NEEDS_REVIEW: 0,
      APPROVED: 0,
      REJECTED: 0,
    };

    for (const row of statusRows) {
      counts[row.status] = row.count;
      counts.ALL += row.count;
    }

    const { items } = await queryFilteredLeads({
      status: statusParam,
      query,
      limit: 200,
    });

    return NextResponse.json({ leads: items, counts });
  } catch (err) {
    console.error("GET /api/leads failed:", err);
    return NextResponse.json(
      { error: "Failed to load leads from database." },
      { status: 500 }
    );
  }
}
