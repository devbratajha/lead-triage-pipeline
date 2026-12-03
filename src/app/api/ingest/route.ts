import { NextResponse } from "next/server";
import { processLeadPipeline } from "@/lib/pipeline";
import { validateIngestPayload } from "@/lib/validation";

export const maxDuration = 60;

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const validation = validateIngestPayload(rawBody);
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  try {
    const result = await processLeadPipeline(validation.data);
    return NextResponse.json(result, { status: result.duplicate ? 200 : 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Internal pipeline error";
    console.error("POST /api/ingest failed:", err);
    return NextResponse.json(
      { error: "Failed to process lead.", details: message },
      { status: 500 }
    );
  }
}
