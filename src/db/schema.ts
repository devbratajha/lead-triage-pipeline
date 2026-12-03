import {
  pgTable,
  text,
  integer,
  jsonb,
  timestamp,
  serial,
} from "drizzle-orm/pg-core";
import type { ExtractedLead, EnrichmentResult } from "@/lib/types";

export const leads = pgTable("leads", {
  id: text("id").primaryKey(),
  contentHash: text("content_hash").notNull().unique(),
  externalId: text("external_id"),
  source: text("source").notNull(),
  rawText: text("raw_text").notNull(),
  status: text("status").notNull(), // AUTO_QUALIFIED | NEEDS_REVIEW | APPROVED | REJECTED
  extracted: jsonb("extracted").$type<ExtractedLead>().notNull(),
  enrichment: jsonb("enrichment").$type<EnrichmentResult>().notNull(),
  routingReason: text("routing_reason").notNull(),
  webhookStatus: text("webhook_status").notNull().default("NOT_TRIGGERED"),
  webhookResponseCode: integer("webhook_response_code"),
  webhookError: text("webhook_error"),
  webhookLastAttemptAt: timestamp("webhook_last_attempt_at", { withTimezone: true }),
  duplicateHits: integer("duplicate_hits").notNull().default(0),
  batchId: text("batch_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const auditLogs = pgTable("audit_logs", {
  id: serial("id").primaryKey(),
  leadId: text("lead_id")
    .notNull()
    .references(() => leads.id, { onDelete: "cascade" }),
  stage: text("stage").notNull(), // INGEST | DEDUPE | LLM_EXTRACT | ENRICHMENT | TRIAGE | REVIEW | WEBHOOK
  outcome: text("outcome").notNull(), // SUCCESS | WARN | ERROR | SKIPPED
  message: text("message").notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const batches = pgTable("batches", {
  id: text("id").primaryKey(),
  filename: text("filename").notNull(),
  totalRows: integer("total_rows").notNull(),
  processedRows: integer("processed_rows").notNull().default(0),
  succeededRows: integer("succeeded_rows").notNull().default(0),
  failedRows: integer("failed_rows").notNull().default(0),
  duplicateRows: integer("duplicate_rows").notNull().default(0),
  status: text("status").notNull().default("PROCESSING"), // PROCESSING | COMPLETED | COMPLETED_WITH_ERRORS
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const batchRows = pgTable("batch_rows", {
  id: serial("id").primaryKey(),
  batchId: text("batch_id")
    .notNull()
    .references(() => batches.id, { onDelete: "cascade" }),
  rowNumber: integer("row_number").notNull(),
  source: text("source"),
  externalId: text("external_id"),
  rawText: text("raw_text"),
  status: text("status").notNull().default("PENDING"), // PENDING | PROCESSED | DUPLICATE | FAILED
  leadId: text("lead_id"),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
