"use client";

import { useState } from "react";
import {
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  Loader2,
  Send,
  Sparkles,
  Terminal,
  Upload,
  AlertCircle,
} from "lucide-react";
import type { BatchRecord, BatchRowRecord } from "@/components/types";
import type { IngestApiResponse } from "@/lib/types";
import { StatusBadge } from "@/components/StatusBadge";

interface SamplePreset {
  label: string;
  tag: string;
  source: "email" | "form" | "dm" | "transcript";
  raw_text: string;
}

const SAMPLE_PRESETS: SamplePreset[] = [
  {
    label: "Messy B2B Lead",
    tag: "Auto-Qualify",
    source: "email",
    raw_text:
      "fwd: hi!! got your contact from a friend. we run a 40-person logistics startup called FreightPulse (freightpulse.com) and our ops team is drowning in manual whatsapp orders. can we hop on a call this week? need to fix this before Q1. - Neha, neha@freightpulse.com",
  },
  {
    label: "Free Email / Incomplete",
    tag: "Needs Review",
    source: "dm",
    raw_text:
      "hey do u guys build custom ai agents? we might need one for our clinic soon, let me know pricing. reach me at doc.rahul99@gmail.com",
  },
  {
    label: "Promotional Spam",
    tag: "Reject",
    source: "form",
    raw_text: "BUY CHEAP FOLLOWERS NOW CLICK HERE!!! 10000x ROI GUARANTEED $$$",
  },
];

const SAMPLE_CSV_CONTENT = `source,raw_text,external_id
email,"Hi, I'm Aarav from Northstar Robotics (northstar.ai). Need a custom workflow integration by next month, budget $12k. Reach me at aarav@northstar.ai",crm_101
form,"BUY CHEAP FOLLOWERS NOW CLICK HERE!!!",crm_102
dm,"looking for help with a billing bug on our account, no email attached",crm_103
email,"",crm_104_empty_error
form,"Hey team, interested in partnering on an enterprise deployment for Vercel (vercel.com). Contact Priya at priya@vercel.com, budget $25k.",crm_105`;

interface IngestionPanelProps {
  originUrl: string;
  onLeadIngested: (leadId?: string) => Promise<void>;
  onSelectLead: (leadId: string) => void;
}

