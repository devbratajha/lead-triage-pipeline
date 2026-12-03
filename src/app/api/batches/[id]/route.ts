import { asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { batches, batchRows } from "@/db/schema";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const db = getDb();

    const [batch] = await db.select().from(batches).where(eq(batches.id, id)).limit(1);
    if (!batch) {
      return NextResponse.json({ error: "Batch not found." }, { status: 404 });
    }

    const rows = await db
      .select()
      .from(batchRows)
      .where(eq(batchRows.batchId, id))
      .orderBy(asc(batchRows.rowNumber));

    return NextResponse.json({ batch, rows });
  } catch (err) {
    console.error("GET /api/batches/[id] failed:", err);
    return NextResponse.json({ error: "Failed to fetch batch status." }, { status: 500 });
  }
}
