import { randomUUID } from "node:crypto";
import { desc } from "drizzle-orm";
import { NextResponse } from "next/server";
import Papa from "papaparse";
import { getDb } from "@/db";
import { batches, batchRows } from "@/db/schema";
import { validateIngestPayload } from "@/lib/validation";

export const dynamic = "force-dynamic";

const MAX_CSV_ROWS = 200;

export async function GET() {
  try {
    const db = getDb();
    const recent = await db
      .select()
      .from(batches)
      .orderBy(desc(batches.createdAt))
      .limit(10);
    return NextResponse.json({ batches: recent });
  } catch (err) {
    console.error("GET /api/batches failed:", err);
    return NextResponse.json({ error: "Failed to load batches." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    let csvText = "";
    let filename = "upload.csv";

    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file");
      if (!file || !(file instanceof File)) {
        return NextResponse.json(
          { error: "Missing CSV file in 'file' form field." },
          { status: 400 }
        );
      }
      filename = file.name || "upload.csv";
      csvText = await file.text();
    } else {
      const body = await request.json().catch(() => null);
      if (!body || typeof body.csv_text !== "string") {
        return NextResponse.json(
          { error: "Provide either a multipart 'file' CSV or JSON { csv_text }." },
          { status: 400 }
        );
      }
      csvText = body.csv_text;
      if (typeof body.filename === "string" && body.filename.trim()) {
        filename = body.filename.trim();
      }
    }

    if (!csvText.trim()) {
      return NextResponse.json({ error: "Uploaded CSV file is empty." }, { status: 400 });
    }

    const parsed = Papa.parse<Record<string, unknown>>(csvText, {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: (header) => header.trim().toLowerCase(),
    });

    const headers = parsed.meta.fields ?? [];
    const missingHeaders = ["source", "raw_text"].filter((h) => !headers.includes(h));
    if (missingHeaders.length > 0) {
      return NextResponse.json(
        {
          error: `Invalid CSV headers. Missing required column(s): ${missingHeaders.join(", ")}. Expected columns: source, raw_text, and optional external_id.`,
        },
        { status: 400 }
      );
    }

    if (parsed.data.length === 0) {
      return NextResponse.json(
        { error: "CSV contains valid headers but zero data rows." },
        { status: 400 }
      );
    }

    if (parsed.data.length > MAX_CSV_ROWS) {
      return NextResponse.json(
        { error: `CSV exceeds maximum supported batch size of ${MAX_CSV_ROWS} rows.` },
        { status: 400 }
      );
    }

    const parseErrorByRow = new Map<number, string>();
    for (const err of parsed.errors) {
      if (typeof err.row === "number" && !parseErrorByRow.has(err.row)) {
        parseErrorByRow.set(err.row, err.message);
      }
    }

    const batchId = `batch_${randomUUID().slice(0, 12)}`;
    const rowRecords: Array<typeof batchRows.$inferInsert> = [];
    let failedCount = 0;
    let pendingCount = 0;

    parsed.data.forEach((rawRow, idx) => {
      const rowNumber = idx + 1;
      const parseErr = parseErrorByRow.get(idx);
      const hasExtraCols = Array.isArray(rawRow.__parsed_extra) && rawRow.__parsed_extra.length > 0;

      if (parseErr || hasExtraCols) {
        failedCount++;
        rowRecords.push({
          batchId,
          rowNumber,
          source: typeof rawRow.source === "string" ? rawRow.source : null,
          externalId: typeof rawRow.external_id === "string" ? rawRow.external_id : null,
          rawText: typeof rawRow.raw_text === "string" ? rawRow.raw_text : null,
          status: "FAILED",
          errorMessage: parseErr ?? "Malformed CSV row (unexpected extra columns).",
        });
        return;
      }

      const sourceVal = typeof rawRow.source === "string" ? rawRow.source.trim() : "";
      if (!sourceVal) {
        failedCount++;
        rowRecords.push({
          batchId,
          rowNumber,
          source: null,
          externalId: typeof rawRow.external_id === "string" ? rawRow.external_id : null,
          rawText: typeof rawRow.raw_text === "string" ? rawRow.raw_text : null,
          status: "FAILED",
          errorMessage: "Row rejected: 'source' column is empty.",
        });
        return;
      }

      const validated = validateIngestPayload({
        source: sourceVal,
        raw_text: rawRow.raw_text,
        external_id: rawRow.external_id,
      });

      if (!validated.ok) {
        failedCount++;
        rowRecords.push({
          batchId,
          rowNumber,
          source: sourceVal,
          externalId: typeof rawRow.external_id === "string" ? rawRow.external_id : null,
          rawText: typeof rawRow.raw_text === "string" ? rawRow.raw_text : null,
          status: "FAILED",
          errorMessage: validated.error,
        });
        return;
      }

      pendingCount++;
      rowRecords.push({
        batchId,
        rowNumber,
        source: validated.data.source,
        externalId: validated.data.external_id,
        rawText: validated.data.raw_text,
        status: "PENDING",
      });
    });

    const initialBatchStatus =
      pendingCount === 0
        ? failedCount > 0
          ? "COMPLETED_WITH_ERRORS"
          : "COMPLETED"
        : "PROCESSING";

    const db = getDb();
    const [createdBatch] = await db
      .insert(batches)
      .values({
        id: batchId,
        filename,
        totalRows: rowRecords.length,
        processedRows: failedCount,
        succeededRows: 0,
        failedRows: failedCount,
        duplicateRows: 0,
        status: initialBatchStatus,
      })
      .returning();

    const insertedRows = await db.insert(batchRows).values(rowRecords).returning();

    return NextResponse.json(
      { batch: createdBatch, rows: insertedRows },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/batches failed:", err);
    return NextResponse.json(
      { error: "Failed to parse or queue CSV batch." },
      { status: 500 }
    );
  }
}
