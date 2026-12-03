export type LeadIntent = "SALES" | "PARTNERSHIP" | "SUPPORT" | "SPAM" | "UNKNOWN";

export type LeadUrgency = "HIGH" | "MEDIUM" | "LOW";

export type LeadStatus = "AUTO_QUALIFIED" | "NEEDS_REVIEW" | "APPROVED" | "REJECTED";

export type WebhookStatus = "NOT_TRIGGERED" | "SENT" | "FAILED" | "NO_URL";

export interface ExtractedLead {
  contact_name: string | null;
  email: string | null;
  company_name: string | null;
  company_domain: string | null;
  intent: LeadIntent;
  urgency: LeadUrgency;
  budget: string | null;
  summary: string;
  confidence_score: number;
  missing_fields: string[];
}

export interface EnrichmentResult {
  domain_valid: boolean;
  is_free_email: boolean;
  website_live: boolean;
  website_status_code: number | null;
  website_title: string | null;
  enrichment_errors: string[];
}

export interface IngestApiResponse {
  lead_id: string;
  status: LeadStatus;
  extracted: ExtractedLead;
  enrichment: EnrichmentResult;
  routing_reason: string;
  duplicate?: boolean;
}
