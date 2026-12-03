import dns from "node:dns/promises";
import net from "node:net";
import type { EnrichmentResult, ExtractedLead } from "@/lib/types";

const FREE_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.in",
  "yahoo.co.uk",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "zoho.com",
  "yandex.com",
  "mail.com",
  "gmx.com",
  "rediffmail.com",
]);

const DNS_TIMEOUT_MS = 4_000;
const HTTP_TIMEOUT_MS = 5_000;
const MAX_REDIRECTS = 3;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8 ("this" network)
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    return isPrivateOrReservedIpv4(ip);
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === "::1" || lower === "::") return true;
    if (lower.startsWith("fe80:")) return true; // link-local
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // unique local (ULA)
    if (lower.startsWith("::ffff:")) {
      return isPrivateOrReservedIpv4(lower.slice("::ffff:".length));
    }
    return false;
  }
  return true;
}

/**
 * Validates that a hostname or URL is safe for outbound server-side fetch
 * (SSRF guard against localhost, internal hostnames, non-HTTP schemes, and private IPs).
 */
export async function assertSafePublicUrl(
  rawUrl: string
): Promise<{ safe: true; url: URL } | { safe: false; reason: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { safe: false, reason: `Malformed URL: ${rawUrl}` };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { safe: false, reason: `Blocked unsafe protocol: ${parsed.protocol}` };
  }

  if (parsed.username || parsed.password) {
    return { safe: false, reason: "Blocked URL containing embedded credentials." };
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    !hostname ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".arpa")
  ) {
    return { safe: false, reason: `Blocked restricted hostname: ${hostname}` };
  }

  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      return { safe: false, reason: `Blocked private/reserved IP address: ${hostname}` };
    }
    return { safe: true, url: parsed };
  }

  try {
    const records = await withTimeout(
      dns.lookup(hostname, { all: true }),
      DNS_TIMEOUT_MS,
      `DNS lookup for ${hostname}`
    );
    if (records.length === 0) {
      return { safe: false, reason: `No DNS records found for ${hostname}` };
    }
    for (const record of records) {
      if (isPrivateOrReservedIp(record.address)) {
        return {
          safe: false,
          reason: `Blocked DNS resolution to private/reserved IP (${record.address})`,
        };
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { safe: false, reason: `DNS resolution failed for ${hostname}: ${message}` };
  }

  return { safe: true, url: parsed };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractHtmlTitle(htmlSnippet: string): string | null {
  const match = htmlSnippet.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!match || !match[1]) return null;
  const decoded = decodeHtmlEntities(match[1]);
  return decoded.length > 0 ? decoded.slice(0, 200) : null;
}

async function readSnippetText(response: Response, maxBytes = 65_536): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(combined);
}

async function fetchWebsiteWithSsrfGuard(
  initialUrl: string
): Promise<{ statusCode: number; title: string | null }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const safety = await assertSafePublicUrl(currentUrl);
    if (!safety.safe) {
      throw new Error(safety.reason);
    }

    const res = await fetch(safety.url.toString(), {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      headers: {
        "User-Agent": "LeadTriagePipeline/1.0 (+https://vercel.app)",
        Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) {
        return { statusCode: res.status, title: null };
      }
      currentUrl = new URL(location, safety.url).toString();
      continue;
    }

    const contentType = res.headers.get("content-type") ?? "";
    let title: string | null = null;
    if (contentType.toLowerCase().includes("text/html") || contentType === "") {
      const snippet = await readSnippetText(res);
      title = extractHtmlTitle(snippet);
    }
    return { statusCode: res.status, title };
  }

  throw new Error(`Exceeded maximum redirects (${MAX_REDIRECTS})`);
}

/**
 * Performs live email DNS/MX verification and live company website check with
 * strict timeouts, SSRF protection, and graceful degradation.
 */
export async function enrichLead(extracted: ExtractedLead): Promise<EnrichmentResult> {
  const errors: string[] = [];
  let domainValid = false;
  let isFreeEmail = false;
  let websiteLive = false;
  let websiteStatusCode: number | null = null;
  let websiteTitle: string | null = null;

  const emailDomain = extracted.email?.split("@")[1]?.toLowerCase().trim() ?? null;

  if (emailDomain) {
    isFreeEmail = FREE_EMAIL_DOMAINS.has(emailDomain);
    try {
      const mxRecords = await withTimeout(
        dns.resolveMx(emailDomain),
        DNS_TIMEOUT_MS,
        `MX lookup for ${emailDomain}`
      );
      domainValid = Array.isArray(mxRecords) && mxRecords.length > 0;
      if (!domainValid) {
        errors.push(`No MX records found for email domain '${emailDomain}'.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`Email domain MX lookup failed for '${emailDomain}': ${msg}`);
    }
  }

  // Only fall back to emailDomain for website checks if it is NOT a free email provider.
  const targetCompanyDomain =
    extracted.company_domain ?? (emailDomain && !isFreeEmail ? emailDomain : null);

  if (targetCompanyDomain) {
    const cleanDomain = targetCompanyDomain.replace(/^https?:\/\//i, "").split("/")[0] ?? "";
    if (!cleanDomain) {
      errors.push("Invalid company domain for website check.");
    } else {
      try {
        const result = await fetchWebsiteWithSsrfGuard(`https://${cleanDomain}`);
        websiteStatusCode = result.statusCode;
        websiteTitle = result.title;
        websiteLive = result.statusCode >= 200 && result.statusCode < 400;
        if (!websiteLive) {
          errors.push(`Website '${cleanDomain}' responded with HTTP ${result.statusCode}.`);
        }
      } catch (httpsErr) {
        const httpsMsg = httpsErr instanceof Error ? httpsErr.message : String(httpsErr);
        // Only retry plain HTTP if the failure wasn't an explicit SSRF block.
        if (httpsMsg.startsWith("Blocked")) {
          errors.push(`Website check blocked (${cleanDomain}): ${httpsMsg}`);
        } else {
          try {
            const fallbackResult = await fetchWebsiteWithSsrfGuard(`http://${cleanDomain}`);
            websiteStatusCode = fallbackResult.statusCode;
            websiteTitle = fallbackResult.title;
            websiteLive = fallbackResult.statusCode >= 200 && fallbackResult.statusCode < 400;
            if (!websiteLive) {
              errors.push(
                `Website '${cleanDomain}' responded with HTTP ${fallbackResult.statusCode}.`
              );
            }
          } catch (httpErr) {
            const httpMsg = httpErr instanceof Error ? httpErr.message : String(httpErr);
            errors.push(`Website unreachable (${cleanDomain}): ${httpMsg}`);
          }
        }
      }
    }
  }

  return {
    domain_valid: domainValid,
    is_free_email: isFreeEmail,
    website_live: websiteLive,
    website_status_code: websiteStatusCode,
    website_title: websiteTitle,
    enrichment_errors: errors,
  };
}
