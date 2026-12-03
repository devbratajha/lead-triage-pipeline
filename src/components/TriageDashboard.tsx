"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  CheckCircle2,
  Download,
  RefreshCw,
  Search,
  Settings,
  Webhook,
  AlertCircle,
} from "lucide-react";
import { IngestionPanel } from "@/components/IngestionPanel";
import { LeadDetailDrawer } from "@/components/LeadDetailDrawer";
import { IntentBadge, StatusBadge, WebhookBadge } from "@/components/StatusBadge";
import type { FilterTab, LeadRecord } from "@/components/types";

const FILTER_TABS: Array<{ key: FilterTab; label: string }> = [
  { key: "ALL", label: "All" },
  { key: "AUTO_QUALIFIED", label: "Auto-Qualified" },
  { key: "NEEDS_REVIEW", label: "Needs Review" },
  { key: "APPROVED", label: "Approved" },
  { key: "REJECTED", label: "Rejected" },
];

export function TriageDashboard() {
  const [leads, setLeads] = useState<LeadRecord[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({
    ALL: 0,
    AUTO_QUALIFIED: 0,
    NEEDS_REVIEW: 0,
    APPROVED: 0,
    REJECTED: 0,
  });
  const [activeFilter, setActiveFilter] = useState<FilterTab>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [loadingLeads, setLoadingLeads] = useState(true);
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const originUrl = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => ""
  );

  // Outbound webhook settings
  const [webhookUrl, setWebhookUrl] = useState("");
  const [savingWebhook, setSavingWebhook] = useState(false);
  const [webhookFeedback, setWebhookFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    fetch("/api/settings/webhook")
      .then((res) => res.json())
      .then((data) => {
        if (typeof data.url === "string") {
          setWebhookUrl(data.url);
        }
      })
      .catch(() => {});
  }, []);

  const fetchLeads = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      params.set("status", activeFilter);
      if (searchQuery.trim()) {
        params.set("q", searchQuery.trim());
      }
      const res = await fetch(`/api/leads?${params.toString()}`);
      const data = await res.json();
      if (res.ok) {
        setLeads(data.leads ?? []);
        if (data.counts) {
          setCounts(data.counts);
        }
      }
    } finally {
      setLoadingLeads(false);
    }
  }, [activeFilter, searchQuery]);

  async function handleManualRefresh() {
    setLoadingLeads(true);
    await fetchLeads();
  }

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    params.set("status", activeFilter);
    if (searchQuery.trim()) {
      params.set("q", searchQuery.trim());
    }
    fetch(`/api/leads?${params.toString()}`)
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (!active) return;
        if (ok) {
          setLeads(data.leads ?? []);
          if (data.counts) {
            setCounts(data.counts);
          }
        }
        setLoadingLeads(false);
      })
      .catch(() => {
        if (active) setLoadingLeads(false);
      });
    return () => {
      active = false;
    };
  }, [activeFilter, searchQuery]);

  async function handleSaveWebhook(e: React.FormEvent) {
    e.preventDefault();
    setSavingWebhook(true);
    setWebhookFeedback(null);
    try {
      const res = await fetch("/api/settings/webhook", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: webhookUrl }),
      });
      const data = await res.json();
      if (!res.ok) {
        setWebhookFeedback({
          ok: false,
          message: data.error ?? "Failed to save webhook URL.",
        });
        return;
      }
      setWebhookUrl(data.url ?? "");
      setWebhookFeedback({
        ok: true,
        message: data.url
          ? "Outbound webhook URL saved."
          : "Outbound webhook URL cleared.",
      });
    } catch (err) {
      setWebhookFeedback({
        ok: false,
        message: err instanceof Error ? err.message : "Network error saving webhook.",
      });
    } finally {
      setSavingWebhook(false);
    }
  }

  const exportUrl = `/api/export?status=${encodeURIComponent(activeFilter)}${
    searchQuery.trim() ? `&q=${encodeURIComponent(searchQuery.trim())}` : ""
  }`;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Navbar */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight text-slate-900">
                LeadFlow Triage Pipeline
              </h1>
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                Live · Open Access
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Multi-channel ingestion → Gemini structured extraction → Live DNS/HTTP enrichment → Deterministic routing
            </p>
          </div>

          {/* Outbound Webhook Destination Settings */}
          <form
            onSubmit={handleSaveWebhook}
            className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2"
          >
            <div className="flex items-center gap-1.5 pl-1 text-xs font-medium text-slate-600">
              <Settings className="h-3.5 w-3.5" />
              <span>Outbound Webhook:</span>
            </div>
            <input
              type="url"
              value={webhookUrl}
              onChange={(e) => {
                setWebhookUrl(e.target.value);
                setWebhookFeedback(null);
              }}
              placeholder="https://webhook.site/..."
              className="w-60 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none sm:w-72"
            />
            <button
              type="submit"
              disabled={savingWebhook}
              className="rounded bg-slate-900 px-3 py-1 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {savingWebhook ? "Saving..." : "Save"}
            </button>
          </form>
        </div>
        {webhookFeedback && (
          <div className="mx-auto max-w-7xl px-4 pb-2.5 sm:px-6">
            <div
              className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                webhookFeedback.ok ? "text-emerald-700" : "text-rose-600"
              }`}
            >
              {webhookFeedback.ok ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <AlertCircle className="h-3.5 w-3.5" />
              )}
              <span>{webhookFeedback.message}</span>
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {/* Pipeline Metrics */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {FILTER_TABS.map((tab) => {
            const isSelected = activeFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveFilter(tab.key)}
                className={`rounded-xl border p-3.5 text-left transition ${
                  isSelected
                    ? "border-slate-900 bg-white shadow-sm ring-1 ring-slate-900"
                    : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <div className="text-xs font-medium text-slate-500">{tab.label}</div>
                <div className="mt-1 text-2xl font-bold text-slate-900">
                  {counts[tab.key] ?? 0}
                </div>
              </button>
            );
          })}
        </section>

        {/* Multi-Channel Ingestion Panel */}
        <IngestionPanel
          originUrl={originUrl}
          onLeadIngested={async () => {
            await fetchLeads();
          }}
          onSelectLead={(id) => setSelectedLeadId(id)}
        />

        {/* Filterable Lead Queue */}
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
            <div className="flex flex-wrap gap-1.5">
              {FILTER_TABS.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveFilter(tab.key)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    activeFilter === tab.key
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {tab.label} ({counts[tab.key] ?? 0})
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search contact, email, text..."
                  className="w-52 rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <button
                type="button"
                onClick={handleManualRefresh}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingLeads ? "animate-spin" : ""}`} />
                Refresh
              </button>

              <a
                href={exportUrl}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV ({activeFilter.toLowerCase()})
              </a>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Lead / Contact</th>
                  <th className="px-4 py-3">Channel</th>
                  <th className="px-4 py-3">Intent &amp; Score</th>
                  <th className="px-4 py-3">Live Enrichment</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Webhook</th>
                  <th className="px-4 py-3">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {leads.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center text-sm text-slate-500">
                      {loadingLeads
                        ? "Loading leads..."
                        : "No leads match this filter yet. Submit a sample lead or upload a CSV above."}
                    </td>
                  </tr>
                ) : (
                  leads.map((lead) => (
                    <tr
                      key={lead.id}
                      onClick={() => setSelectedLeadId(lead.id)}
                      className="cursor-pointer transition hover:bg-slate-50"
                    >
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">
                          {lead.extracted.contact_name ?? "Unknown Contact"}
                          {lead.extracted.company_name ? (
                            <span className="font-normal text-slate-500">
                              {" "}
                              · {lead.extracted.company_name}
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {lead.extracted.email ?? lead.extracted.company_domain ?? "No email/domain"}
                          {lead.duplicateHits > 0 && (
                            <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                              +{lead.duplicateHits} dup
                            </span>
                          )}
                        </div>
                        <div className="mt-1 line-clamp-1 max-w-xs text-[11px] text-slate-600">
                          {lead.extracted.summary}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700">
                          {lead.source}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <IntentBadge intent={lead.extracted.intent} />
                          <span className="font-mono text-[11px] text-slate-600">
                            {Math.round(lead.extracted.confidence_score * 100)}%
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] text-slate-500">
                          Urgency: {lead.extracted.urgency}
                          {lead.extracted.budget ? ` · ${lead.extracted.budget}` : ""}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              lead.enrichment.domain_valid
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-slate-100 text-slate-500"
                            }`}
                          >
                            MX {lead.enrichment.domain_valid ? "OK" : "—"}
                          </span>
                          {lead.enrichment.is_free_email && (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                              Free Email
                            </span>
                          )}
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              lead.enrichment.website_live
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-slate-100 text-slate-500"
                            }`}
                          >
                            Site{" "}
                            {lead.enrichment.website_live
                              ? lead.enrichment.website_status_code
                              : "—"}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={lead.status} />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1">
                          <Webhook className="h-3 w-3 text-slate-400" />
                          <WebhookBadge status={lead.webhookStatus} />
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-[11px] text-slate-500">
                        {new Date(lead.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      <LeadDetailDrawer
        leadId={selectedLeadId}
        onClose={() => setSelectedLeadId(null)}
        onLeadUpdated={fetchLeads}
      />
    </div>
  );
}
