import { NextResponse } from "next/server";
import { processLeadPipeline } from "@/lib/pipeline";
import { validateIngestPayload } from "@/lib/validation";

export const maxDuration = 60;

export async function GET() {
  return NextResponse.json(
    {
      status: "ok",
      endpoint: "/api/ingest",
      message: "Send a POST request with JSON { source, raw_text } to ingest a lead.",
      example: {
        source: "email",
        raw_text:
          "Hey team, I am Rohan from Vercel (vercel.com). Looking to automate invoice processing ASAP. Reach me at rohan@vercel.com",
      },
    },
    { status: 200 }
  );
}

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
