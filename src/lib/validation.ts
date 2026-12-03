import { createHash } from "node:crypto";
import { z } from "zod";
import type { ExtractedLead, LeadIntent, LeadUrgency } from "@/lib/types";

export const ALLOWED_SOURCES = ["email", "form", "dm", "transcript"] as const;

export const MAX_RAW_TEXT_LENGTH = 20_000;

export const TRACKED_NULLABLE_FIELDS = [
  "contact_name",
  "email",
  "company_name",
  "company_domain",
  "budget",
] as const;

export interface ValidatedIngestInput {
  source: string;
  raw_text: string;
  external_id: string | null;
}

/**
 * Validates an incoming POST /api/ingest JSON body according to Section 2.1:
 * returns an explicit error message if raw_text is missing, empty, or not a string.
 */
export function validateIngestPayload(
  payload: unknown
): { ok: true; data: ValidatedIngestInput } | { ok: false; error: string } {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }

  const record = payload as Record<string, unknown>;

  if (!("raw_text" in record) || record.raw_text === undefined || record.raw_text === null) {
    return { ok: false, error: "Field 'raw_text' is required." };
  }

  if (typeof record.raw_text !== "string") {
    return { ok: false, error: "Field 'raw_text' must be a string." };
  }

  const trimmedText = record.raw_text.trim();
  if (trimmedText.length === 0) {
    return { ok: false, error: "Field 'raw_text' cannot be empty." };
  }

  if (trimmedText.length > MAX_RAW_TEXT_LENGTH) {
    return {
      ok: false,
      error: `Field 'raw_text' exceeds maximum length of ${MAX_RAW_TEXT_LENGTH} characters.`,
    };
  }

  const normalizedSource = normalizeSource(record.source);
  const externalId =
    typeof record.external_id === "string" && record.external_id.trim().length > 0
      ? record.external_id.trim().slice(0, 128)
      : null;

  return {
    ok: true,
    data: {
      source: normalizedSource,
      raw_text: trimmedText,
      external_id: externalId,
    },
  };
}

export function normalizeSource(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    return "form";
  }
  const clean = value.trim().toLowerCase().slice(0, 32);
  return clean;
}

/**
 * Computes a deterministic SHA-256 fingerprint for deduplication across
 * UI form submissions, CSV rows, and webhook calls.
 */
export function computeLeadHash(source: string, rawText: string): string {
  const normalizedText = rawText.trim().replace(/\s+/g, " ").toLowerCase();
  const normalizedSource = source.trim().toLowerCase();
  return createHash("sha256")
    .update(`${normalizedSource}::${normalizedText}`)
    .digest("hex");
}

export const ExtractedLeadSchema = z.object({
  contact_name: z.string().nullable(),
  email: z.string().nullable(),
  company_name: z.string().nullable(),
  company_domain: z.string().nullable(),
  intent: z.enum(["SALES", "PARTNERSHIP", "SUPPORT", "SPAM", "UNKNOWN"]),
  urgency: z.enum(["HIGH", "MEDIUM", "LOW"]),
  budget: z.string().nullable(),
  summary: z.string().min(1),
  confidence_score: z.number().min(0).max(1),
  missing_fields: z.array(z.string()),
});

const PLACEHOLDER_STRINGS = new Set([
  "",
  "null",
  "none",
  "n/a",
  "na",
  "unknown",
  "not provided",
  "not specified",
  "unavailable",
]);

function cleanNullableString(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  if (PLACEHOLDER_STRINGS.has(trimmed.toLowerCase())) {
    return null;
  }
  return trimmed;
}

/**
 * Strips schemes, paths, and whitespace from an extracted domain string so
 * enrichment receives a clean hostname (or null if invalid).
 */
export function normalizeDomainCandidate(raw: string | null | undefined): string | null {
  const cleaned = cleanNullableString(raw);
  if (!cleaned) return null;

  let candidate = cleaned.toLowerCase();
  // If an LLM accidentally outputs a URL, strip protocol and path.
  candidate = candidate.replace(/^https?:\/\//i, "");
  candidate = candidate.split("/")[0]?.split("?")[0]?.split("#")[0] ?? "";
  if (candidate.includes("@")) {
    candidate = candidate.split("@").pop() ?? "";
  }
  candidate = candidate.replace(/\.+$/, "");
  if (!candidate || candidate.includes(" ")) return null;
  return candidate;
}

/**
 * Normalizes LLM output: turns placeholder strings into null and guarantees
 * `missing_fields` accurately reflects every null tracked field without duplicates.
 */
export function normalizeExtractedLead(parsed: ExtractedLead): ExtractedLead {
  const contact_name = cleanNullableString(parsed.contact_name);
  const emailRaw = cleanNullableString(parsed.email);
  const email = emailRaw && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw)
    ? emailRaw.toLowerCase()
    : null;
  const company_name = cleanNullableString(parsed.company_name);
  const company_domain = normalizeDomainCandidate(parsed.company_domain);
  const budget = cleanNullableString(parsed.budget);

  const fieldValues: Record<(typeof TRACKED_NULLABLE_FIELDS)[number], string | null> = {
    contact_name,
    email,
    company_name,
    company_domain,
    budget,
  };

  const missingSet = new Set<string>(
    parsed.missing_fields
      .map((f) => f.trim())
      .filter((f) => f.length > 0 && !(f in fieldValues && fieldValues[f as keyof typeof fieldValues] !== null))
  );

  for (const field of TRACKED_NULLABLE_FIELDS) {
    if (fieldValues[field] === null) {
      missingSet.add(field);
    }
  }

  return {
    contact_name,
    email,
    company_name,
    company_domain,
    intent: parsed.intent as LeadIntent,
    urgency: parsed.urgency as LeadUrgency,
    budget,
    summary: parsed.summary.trim() || "No summary provided.",
    confidence_score: Math.round(Math.min(1, Math.max(0, parsed.confidence_score)) * 100) / 100,
    missing_fields: Array.from(missingSet),
  };
}

/**
 * Detects pure gibberish or symbol-only inputs before or alongside LLM triage.
 */
export function isGibberishText(rawText: string): boolean {
  const trimmed = rawText.trim();
  const alphaWords = trimmed.match(/[a-zA-Z]{2,}/g) ?? [];
  if (alphaWords.length < 2) {
    return true;
  }
  const lettersOnly = trimmed.replace(/[^a-zA-Z]/g, "");
  if (lettersOnly.length < 6) {
    return true;
  }
  // Flag repeated-character spam like "aaaaaaaaaaaa" or "asdfasdfasdf" with no spaces
  if (alphaWords.length === 1 && trimmed.length > 15) {
    return true;
  }
  return false;
}
