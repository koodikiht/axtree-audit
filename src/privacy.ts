// SPDX-License-Identifier: MIT

import type { AuditFinding, NetworkEntry } from "./types.ts";

const KNOWN_TRACKER_PATTERNS = [
  /(?:^|\.)google-analytics\.com$/i,
  /(?:^|\.)googletagmanager\.com$/i,
  /(?:^|\.)doubleclick\.net$/i,
  /(?:^|\.)googlesyndication\.com$/i,
  /(?:^|\.)googleadservices\.com$/i,
  /(?:^|\.)connect\.facebook\.net$/i,
  /(?:^|\.)facebook\.com$/i,
  /(?:^|\.)analytics\.tiktok\.com$/i,
  /(?:^|\.)mc\.yandex\.ru$/i,
  /(?:^|\.)hotjar\.com$/i,
  /(?:^|\.)clarity\.ms$/i,
  /(?:^|\.)mixpanel\.com$/i,
  /(?:^|\.)segment\.io$/i,
  /(?:^|\.)fullstory\.com$/i,
  /(?:^|\.)hubspot\.com$/i,
  /(?:^|\.)hs-scripts\.com$/i,
  /(?:^|\.)hs-analytics\.net$/i,
  /(?:^|\.)hsadspixel\.net$/i,
  /(?:^|\.)linkedin\.com$/i,
  /(?:^|\.)licdn\.com$/i,
  /(?:^|\.)ads\.linkedin\.com$/i,
  /(?:^|\.)px\.ads\.linkedin\.com$/i,
  /(?:^|\.)criteo\.com$/i,
  /(?:^|\.)criteo\.net$/i,
  /(?:^|\.)taboola\.com$/i,
  /(?:^|\.)outbrain\.com$/i,
  /(?:^|\.)bing\.com$/i,
  /(?:^|\.)bat\.bing\.com$/i,
  /(?:^|\.)klaviyo\.com$/i,
  /(?:^|\.)matomo\.cloud$/i,
  /(?:^|\.)etracker\.com$/i,
  /(?:^|\.)mouseflow\.com$/i,
  /(?:^|\.)vwo\.com$/i,
  /(?:^|\.)optimizely\.com$/i,
  /(?:^|\.)amplitude\.com$/i,
  /(?:^|\.)posthog\.com$/i,
  /(?:^|\.)intercom\.io$/i,
  /(?:^|\.)intercomcdn\.com$/i,
  /(?:^|\.)zendesk\.com$/i,
  /(?:^|\.)zdassets\.com$/i,
  /(?:^|\.)pinterest\.com$/i,
  /(?:^|\.)pinimg\.com$/i,
  /(?:^|\.)ct\.pinterest\.com$/i,
  /(?:^|\.)snapchat\.com$/i,
  /(?:^|\.)sc-static\.net$/i,
  /(?:^|\.)trbo\.com$/i,
  /(?:^|\.)awin1\.com$/i,
  /(?:^|\.)adition\.com$/i,
  /(?:^|\.)emarsys\.net$/i,
];

const MULTI_PART_SUFFIXES = new Set([
  "co.uk",
  "org.uk",
  "gov.uk",
  "ac.uk",
  "me.uk",
  "net.uk",
  "nhs.uk",
  "com.au",
  "net.au",
  "org.au",
  "edu.au",
  "gov.au",
  "co.nz",
  "org.nz",
  "govt.nz",
  "co.jp",
  "ne.jp",
  "or.jp",
  "go.jp",
  "ac.jp",
  "com.br",
  "org.br",
  "gov.br",
  "co.za",
  "org.za",
  "gov.za",
  "gov.ee",
  "riik.ee",
  "pri.ee",
  "com.ee",
  "fie.ee",
  "gouv.fr",
  "gob.es",
  "gov.pl",
  "com.pl",
  "gv.at",
  "co.at",
  "or.at",
]);

