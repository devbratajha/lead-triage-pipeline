"use client";

import { useEffect, useState } from "react";
import {
  Check,
  Globe,
  Loader2,
  Mail,
  RefreshCw,
  Save,
  ShieldAlert,
  Webhook,
  X,
  XCircle,
} from "lucide-react";
import type { AuditLogRecord, LeadRecord } from "@/components/types";
import { IntentBadge, StatusBadge, WebhookBadge } from "@/components/StatusBadge";
import type { LeadIntent, LeadUrgency } from "@/lib/types";

interface LeadDetailDrawerProps {
  leadId: string | null;
  onClose: () => void;
  onLeadUpdated: () => Promise<void>;
}

export function LeadDetailDrawer({
  leadId,
  onClose,
  onLeadUpdated,
}: LeadDetailDrawerProps) {
  const [lead, setLead] = useState<LeadRecord | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [saving, setSaving] = useState(false);
  const [retryingWebhook, setRetryingWebhook] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loading = Boolean(leadId && lead?.id !== leadId);

  // Editable form fields
  const [contactName, setContactName] = useState("");
  const [email, setEmail] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [companyDomain, setCompanyDomain] = useState("");
  const [intent, setIntent] = useState<LeadIntent>("UNKNOWN");
  const [urgency, setUrgency] = useState<LeadUrgency>("LOW");
  const [budget, setBudget] = useState("");
  const [summary, setSummary] = useState("");

  function syncFormFields(item: LeadRecord) {
    setContactName(item.extracted.contact_name ?? "");
    setEmail(item.extracted.email ?? "");
    setCompanyName(item.extracted.company_name ?? "");
    setCompanyDomain(item.extracted.company_domain ?? "");
    setIntent(item.extracted.intent);
    setUrgency(item.extracted.urgency);
    setBudget(item.extracted.budget ?? "");
    setSummary(item.extracted.summary);
  }

  useEffect(() => {
    if (!leadId) return;
    let active = true;

    fetch(`/api/leads/${leadId}`)
      .then((res) => res.json())
      .then((data) => {
        if (!active || !data.lead) return;
        setFeedback(null);
        setLead(data.lead);
        setAuditLogs(data.audit_logs ?? []);
        syncFormFields(data.lead);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [leadId]);

  if (!leadId) return null;

  async function submitReview(action: "SAVE_EDITS" | "APPROVE" | "REJECT") {
    if (!lead) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/leads/${lead.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          extracted: {
            contact_name: contactName.trim() || null,
            email: email.trim() || null,
            company_name: companyName.trim() || null,
            company_domain: companyDomain.trim() || null,
            intent,
            urgency,
            budget: budget.trim() || null,
            summary: summary.trim() || lead.extracted.summary,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback(data.error ?? "Failed to update lead.");
        return;
      }
      setLead(data.lead);
      setAuditLogs(data.audit_logs ?? []);
      syncFormFields(data.lead);
      setFeedback(
        action === "APPROVE"
          ? "Lead approved and outbound webhook triggered."
          : action === "REJECT"
          ? "Lead rejected."
          : "Extracted fields saved."
      );
      await onLeadUpdated();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Network error saving changes.");
    } finally {
      setSaving(false);
    }
  }

  async function handleRetryWebhook() {
    if (!lead) return;
    setRetryingWebhook(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/leads/${lead.id}/retry-webhook`, {
        method: "POST",
      });
      const data = await res.json();
      if (res.ok && data.lead) {
        setLead(data.lead);
        setAuditLogs(data.audit_logs ?? []);
        setFeedback(`Webhook retry finished: ${data.delivery?.webhookStatus}`);
        await onLeadUpdated();
      } else {
        setFeedback(data.error ?? "Webhook retry failed.");
      }
    } finally {
      setRetryingWebhook(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="font-mono text-sm font-semibold text-slate-900">{leadId}</span>
            {lead && <StatusBadge status={lead.status} />}
            {lead && <IntentBadge intent={lead.extracted.intent} />}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {loading || !lead ? (
            <div className="flex items-center justify-center py-16 text-sm text-slate-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Loading lead execution trace...
            </div>
          ) : (
            <>
              {feedback && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700">
                  {feedback}
                </div>
              )}

              {/* Routing Summary & Raw Input */}
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span>
                    Channel: <strong className="text-slate-800">{lead.source}</strong>
                    {lead.externalId ? ` · External ID: ${lead.externalId}` : ""}
                  </span>
                  <span>
                    Confidence:{" "}
                    <strong className="text-slate-800">
                      {Math.round(lead.extracted.confidence_score * 100)}%
                    </strong>
                    {lead.duplicateHits > 0 ? ` · Duplicate hits: ${lead.duplicateHits}` : ""}
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-700">{lead.routingReason}</p>
                <div>
                  <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Raw Input
                  </div>
                  <pre className="whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-3 font-sans text-xs text-slate-800">
                    {lead.rawText}
                  </pre>
                </div>
              </div>

              {/* Editable Extracted Fields & Review Actions */}
              <div className="space-y-3 rounded-xl border border-slate-200 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Extracted Structured Fields
                  </h3>
                  {lead.extracted.missing_fields.length > 0 && (
                    <span className="text-[11px] text-amber-700">
                      Missing: {lead.extracted.missing_fields.join(", ")}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      Contact Name
                    </label>
                    <input
                      type="text"
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      placeholder="null"
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      Email
                    </label>
                    <input
                      type="text"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="null"
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      Company Name
                    </label>
                    <input
                      type="text"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="null"
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      Company Domain
                    </label>
                    <input
                      type="text"
                      value={companyDomain}
                      onChange={(e) => setCompanyDomain(e.target.value)}
                      placeholder="null"
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      Intent
                    </label>
                    <select
                      value={intent}
                      onChange={(e) => setIntent(e.target.value as LeadIntent)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      <option value="SALES">SALES</option>
                      <option value="PARTNERSHIP">PARTNERSHIP</option>
                      <option value="SUPPORT">SUPPORT</option>
                      <option value="SPAM">SPAM</option>
                      <option value="UNKNOWN">UNKNOWN</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      Urgency / Budget
                    </label>
                    <div className="flex gap-2">
                      <select
                        value={urgency}
                        onChange={(e) => setUrgency(e.target.value as LeadUrgency)}
                        className="w-1/2 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                      >
                        <option value="HIGH">HIGH</option>
                        <option value="MEDIUM">MEDIUM</option>
                        <option value="LOW">LOW</option>
                      </select>
                      <input
                        type="text"
                        value={budget}
                        onChange={(e) => setBudget(e.target.value)}
                        placeholder="Budget (null)"
                        className="w-1/2 rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-slate-900"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    Summary
                  </label>
                  <textarea
                    rows={2}
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-900"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => submitReview("SAVE_EDITS")}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save Edits
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => submitReview("APPROVE")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" />
                    Approve &amp; Send Webhook
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => submitReview("REJECT")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Reject
                  </button>
                </div>
              </div>

              {/* Enrichment Diagnostics */}
              <div className="space-y-2.5 rounded-xl border border-slate-200 p-4">
                <h3 className="text-sm font-semibold text-slate-900">
                  Live External Enrichment
                </h3>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="flex items-center gap-2 rounded-lg bg-slate-50 p-2.5">
                    <Mail className="h-4 w-4 text-slate-500" />
                    <div>
                      <div className="text-slate-500">Email MX Valid</div>
                      <div className="font-semibold text-slate-900">
                        {lead.enrichment.domain_valid ? "Yes" : "No"}
                        {lead.enrichment.is_free_email ? " (Free provider)" : ""}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 rounded-lg bg-slate-50 p-2.5">
                    <Globe className="h-4 w-4 text-slate-500" />
                    <div>
                      <div className="text-slate-500">Company Website</div>
                      <div className="font-semibold text-slate-900">
                        {lead.enrichment.website_live
                          ? `Live (HTTP ${lead.enrichment.website_status_code})`
                          : lead.enrichment.website_status_code
                          ? `HTTP ${lead.enrichment.website_status_code}`
                          : "Not verified"}
                      </div>
                    </div>
                  </div>
                </div>
                {lead.enrichment.website_title && (
                  <div className="text-xs text-slate-600">
                    Page Title: <span className="font-medium">{lead.enrichment.website_title}</span>
                  </div>
                )}
                {lead.enrichment.enrichment_errors.length > 0 && (
                  <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800">
                    <div className="flex items-center gap-1 font-semibold">
                      <ShieldAlert className="h-3.5 w-3.5" />
                      Enrichment Errors (Gracefully Handled)
                    </div>
                    {lead.enrichment.enrichment_errors.map((err, i) => (
                      <div key={i}>• {err}</div>
                    ))}
                  </div>
                )}
              </div>

              {/* Outbound Webhook Delivery */}
              <div className="space-y-2 rounded-xl border border-slate-200 p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Webhook className="h-4 w-4 text-slate-600" />
                    <h3 className="text-sm font-semibold text-slate-900">
                      Outbound Webhook Delivery
                    </h3>
                    <WebhookBadge status={lead.webhookStatus} />
                  </div>
                  <button
                    type="button"
                    disabled={retryingWebhook}
                    onClick={handleRetryWebhook}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${retryingWebhook ? "animate-spin" : ""}`}
                    />
                    Retry Webhook
                  </button>
                </div>
                <div className="text-xs text-slate-600">
                  {lead.webhookResponseCode ? `HTTP ${lead.webhookResponseCode} · ` : ""}
                  {lead.webhookError ?? (lead.webhookStatus === "SENT" ? "Delivered cleanly." : "Not dispatched yet.")}
                </div>
              </div>

              {/* Execution Trace (Audit Log) */}
              <div className="space-y-2.5 rounded-xl border border-slate-200 p-4">
                <h3 className="text-sm font-semibold text-slate-900">
                  Execution Trace (Audit Log)
                </h3>
                <div className="space-y-2">
                  {auditLogs.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-lg border border-slate-100 bg-slate-50 p-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-slate-200 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-800">
                            {entry.stage}
                          </span>
                          <span
                            className={`font-semibold ${
                              entry.outcome === "ERROR"
                                ? "text-rose-600"
                                : entry.outcome === "WARN" || entry.outcome === "SKIPPED"
                                ? "text-amber-700"
                                : "text-emerald-700"
                            }`}
                          >
                            {entry.outcome}
                          </span>
                        </div>
                        <span className="font-mono text-[10px] text-slate-400">
                          {new Date(entry.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-700">{entry.message}</p>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
