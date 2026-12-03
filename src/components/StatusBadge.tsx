"use client";

import type { LeadIntent, LeadStatus, WebhookStatus } from "@/lib/types";

const STATUS_STYLES: Record<LeadStatus, string> = {
  AUTO_QUALIFIED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  APPROVED: "bg-blue-50 text-blue-700 border-blue-200",
  NEEDS_REVIEW: "bg-amber-50 text-amber-800 border-amber-200",
  REJECTED: "bg-rose-50 text-rose-700 border-rose-200",
};

const STATUS_LABELS: Record<LeadStatus, string> = {
  AUTO_QUALIFIED: "Auto-Qualified",
  APPROVED: "Approved",
  NEEDS_REVIEW: "Needs Review",
  REJECTED: "Rejected",
};

export function StatusBadge({ status }: { status: LeadStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
        STATUS_STYLES[status] ?? "bg-slate-100 text-slate-700 border-slate-200"
      }`}
    >
      {STATUS_LABELS[status] ?? status}
    </span>
  );
}

const INTENT_STYLES: Record<LeadIntent, string> = {
  SALES: "bg-indigo-50 text-indigo-700 border-indigo-200",
  PARTNERSHIP: "bg-violet-50 text-violet-700 border-violet-200",
  SUPPORT: "bg-sky-50 text-sky-700 border-sky-200",
  SPAM: "bg-rose-50 text-rose-700 border-rose-200",
  UNKNOWN: "bg-slate-100 text-slate-600 border-slate-200",
};

export function IntentBadge({ intent }: { intent: LeadIntent }) {
  return (
    <span
      className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium ${
        INTENT_STYLES[intent] ?? INTENT_STYLES.UNKNOWN
      }`}
    >
      {intent}
    </span>
  );
}

const WEBHOOK_STYLES: Record<WebhookStatus, string> = {
  SENT: "bg-emerald-50 text-emerald-700 border-emerald-200",
  FAILED: "bg-rose-50 text-rose-700 border-rose-200",
  NO_URL: "bg-amber-50 text-amber-700 border-amber-200",
  NOT_TRIGGERED: "bg-slate-100 text-slate-500 border-slate-200",
};

export function WebhookBadge({ status }: { status: WebhookStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-medium ${
        WEBHOOK_STYLES[status] ?? WEBHOOK_STYLES.NOT_TRIGGERED
      }`}
    >
      {status.replace("_", " ")}
    </span>
  );
}
