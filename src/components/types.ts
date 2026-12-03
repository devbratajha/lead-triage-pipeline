import type { EnrichmentResult, ExtractedLead, LeadStatus, WebhookStatus } from "@/lib/types";

export interface LeadRecord {
  id: string;
  contentHash: string;
  externalId: string | null;
  source: string;
  rawText: string;
  status: LeadStatus;
  extracted: ExtractedLead;
  enrichment: EnrichmentResult;
  routingReason: string;
  webhookStatus: WebhookStatus;
  webhookResponseCode: number | null;
  webhookError: string | null;
  webhookLastAttemptAt: string | null;
  duplicateHits: number;
  batchId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogRecord {
  id: number;
  leadId: string;
  stage: string;
  outcome: string;
  message: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface BatchRecord {
  id: string;
  filename: string;
  totalRows: number;
  processedRows: number;
  succeededRows: number;
  failedRows: number;
  duplicateRows: number;
  status: string;
  createdAt: string;
}

export interface BatchRowRecord {
  id: number;
  batchId: string;
  rowNumber: number;
  source: string | null;
  externalId: string | null;
  rawText: string | null;
  status: "PENDING" | "PROCESSED" | "DUPLICATE" | "FAILED";
  leadId: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export type FilterTab = "ALL" | "AUTO_QUALIFIED" | "NEEDS_REVIEW" | "APPROVED" | "REJECTED";
