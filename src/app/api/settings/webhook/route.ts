import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { settings } from "@/db/schema";
import { assertSafePublicUrl } from "@/lib/enrichment";
import { getConfiguredWebhookUrl, WEBHOOK_SETTING_KEY } from "@/lib/webhook";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const url = await getConfiguredWebhookUrl();
    return NextResponse.json({ url });
  } catch (err) {
    console.error("GET /api/settings/webhook failed:", err);
    return NextResponse.json({ error: "Failed to load webhook setting." }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body.url !== "string") {
      return NextResponse.json(
        { error: "Field 'url' must be a string (use empty string to clear)." },
        { status: 400 }
      );
    }

    const trimmed = body.url.trim();
    const db = getDb();

    if (trimmed.length === 0) {
      await db.delete(settings).where(eq(settings.key, WEBHOOK_SETTING_KEY));
      return NextResponse.json({ url: null });
    }

    const safety = await assertSafePublicUrl(trimmed);
    if (!safety.safe) {
      return NextResponse.json(
        { error: `Invalid or unsafe webhook URL: ${safety.reason}` },
        { status: 400 }
      );
    }

    const normalizedUrl = safety.url.toString();
    await db
      .insert(settings)
      .values({
        key: WEBHOOK_SETTING_KEY,
        value: normalizedUrl,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: settings.key,
        set: {
          value: normalizedUrl,
          updatedAt: new Date(),
        },
      });

    return NextResponse.json({ url: normalizedUrl });
  } catch (err) {
    console.error("PUT /api/settings/webhook failed:", err);
    return NextResponse.json({ error: "Failed to update webhook URL." }, { status: 500 });
  }
}