export function IngestionPanel({
  originUrl,
  onLeadIngested,
  onSelectLead,
}: IngestionPanelProps) {
  const [activeTab, setActiveTab] = useState<"single" | "csv" | "webhook">("single");

  // Single-lead form state
  const [source, setSource] = useState<"email" | "form" | "dm" | "transcript">("email");
  const [externalId, setExternalId] = useState("");
  const [rawText, setRawText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [singleError, setSingleError] = useState<string | null>(null);
  const [singleResult, setSingleResult] = useState<IngestApiResponse | null>(null);

  // CSV batch state
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [batchUploading, setBatchUploading] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [activeBatch, setActiveBatch] = useState<BatchRecord | null>(null);
  const [batchRows, setBatchRows] = useState<BatchRowRecord[]>([]);

  // Webhook copy feedback
  const [copiedCurl, setCopiedCurl] = useState(false);

  const curlSnippet = `curl -X POST "${originUrl || "https://your-app.vercel.app"}/api/ingest" \\
  -H "Content-Type: application/json" \\
  -d '{"source":"email","raw_text":"Hi, I am Rohan from Vercel (vercel.com). Looking to automate our lead routing ASAP. Budget $10k. Reach me at rohan@vercel.com"}'`;

  async function handleSingleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSingleError(null);
    setSingleResult(null);
    setSubmitting(true);

    try {
      const res = await fetch("/api/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source,
          raw_text: rawText,
          external_id: externalId.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSingleError(data.error ?? "Failed to ingest lead.");
        return;
      }
      setSingleResult(data as IngestApiResponse);
      await onLeadIngested(data.lead_id);
    } catch (err) {
      setSingleError(err instanceof Error ? err.message : "Network error submitting lead.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCsvUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!csvFile) {
      setBatchError("Please choose a .csv file first.");
      return;
    }

    setBatchError(null);
    setBatchUploading(true);
    setActiveBatch(null);
    setBatchRows([]);

    try {
      const formData = new FormData();
      formData.append("file", csvFile);

      const createRes = await fetch("/api/batches", {
        method: "POST",
        body: formData,
      });
      const createData = await createRes.json();

      if (!createRes.ok) {
        setBatchError(createData.error ?? "CSV upload failed.");
        setBatchUploading(false);
        return;
      }

      let currentBatch: BatchRecord = createData.batch;
      let currentRows: BatchRowRecord[] = createData.rows;
      setActiveBatch(currentBatch);
      setBatchRows(currentRows);

      // Process pending rows in small chunks to avoid rate-limit bursts and timeouts.
      let remaining = currentRows.filter((r) => r.status === "PENDING").length;
      while (remaining > 0) {
        const procRes = await fetch(`/api/batches/${currentBatch.id}/process`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chunkSize: 3 }),
        });
        const procData = await procRes.json();
        if (!procRes.ok) {
          setBatchError(procData.error ?? "Batch processing interrupted.");
          break;
        }
        currentBatch = procData.batch;
        currentRows = procData.rows;
        remaining = procData.remaining;
        setActiveBatch(currentBatch);
        setBatchRows(currentRows);
        await onLeadIngested();
      }

      await onLeadIngested();
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : "Network error processing CSV.");
    } finally {
      setBatchUploading(false);
    }
  }

  function downloadSampleCsv() {
    const blob = new Blob([SAMPLE_CSV_CONTENT], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "sample-leads.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function copyCurl() {
    await navigator.clipboard.writeText(curlSnippet);
    setCopiedCurl(true);
    setTimeout(() => setCopiedCurl(false), 2000);
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 pt-3">
        <div className="flex gap-1">
          <button
            type="button"
            onClick={() => setActiveTab("single")}
            className={`inline-flex items-center gap-1.5 border-b-2 px-3 pb-3 text-sm font-medium transition ${
              activeTab === "single"
                ? "border-slate-900 text-slate-900"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            <Send className="h-4 w-4" />
            Single Lead
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("csv")}
            className={`inline-flex items-center gap-1.5 border-b-2 px-3 pb-3 text-sm font-medium transition ${
              activeTab === "csv"
                ? "border-slate-900 text-slate-900"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            <FileSpreadsheet className="h-4 w-4" />
            Bulk CSV Upload
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("webhook")}
            className={`inline-flex items-center gap-1.5 border-b-2 px-3 pb-3 text-sm font-medium transition ${
              activeTab === "webhook"
                ? "border-slate-900 text-slate-900"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            <Terminal className="h-4 w-4" />
            Webhook API
          </button>
        </div>
        <span className="pb-2 text-xs text-slate-500">
          Open-access pipeline · No login required
        </span>
      </div>

      {/* Tab 1: Single Lead Form */}
      {activeTab === "single" && (
        <form onSubmit={handleSingleSubmit} className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500">
              <Sparkles className="h-3.5 w-3.5 text-amber-500" />
              Try sample preset:
            </span>
            {SAMPLE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setSource(preset.source);
                  setRawText(preset.raw_text);
                  setSingleError(null);
                  setSingleResult(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-100"
              >
                <span>{preset.label}</span>
                <span className="text-[10px] text-slate-400">({preset.tag})</span>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Channel Source
              </label>
              <select
                value={source}
                onChange={(e) =>
                  setSource(e.target.value as "email" | "form" | "dm" | "transcript")
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                <option value="email">Email</option>
                <option value="form">Web Form</option>
                <option value="dm">Direct Message (DM)</option>
                <option value="transcript">Call Transcript</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">
                External ID <span className="text-slate-400">(optional, used for dedupe)</span>
              </label>
              <input
                type="text"
                value={externalId}
                onChange={(e) => setExternalId(e.target.value)}
                placeholder="e.g. hubspot_9921"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Unstructured Lead Text
            </label>
            <textarea
              rows={4}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="Paste any messy email, Slack/WhatsApp DM, contact form message, or transcript..."
              className="w-full rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Extracting, Enriching &amp; Triaging...
                </>
              ) : (
                <>
                  <Send className="h-4 w-4" />
                  Ingest &amp; Triage Lead
                </>
              )}
            </button>

            {singleError && (
              <div className="flex items-center gap-1.5 text-sm text-rose-600">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{singleError}</span>
              </div>
            )}
          </div>

          {singleResult && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  <span className="font-mono text-xs text-slate-600">
                    {singleResult.lead_id}
                  </span>
                  <StatusBadge status={singleResult.status} />
                  {singleResult.duplicate && (
                    <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                      Duplicate matched
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onSelectLead(singleResult.lead_id)}
                  className="text-xs font-semibold text-slate-900 underline underline-offset-2 hover:text-slate-700"
                >
                  Inspect Full Trace →
                </button>
              </div>
              <p className="mt-1.5 text-xs text-slate-600">{singleResult.routing_reason}</p>
            </div>
          )}
        </form>
      )}

      {/* Tab 2: Bulk CSV Upload */}
      {activeTab === "csv" && (
        <div className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4">
            <div>
              <p className="text-sm font-medium text-slate-800">
                Upload a CSV file with columns:{" "}
                <code className="rounded bg-slate-200 px-1 py-0.5 text-xs">source</code>,{" "}
                <code className="rounded bg-slate-200 px-1 py-0.5 text-xs">raw_text</code>, and
                optional{" "}
                <code className="rounded bg-slate-200 px-1 py-0.5 text-xs">external_id</code>
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Malformed rows are isolated cleanly without aborting valid rows. Processed with
                controlled concurrency (2 in flight) to respect API rate limits.
              </p>
            </div>
            <button
              type="button"
              onClick={downloadSampleCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <Download className="h-3.5 w-3.5" />
              Download Sample CSV
            </button>
          </div>

          <form onSubmit={handleCsvUpload} className="flex flex-wrap items-center gap-3">
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => {
                setCsvFile(e.target.files?.[0] ?? null);
                setBatchError(null);
              }}
              className="block text-sm text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-200"
            />
            <button
              type="submit"
              disabled={batchUploading || !csvFile}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {batchUploading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Processing Batch...
                </>
              ) : (
                <>
                  <Upload className="h-4 w-4" />
                  Upload &amp; Run Batch
                </>
              )}
            </button>
          </form>

          {batchError && (
            <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{batchError}</span>
            </div>
          )}

          {activeBatch && (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="font-semibold text-slate-800">
                  Batch {activeBatch.filename} ({activeBatch.processedRows}/{activeBatch.totalRows}{" "}
                  processed)
                </div>
                <div className="flex flex-wrap gap-3 font-medium">
                  <span className="text-emerald-700">
                    Succeeded: {activeBatch.succeededRows}
                  </span>
                  <span className="text-amber-700">
                    Duplicates: {activeBatch.duplicateRows}
                  </span>
                  <span className="text-rose-700">Failed: {activeBatch.failedRows}</span>
                </div>
              </div>

              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full bg-slate-900 transition-all duration-300"
                  style={{
                    width: `${
                      activeBatch.totalRows > 0
                        ? Math.round((activeBatch.processedRows / activeBatch.totalRows) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>

              <div className="max-h-56 overflow-y-auto rounded border border-slate-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-100 text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">Source</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Details / Lead</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {batchRows.map((row) => (
                      <tr key={row.id}>
                        <td className="px-3 py-2 font-mono text-slate-500">#{row.rowNumber}</td>
                        <td className="px-3 py-2 text-slate-700">{row.source ?? "—"}</td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                              row.status === "PROCESSED"
                                ? "bg-emerald-50 text-emerald-700"
                                : row.status === "DUPLICATE"
                                ? "bg-amber-50 text-amber-700"
                                : row.status === "FAILED"
                                ? "bg-rose-50 text-rose-700"
                                : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {row.leadId ? (
                            <button
                              type="button"
                              onClick={() => onSelectLead(row.leadId!)}
                              className="font-mono text-slate-900 underline underline-offset-2"
                            >
                              {row.leadId}
                            </button>
                          ) : null}
                          {row.errorMessage ? (
                            <span className="ml-2 text-rose-600">{row.errorMessage}</span>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Webhook curl snippet */}
      {activeTab === "webhook" && (
        <div className="space-y-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-slate-800">
                Public Webhook Endpoint:{" "}
                <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
                  POST /api/ingest
                </code>
              </p>
              <p className="text-xs text-slate-500">
                Accepts JSON directly without authentication. Returns 400 Bad Request if{" "}
                <code>raw_text</code> is missing, empty, or not a string.
              </p>
            </div>
            <button
              type="button"
              onClick={copyCurl}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <Copy className="h-3.5 w-3.5" />
              {copiedCurl ? "Copied!" : "Copy curl"}
            </button>
          </div>
          <pre className="overflow-x-auto rounded-lg bg-slate-900 p-3.5 font-mono text-xs text-slate-100">
            {curlSnippet}
          </pre>
        </div>
      )}
    </section>
  );
}
