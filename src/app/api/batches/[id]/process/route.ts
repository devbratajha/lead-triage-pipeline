import { and, asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { batches, batchRows } from "@/db/schema";
import { processLeadPipeline } from "@/lib/pipeline";

export const maxDuration = 60;

const CONCURRENCY_LIMIT = 2;
const DEFAULT_CHUNK_SIZE = 3;
const STAGGER_MS = 250;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    const requestedChunk =
      typeof body?.chunkSize === "number" && body.chunkSize >= 1 && body.chunkSize <= 5
        ? Math.floor(body.chunkSize)
        : DEFAULT_CHUNK_SIZE;

    const db = getDb();
    const [batch] = await db.select().from(batches).where(eq(batches.id, id)).limit(1);
    if (!batch) {
      return NextResponse.json({ error: "Batch not found." }, { status: 404 });
    }

    const pendingRows = await db
      .select()
      .from(batchRows)
      .where(and(eq(batchRows.batchId, id), eq(batchRows.status, "PENDING")))
      .orderBy(asc(batchRows.rowNumber))
      .limit(requestedChunk);

    // Process pending rows with controlled concurrency (max 2 in flight) + pacing
    // to respect free-tier LLM and DNS/HTTP rate limits while isolating row errors.
    for (let i = 0; i < pendingRows.length; i += CONCURRENCY_LIMIT) {
      const slice = pendingRows.slice(i, i + CONCURRENCY_LIMIT);
      await Promise.all(
        slice.map(async (row, idx) => {
          if (idx > 0) await sleep(STAGGER_MS);
          try {
            const result = await processLeadPipeline(
              {
                source: row.source ?? "form",
                raw_text: row.rawText ?? "",
                external_id: row.externalId ?? null,
              },
              { batchId: id }
            );

            await db
              .update(batchRows)
              .set({
                status: result.duplicate ? "DUPLICATE" : "PROCESSED",
                leadId: result.lead_id,
                errorMessage: result.duplicate ? "Duplicate lead matched existing record." : null,
              })
              .where(eq(batchRows.id, row.id));
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            await db
              .update(batchRows)
              .set({
                status: "FAILED",
                errorMessage: errMsg,
              })
              .where(eq(batchRows.id, row.id));
          }
        })
      );
    }

    // Recompute exact batch counters from persisted batch_rows for consistency.
    const allRows = await db
      .select()
      .from(batchRows)
      .where(eq(batchRows.batchId, id))
      .orderBy(asc(batchRows.rowNumber));

    let succeeded = 0;
    let duplicates = 0;
    let failed = 0;
    let remaining = 0;

    for (const r of allRows) {
      if (r.status === "PROCESSED") succeeded++;
      else if (r.status === "DUPLICATE") duplicates++;
      else if (r.status === "FAILED") failed++;
      else if (r.status === "PENDING") remaining++;
    }

    const processed = allRows.length - remaining;
    const nextBatchStatus =
      remaining > 0
        ? "PROCESSING"
        : failed > 0
        ? "COMPLETED_WITH_ERRORS"
        : "COMPLETED";

    const [updatedBatch] = await db
      .update(batches)
      .set({
        processedRows: processed,
        succeededRows: succeeded,
        duplicateRows: duplicates,
        failedRows: failed,
        status: nextBatchStatus,
      })
      .where(eq(batches.id, id))
      .returning();

    return NextResponse.json({
      batch: updatedBatch,
      rows: allRows,
      remaining,
    });
  } catch (err) {
    console.error("POST /api/batches/[id]/process failed:", err);
    return NextResponse.json({ error: "Failed to process batch chunk." }, { status: 500 });
  }
}
