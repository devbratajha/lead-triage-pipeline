import type { EnrichmentResult, ExtractedLead, LeadStatus } from "@/lib/types";
import { isGibberishText } from "@/lib/validation";

export interface TriageDecision {
  status: Extract<LeadStatus, "AUTO_QUALIFIED" | "NEEDS_REVIEW" | "REJECTED">;
  routing_reason: string;
}

/**
 * Computes the final routing status deterministically in backend code
 * from validated LLM fields and live enrichment results.
 */
export function computeDeterministicTriage(params: {
  rawText: string;
  extracted: ExtractedLead;
  enrichment: EnrichmentResult;
  llmFallback: boolean;
  llmError?: string | null;
}): TriageDecision {
  const { rawText, extracted, enrichment, llmFallback, llmError } = params;

  if (llmFallback) {
    return {
      status: "NEEDS_REVIEW",
      routing_reason: `Routed to NEEDS_REVIEW: LLM extraction fallback triggered (${llmError ?? "invalid model output"}).`,
    };
  }

  if (extracted.intent === "SPAM") {
    return {
      status: "REJECTED",
      routing_reason: "Routed to REJECTED: intent classified as SPAM.",
    };
  }

  if (isGibberishText(rawText)) {
    return {
      status: "REJECTED",
      routing_reason: "Routed to REJECTED: input appears to be gibberish or lacks readable business text.",
    };
  }

  if (
    extracted.intent === "UNKNOWN" &&
    extracted.confidence_score < 0.45 &&
    !extracted.email &&
    !extracted.company_name &&
    !extracted.company_domain
  ) {
    return {
      status: "REJECTED",
      routing_reason:
        "Routed to REJECTED: no actionable business request, company, or contact information detected.",
    };
  }

  if (extracted.intent === "SUPPORT") {
    return {
      status: "NEEDS_REVIEW",
      routing_reason:
        "Routed to NEEDS_REVIEW: SUPPORT request requires human triage rather than sales auto-qualification.",
    };
  }

  if (extracted.intent !== "SALES" && extracted.intent !== "PARTNERSHIP") {
    return {
      status: "NEEDS_REVIEW",
      routing_reason: `Routed to NEEDS_REVIEW: intent '${extracted.intent}' requires human confirmation.`,
    };
  }

  const reasons: string[] = [];

  if (extracted.confidence_score < 0.75) {
    reasons.push(`confidence_score ${extracted.confidence_score.toFixed(2)} is below 0.75`);
  }

  const hasContactInfo = Boolean(extracted.email || extracted.contact_name);
  if (!hasContactInfo) {
    reasons.push("missing contact info (no email or contact_name)");
  }

  const hasVerifiedBusinessEmail =
    Boolean(extracted.email) && enrichment.domain_valid && !enrichment.is_free_email;

  const hasVerifiedBusinessSignal = hasVerifiedBusinessEmail || enrichment.website_live;

  if (!hasVerifiedBusinessSignal) {
    if (enrichment.is_free_email && extracted.email) {
      reasons.push(
        `inquiry uses free email provider (${extracted.email.split("@")[1]}) without a verified live company website`
      );
    } else if (enrichment.enrichment_errors.length > 0) {
      reasons.push(`enrichment verification failed (${enrichment.enrichment_errors[0]})`);
    } else {
      reasons.push("neither a valid non-free business email nor a live company website could be verified");
    }
  }

  if (reasons.length > 0) {
    return {
      status: "NEEDS_REVIEW",
      routing_reason: `Routed to NEEDS_REVIEW: ${reasons.join("; ")}.`,
    };
  }

  const signals: string[] = [];
  if (hasVerifiedBusinessEmail && extracted.email) {
    signals.push(`verified business email MX (${extracted.email.split("@")[1]})`);
  }
  if (enrichment.website_live) {
    signals.push(`live company website (HTTP ${enrichment.website_status_code})`);
  }

  return {
    status: "AUTO_QUALIFIED",
    routing_reason: `Auto-qualified ${extracted.intent} lead (confidence ${extracted.confidence_score.toFixed(2)}) with ${signals.join(" and ")}.`,
  };
}