function extractRegistrableDomain(hostname: string): string {
  const clean = hostname.toLowerCase().replace(/\.$/, "");
  if (
    clean === "localhost" ||
    clean.startsWith("[") ||
    clean.includes(":") ||
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(clean)
  ) {
    return clean;
  }
  const parts = clean.split(".");
  if (parts.length <= 2) return clean;
  const lastTwo = parts.slice(-2).join(".");
  if (MULTI_PART_SUFFIXES.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join(".");
  }
  return lastTwo;
}

function isWeakScriptCsp(csp: string): boolean {
  const directives = new Map<string, string>();
  for (const part of csp.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const spaceIdx = trimmed.search(/\s/);
    if (spaceIdx === -1) {
      directives.set(trimmed.toLowerCase(), "");
    } else {
      const name = trimmed.slice(0, spaceIdx).toLowerCase();
      const val = trimmed.slice(spaceIdx + 1).trim();
      if (!directives.has(name)) directives.set(name, val);
    }
  }
  const effective = directives.get("script-src") ?? directives.get("default-src") ?? "";
  if (!effective) return false;
  if (effective.includes("'unsafe-eval'")) return true;
  if (effective.includes("'unsafe-inline'")) {
    const hasNonceOrHash = /'(?:nonce-|sha256-|sha384-|sha512-|strict-dynamic)/i.test(effective);
    return !hasNonceOrHash;
  }
  return false;
}

export function inspectNetworkPrivacy(
  pageUrl: string,
  entries: NetworkEntry[],
): {
  thirdPartyHosts: string[];
  findings: AuditFinding[];
} {
  const findings: AuditFinding[] = [];
  const thirdPartySet = new Set<string>();
  const flaggedTrackers = new Set<string>();

  let baseDomain = "";
  try {
    baseDomain = extractRegistrableDomain(new URL(pageUrl).hostname);
  } catch {
    baseDomain = "";
  }

  let mainDocChecked = false;

  for (const entry of entries) {
    let parsed: URL;
    try {
      parsed = new URL(entry.url);
    } catch {
      continue;
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:" && parsed.protocol !== "wss:") {
      continue;
    }

    const host = parsed.hostname.toLowerCase();
    const regDomain = extractRegistrableDomain(host);

    if (!mainDocChecked && (entry.resourceType === "Document" || entry.url === pageUrl)) {
      mainDocChecked = true;
      const headers = entry.responseHeaders ?? {};
      const headerKeys = Object.keys(headers).reduce<Record<string, string>>((acc, k) => {
        acc[k.toLowerCase()] = headers[k];
        return acc;
      }, {});

      const csp = headerKeys["content-security-policy"];
      if (!csp) {
        findings.push({
          ruleId: "PRIV-001-MISSING-CSP",
          basis: "hardening",
          category: "privacy",
          severity: "MEDIUM",
          message: "Document response lacks a Content-Security-Policy header restricting third-party script or connect origins",
          targetUrl: entry.url,
        });
      } else if (isWeakScriptCsp(csp)) {
        findings.push({
          ruleId: "PRIV-002-WEAK-CSP",
          basis: "hardening",
          category: "privacy",
          severity: "LOW",
          message: "Content-Security-Policy script-src permits 'unsafe-inline' (without nonce/hash) or 'unsafe-eval'",
          targetUrl: entry.url,
        });
      }
    }

    if (baseDomain && regDomain !== baseDomain) {
      thirdPartySet.add(host);

      if (
        !flaggedTrackers.has(host) &&
        KNOWN_TRACKER_PATTERNS.some((re) => re.test(host))
      ) {
        flaggedTrackers.add(host);
        findings.push({
          ruleId: "PRIV-003-PRECONSENT-TRACKER",
          basis: "eprivacy-indicator",
          category: "privacy",
          severity: "HIGH",
          message: `Third-party tracking or telemetry host contacted on initial page load prior to user interaction (ePrivacy Art. 5(3) indicator): ${host}`,
          targetUrl: entry.url,
          resourceType: entry.resourceType,
        });
      }
    }
  }

  return {
    thirdPartyHosts: Array.from(thirdPartySet).toSorted(),
    findings,
  };
}
