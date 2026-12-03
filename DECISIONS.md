# Engineering Decisions — Messy Lead Intake & Triage Pipeline

## 1. Architecture Overview
The application is built as a unified **Next.js (App Router, TypeScript)** service deployed on **Vercel**, backed by **Neon Serverless PostgreSQL** (via **Drizzle ORM** HTTP driver) and **Google Gemini (`gemini-3.5-flash-lite`)**. Every inbound lead—via the single-lead UI form, chunked CSV batch uploader, or open `POST /api/ingest` webhook—flows through a deterministic server-side pipeline: input validation & SHA-256 deduplication, structured LLM extraction validated by Zod, live DNS MX + SSRF-guarded HTTP enrichment, deterministic triage routing, PostgreSQL persistence with step-by-step `audit_logs`, and conditional outbound webhook delivery.

## 2. Core Design Decisions

### Batch CSV Concurrency & Rate Limits
Uploading 25–50 rows synchronously in one serverless request risks both free-tier Gemini `429` rate limits and serverless execution timeouts. On `POST /api/batches`, `papaparse` validates required headers (`source`, `raw_text`, optional `external_id`) and persists all rows in Neon (`batches` + `batch_rows`). Empty or malformed rows are marked `FAILED` immediately without aborting valid rows. The UI then drives `POST /api/batches/[id]/process` in chunks of 3 pending rows with **concurrency capped at 2** and a **250 ms stagger**, isolating per-row errors in individual `try/catch` blocks while updating a live progress bar and per-row status table.

### Deduplication Strategy
Each lead is fingerprinted using `external_id` (when provided) and a deterministic **SHA-256 hash** of normalized `source + whitespace-collapsed lowercase raw_text`, enforced by a PostgreSQL `UNIQUE` constraint on `leads.content_hash`. Re-submitting the same lead via UI, CSV, or webhook—including concurrent race conditions (`23505` unique violation)—increments `duplicate_hits`, appends a `DEDUPE` audit entry, and returns `200 OK` with `duplicate: true` and the existing `lead_id`.

### LLM Reliability
Raw LLM output is never trusted. Extraction uses Gemini `responseSchema` paired with strict **Zod** validation (`ExtractedLeadSchema`), placeholder normalization (`"N/A"`/`""` → `null`, auto-synced `missing_fields`), a 15 s timeout, automatic fallback across Gemini flash models on `404` deprecation, and retry with backoff on transient/`429` errors. If all attempts fail, a safe fallback routes the lead to `NEEDS_REVIEW` with the exact error logged so no lead is ever dropped.

### API Security & Input Hardening
`GEMINI_API_KEY` and `DATABASE_URL` remain strictly server-side (`.env*` gitignored). `POST /api/ingest` validates object shape, non-empty string `raw_text`, and a 20,000-char payload cap (`400 Bad Request` on invalid input). Both website enrichment (`enrichLead`) and outbound webhook settings pass `assertSafePublicUrl`, which enforces `http`/`https`, rejects embedded credentials, resolves DNS first, blocks loopback/RFC1918/link-local/cloud-metadata IPs (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `::1`), and re-validates every manual redirect hop.

## 3. Real Bug Encountered & Fixed
During live testing, every lead routed to `NEEDS_REVIEW` with `404 NOT_FOUND` because Google deprecated `gemini-2.5-flash` for new API keys. Our fallback prevented crashes and exposed the exact error in `audit_logs`; I migrated primary extraction to `gemini-3.5-flash-lite` with an automatic multi-model fallback list (`3.5-flash`, `3.8-flash`) and case normalization before Zod parsing. I also caught and removed Next.js 16 `cacheComponents` prerendering (`NEXT_PRERENDER_INTERRUPTED`) and set `force-dynamic` on API routes so live DB reads and CSV exports are never statically cached.

## 4. Next Hardening Steps (With Two Additional Weeks)
- **Durable Queue:** Move CSV batch execution to a background worker (e.g., Upstash QStash/Inngest) so large imports finish even if the browser tab closes.
- **Webhook Security & Auto-Retries:** Sign outbound payloads with HMAC-SHA256 (`X-Signature-256`) and schedule exponential-backoff retries for transient `5xx` failures.
- **Abuse Protection & CI:** Add sliding-window IP rate limiting on `POST /api/ingest` and automated Vitest/Playwright tests mocking DNS/HTTP failure modes.
