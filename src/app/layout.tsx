import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "LeadFlow Triage — Messy Lead Intake & Triage Pipeline",
  description:
    "End-to-end B2B lead intake, Gemini structured extraction, live DNS/HTTP enrichment, deterministic routing, human review queue, and outbound webhook delivery.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
