# LeadFlow — Messy Lead Intake & Triage Pipeline

An end-to-end B2B lead intake, LLM extraction, live DNS/HTTP enrichment, deterministic triage, human review, and outbound webhook pipeline built with **Next.js (TypeScript)**, **Neon PostgreSQL (Drizzle ORM)**, and **Google Gemini**.

> **Live Application URL:** `https://YOUR-VERCEL-URL.vercel.app` *(updated right after Vercel deployment)*

---

## Features

- **Multi-Channel Ingestion (No Login Required)**
  - **Single-Lead Web Form** with 3 clickable sample presets (Messy B2B, Free-Email Incomplete, Promotional Spam).
  - **Bulk CSV Upload** (`source`, `raw_text`, optional `external_id`) with header validation, controlled concurrency, live progress tracking, and isolated per-row error reporting.
  - **Public Webhook (`POST /api/ingest`)** returning `400 Bad Request` on missing/empty/non-string `raw_text` and structured JSON on valid leads.
- **Structured LLM Extraction & Validation**
  - Uses `gemini-3.5-flash-lite` (with automatic fallback) and strict **Zod** validation. Missing values are returned as `null` and listed in `missing_fields`.
- **Live External Enrichment (No Mocks)**
  - Live DNS MX record verification (`node:dns/promises`) and free-email provider detection (`gmail.com`, `yahoo.com`, `outlook.com`, etc.).
  - Live SSRF-guarded HTTP website check (5 s timeout) capturing HTTP status code and HTML `<title>`, degrading gracefully via `enrichment_errors`.
- **Deterministic Triage & Human Review Queue**
  - Backend code computes `AUTO_QUALIFIED`, `NEEDS_REVIEW`, or `REJECTED`.
  - Filterable dashboard (`All`, `Auto-Qualified`, `Needs Review`, `Approved`, `Rejected`), inline field editing, **Approve** / **Reject** actions, full timestamped **Execution Trace (Audit Log)**, and **Export CSV** for the active filtered view.
- **Configurable Outbound Webhook**
  - Automatically `POST`s qualified lead JSON when `AUTO_QUALIFIED` or manually `APPROVED`, logs delivery status/errors, and provides a manual **Retry Webhook** button.

---

## Working `curl` Example (`POST /api/ingest`)

Replace the domain with your live deployment URL once deployed:

```bash
curl -X POST "https://YOUR-VERCEL-URL.vercel.app/api/ingest" \
  -H "Content-Type: application/json" \
  -d '{
    "source": "email",
    "raw_text": "Hey team, I am Rohan from Vercel (vercel.com). Looking to automate our invoice processing ASAP. Budget around $8k, need something live next month. Reach me at rohan@vercel.com"
  }'
```

Expected response (`201 Created` or `200 OK` on duplicate):

```json
{
  "lead_id": "lead_...",
  "status": "AUTO_QUALIFIED",
  "extracted": {
    "contact_name": "Rohan",
    "email": "rohan@vercel.com",
    "company_name": "Vercel",
    "company_domain": "vercel.com",
    "intent": "SALES",
    "urgency": "HIGH",
    "budget": "$8k",
    "summary": "...",
    "confidence_score": 0.95,
    "missing_fields": []
  },
  "enrichment": {
    "domain_valid": true,
    "is_free_email": false,
    "website_live": true,
    "website_status_code": 200,
    "website_title": "Agentic Infrastructure - Vercel",
    "enrichment_errors": []
  },
  "routing_reason": "Auto-qualified SALES lead..."
}
```

---

## Local Development

```bash
npm install
cp .env.example .env.local   # Add GEMINI_API_KEY and DATABASE_URL
npm run db:push              # Push Drizzle schema to Neon PostgreSQL
npm run dev                  # Open http://localhost:3000
```

See [DECISIONS.md](./DECISIONS.md) for architecture details, trade-offs, failure modes handled, and next hardening steps.
