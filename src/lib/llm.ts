import { GoogleGenAI, Type, type Schema } from "@google/genai";
import type { ExtractedLead } from "@/lib/types";
import { ExtractedLeadSchema, normalizeExtractedLead } from "@/lib/validation";

const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const LLM_TIMEOUT_MS = 15_000;

const RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    contact_name: { type: Type.STRING, nullable: true },
    email: { type: Type.STRING, nullable: true },
    company_name: { type: Type.STRING, nullable: true },
    company_domain: { type: Type.STRING, nullable: true },
    intent: {
      type: Type.STRING,
      enum: ["SALES", "PARTNERSHIP", "SUPPORT", "SPAM", "UNKNOWN"],
    },
    urgency: {
      type: Type.STRING,
      enum: ["HIGH", "MEDIUM", "LOW"],
    },
    budget: { type: Type.STRING, nullable: true },
    summary: { type: Type.STRING },
    confidence_score: { type: Type.NUMBER },
    missing_fields: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: [
    "contact_name",
    "email",
    "company_name",
    "company_domain",
    "intent",
    "urgency",
    "budget",
    "summary",
    "confidence_score",
    "missing_fields",
  ],
};

const SYSTEM_PROMPT = `You are a strict B2B lead data-extraction engine.
Extract structured fields from the raw inbound lead text into JSON matching the schema.

Rules:
1. NEVER hallucinate, guess, or invent missing information. If a field is not explicitly present in the text, return null for that field and include its field name in missing_fields.
2. For company_domain: extract the bare domain (e.g. "acmelogistics.io") ONLY if a company website/domain is mentioned OR a non-free business email domain is present. If the sender uses a free email provider (gmail.com, yahoo.com, outlook.com, hotmail.com, icloud.com, proton.me) and does not mention a company website, company_domain MUST be null.
3. Classify intent strictly as one of: SALES, PARTNERSHIP, SUPPORT, SPAM, UNKNOWN.
   - Promotional junk, phishing, gibberish, or unsolicited ad blasts -> SPAM.
   - Billing bugs, account issues, technical help on an existing product -> SUPPORT.
   - Buying services, requesting demos/pricing, automation/custom builds -> SALES.
   - Co-marketing, integrations, reseller/channel -> PARTNERSHIP.
4. Classify urgency as HIGH (ASAP, this week, urgent, before Q1/next month), MEDIUM (soon, exploring), or LOW (no timeline, spam, vague).
5. Write a concise 1-2 sentence summary.
6. Set confidence_score between 0.0 and 1.0 reflecting how clear and unambiguous the lead details are.`;

export interface LlmExtractionOutcome {
  extracted: ExtractedLead;
  fallbackUsed: boolean;
  attempts: number;
  error: string | null;
}

function buildFallbackExtractedLead(reason: string): ExtractedLead {
  return {
    contact_name: null,
    email: null,
    company_name: null,
    company_domain: null,
    intent: "UNKNOWN",
    urgency: "LOW",
    budget: null,
    summary: `LLM extraction failed (${reason}); queued for human review.`,
    confidence_score: 0,
    missing_fields: [
      "contact_name",
      "email",
      "company_name",
      "company_domain",
      "budget",
    ],
  };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractJsonText(rawText: string): unknown {
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  return JSON.parse(cleaned);
}

async function callGeminiOnce(source: string, rawText: string): Promise<ExtractedLead> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured.");
  }

  const ai = new GoogleGenAI({ apiKey });

  const timeoutPromise = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error(`LLM request timed out after ${LLM_TIMEOUT_MS}ms`)), LLM_TIMEOUT_MS)
  );

  const response = await Promise.race([
    ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: `Channel source: ${source}\n\nRaw inbound message:\n"""\n${rawText}\n"""`,
      config: {
        systemInstruction: SYSTEM_PROMPT,
        temperature: 0.1,
        responseMimeType: "application/json",
        responseSchema: RESPONSE_SCHEMA,
      },
    }),
    timeoutPromise,
  ]);

  const text = response.text;
  if (!text) {
    throw new Error("Empty response from Gemini.");
  }

  const rawJson = extractJsonText(text);
  const validated = ExtractedLeadSchema.safeParse(rawJson);
  if (!validated.success) {
    throw new Error(`Schema validation failed: ${validated.error.issues.map((i) => i.message).join("; ")}`);
  }

  return normalizeExtractedLead(validated.data);
}

/**
 * Extracts structured lead fields via Gemini with strict Zod validation,
 * one retry with backoff on transient/malformed failures, and a safe fallback
 * that never drops the lead.
 */
export async function extractLeadWithLlm(
  source: string,
  rawText: string
): Promise<LlmExtractionOutcome> {
  let lastError = "Unknown LLM error";
  const maxAttempts = 2;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const extracted = await callGeminiOnce(source, rawText);
      return {
        extracted,
        fallbackUsed: false,
        attempts: attempt,
        error: null,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt < maxAttempts) {
        const isRateLimit = lastError.includes("429") || lastError.toLowerCase().includes("quota");
        await sleep(isRateLimit ? 2000 : 600);
      }
    }
  }

  return {
    extracted: buildFallbackExtractedLead(lastError),
    fallbackUsed: true,
    attempts: maxAttempts,
    error: lastError,
  };
}
