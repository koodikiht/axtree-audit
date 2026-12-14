// SPDX-License-Identifier: MIT

import { renderCompactAXTree } from "./axtree.ts";
import type { AuditFinding, AXAuditReport, FindingBasis, Severity } from "./types.ts";
import { VERSION } from "./version.ts";

const COMPACT_RULE_TEXT: Record<string, string> = {
  "WCAG-4.1.2-NAME": "Interactive control missing accessible name",
  "WCAG-4.1.2-FOCUS-HIDDEN": "Focusable element ignored in AXTree", // gitleaks:allow
  "WCAG-1.1.1-IMG": "Non-decorative image missing accessible label",
  "WCAG-2.4.4-LINK": "Link has generic non-descriptive text",
  "WCAG-1.3.1-LANDMARK": "Missing 'main' landmark region",
  "WCAG-1.3.1-HEADING-ORDER": "Skipped heading hierarchy level",
  "PRIV-001-MISSING-CSP": "Missing Content-Security-Policy header",
  "PRIV-002-WEAK-CSP": "Permissive CSP ('unsafe-inline' / 'unsafe-eval')",
  "PRIV-003-PRECONSENT-TRACKER": "Pre-consent tracker host (ePrivacy 5(3))",
};

const WCAG22_ANCHORS: Record<string, string> = {
  "1.1.1": "non-text-content",
  "1.3.1": "info-and-relationships",
  "2.4.4": "link-purpose-in-context",
  "4.1.2": "name-role-value",
};

const SEVERITY_RANK: Record<string, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
  INFO: 0,
};

function resolveBasis(f: AuditFinding): FindingBasis {
  if (f.basis) return f.basis;
  if (f.ruleId === "WCAG-2.4.4-LINK") return "wcag-a-heuristic";
  if (f.ruleId === "WCAG-1.3.1-LANDMARK" || f.ruleId === "WCAG-1.3.1-HEADING-ORDER") {
    return "best-practice";
  }
  if (f.ruleId === "PRIV-003-PRECONSENT-TRACKER") return "eprivacy-indicator";
  if (f.ruleId === "PRIV-001-MISSING-CSP" || f.ruleId === "PRIV-002-WEAK-CSP") return "hardening";
  if (f.category === "privacy") return "hardening";
  return "wcag-a";
}

function sarifLevel(sev: Severity): "error" | "warning" | "note" {
  if (sev === "CRITICAL" || sev === "HIGH") return "error";
  if (sev === "MEDIUM") return "warning";
  return "note";
}

function normalizeSarifUri(raw: string): string {
  const normalized = raw.replace(/\\/g, "/");
  if (/^https?:\/\//i.test(normalized)) {
    try {
      const u = new URL(normalized);
      const joined = `${u.host}${u.pathname}`.replace(/^\/+/, "").replace(/\/+$/, "");
      return joined || u.host || "page";
    } catch {
      return normalized.replace(/^https?:\/\//i, "").replace(/^\/+/, "") || "page";
    }
  }
  const cwdPrefix = `${process.cwd().replace(/\\/g, "/").replace(/\/+$/, "")}/`;
  const relative = normalized.startsWith(cwdPrefix)
    ? normalized.slice(cwdPrefix.length)
    : normalized.replace(/^\/+/, "");
  return relative || "snapshot.json";
}

export function formatSarif(report: AXAuditReport): string {
  const rulesMap = new Map<
    string,
    {
      id: string;
      shortDescription: { text: string };
      defaultConfiguration: { level: "error" | "warning" | "note" };
    }
  >();
  for (const f of report.findings) {
    if (!rulesMap.has(f.ruleId)) {
      rulesMap.set(f.ruleId, {
        id: f.ruleId,
        shortDescription: { text: COMPACT_RULE_TEXT[f.ruleId] ?? f.message },
        defaultConfiguration: { level: sarifLevel(f.severity) },
      });
    }
  }

  const sarif = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "axtree-audit",
            version: VERSION,
            informationUri: "https://github.com/koodikiht/axtree-audit",
            rules: Array.from(rulesMap.values()),
          },
        },
        results: report.findings.map((f) => ({
          ruleId: f.ruleId,
          level: sarifLevel(f.severity),
          message: { text: f.message },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: normalizeSarifUri(f.targetUrl ?? report.target) },
                region: { startLine: 1 },
              },
            },
          ],
          properties: {
            category: f.category,
            basis: resolveBasis(f),
            severity: f.severity,
            wcagCriterion: f.wcagCriterion,
            nodeId: f.nodeId,
            backendDOMNodeId: f.backendDOMNodeId,
            targetUrl: f.targetUrl ?? report.target,
            ...(f.selector ? { selector: f.selector } : {}),
            ...(f.resourceType ? { resourceType: f.resourceType } : {}),
          },
        })),
      },
    ],
  };

  return JSON.stringify(sarif, null, 2);
}

export function formatW3CEarl(report: AXAuditReport): string {
  const earl = {
    "@context": {
      earl: "http://www.w3.org/ns/earl#",
      dct: "http://purl.org/dc/terms/",
      doap: "http://usefulinc.com/ns/doap#",
      foaf: "http://xmlns.com/foaf/0.1/",
      assertedBy: { "@id": "earl:assertedBy", "@type": "@id" },
      subject: { "@id": "earl:subject", "@type": "@id" },
      test: { "@id": "earl:test", "@type": "@id" },
      result: { "@id": "earl:result" },
      mode: { "@id": "earl:mode", "@type": "@id" },
      outcome: { "@id": "earl:outcome", "@type": "@id" },
      pointer: { "@id": "earl:pointer" },
      title: "dct:title",
      description: "dct:description",
      date: "dct:date",
      source: { "@id": "dct:source", "@type": "@id" },
      isPartOf: { "@id": "dct:isPartOf", "@type": "@id" },
      hasVersion: "doap:release",
      homepage: { "@id": "foaf:homepage", "@type": "@id" },
    },
    "@graph": [
      {
        "@id": "#assertor",
        "@type": ["earl:Assertor", "earl:Software"],
        title: "axtree-audit",
        hasVersion: VERSION,
        homepage: "https://github.com/koodikiht/axtree-audit",
      },
      {
        "@id": "#subject",
        "@type": ["earl:TestSubject"],
        source: report.target,
        date: report.timestamp,
      },
      ...report.findings.map((f, idx) => {
        const basis = resolveBasis(f);
        const wcagAnchor =
          f.wcagCriterion && (basis === "wcag-a" || basis === "wcag-a-heuristic")
            ? WCAG22_ANCHORS[f.wcagCriterion]
            : undefined;
        const outcome =
          basis === "wcag-a-heuristic" || basis === "eprivacy-indicator"
            ? "earl:cantTell"
            : "earl:failed";
        return {
          "@id": `#assertion-${idx + 1}`,
          "@type": "earl:Assertion",
          assertedBy: "#assertor",
          subject: "#subject",
          mode: "earl:automatic",
          test: {
            "@id": `https://github.com/koodikiht/axtree-audit/rules/${f.ruleId}`,
            title: f.ruleId,
            ...(wcagAnchor ? { isPartOf: `https://www.w3.org/TR/WCAG22/#${wcagAnchor}` } : {}),
          },
          result: {
            "@type": "earl:TestResult",
            outcome,
            description: f.message,
            pointer: f.nodeId
              ? `axnode:${f.nodeId}${f.backendDOMNodeId ? ` (backendDOMNodeId:${f.backendDOMNodeId}${f.selector ? `, selector:${f.selector}` : ""})` : ""}`
              : f.targetUrl,
          },
        };
      }),
    ],
  };

  return JSON.stringify(earl, null, 2);
}

function paint(text: string, code: string, color: boolean): string {
  return color ? `\x1b[${code}m${text}\x1b[0m` : text;
}

function basisOrder(basis: FindingBasis): number {
  if (basis === "wcag-a") return 0;
  if (basis === "eprivacy-indicator") return 1;
  if (basis === "wcag-a-heuristic") return 2;
  if (basis === "best-practice") return 3;
  return 4;
}

function shortBadge(f: AuditFinding, basis: FindingBasis): string {
  if ((basis === "wcag-a" || basis === "wcag-a-heuristic") && f.wcagCriterion) {
    return `WCAG ${f.wcagCriterion}`;
  }
  if (basis === "eprivacy-indicator") return "ePrivacy";
  if (basis === "best-practice") return "Best prac.";
  return "CSP";
}

function basisColorCode(basis: FindingBasis, sev: Severity): string {
  if (basis === "wcag-a" || basis === "eprivacy-indicator") return "31";
  if (basis === "wcag-a-heuristic" || basis === "best-practice") return "33";
  return sev === "LOW" ? "2" : "33";
}

function countByBasis(findings: AuditFinding[]): {
  wcagA: number;
  heuristic: number;
  trackers: number;
  advisory: number;
} {
  let wcagA = 0;
  let heuristic = 0;
  let trackers = 0;
  let advisory = 0;
  for (const f of findings) {
    const b = resolveBasis(f);
    if (b === "wcag-a") wcagA++;
    else if (b === "wcag-a-heuristic") heuristic++;
    else if (b === "eprivacy-indicator") trackers++;
    else advisory++;
  }
  return { wcagA, heuristic, trackers, advisory };
}

function extractHost(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

function truncateText(text: string, maxLen = 64): string {
  return text.length > maxLen ? `${text.slice(0, maxLen - 3)}...` : text;
}

function cleanSelector(raw: string): string {
  return raw.replace(/\[(href|src)="([^"]+)"\]/g, (_m, attr: string, val: string) => {
    if (/^https?:\/\//i.test(val)) {
      try {
        const u = new URL(val);
        const path = `${u.pathname}${u.search}`;
        const compact = path && path !== "/" ? path : u.host;
        return `[${attr}="${truncateText(compact, 40)}"]`;
      } catch {
        return `[${attr}="${truncateText(val, 40)}"]`;
      }
    }
    return `[${attr}="${truncateText(val, 40)}"]`;
  });
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function summarizeRoles(items: AuditFinding[]): string {
  const counts = new Map<string, number>();
  for (const f of items) {
    const match = f.message.match(/role '([^']+)'|role=([a-z0-9_-]+)/i);
    const role = match?.[1] ?? match?.[2];
    if (role) counts.set(role, (counts.get(role) ?? 0) + 1);
  }
  if (counts.size === 0) return "";
  const parts = Array.from(counts.entries())
    .toSorted((a, b) => b[1] - a[1])
    .map(([role, n]) => `${n} ${n === 1 ? role : `${role}s`}`);
  return ` (${parts.join(", ")})`;
}

function formatCategoryHeader(cat: "accessibility" | "privacy", findings: AuditFinding[]): string {
  const c = countByBasis(findings);
  const parts: string[] = [];
  if (c.wcagA > 0) parts.push(`${c.wcagA} WCAG 2.2 Level A`);
  if (c.heuristic > 0) parts.push(`${c.heuristic} WCAG 2.2 heuristic`);
  if (c.trackers > 0) parts.push(plural(c.trackers, "tracker host", "tracker hosts"));
  if (c.advisory > 0) {
    parts.push(cat === "privacy" ? `${c.advisory} CSP advisory` : `${c.advisory} advisory`);
  }
  const title = cat === "accessibility" ? "Accessibility" : "Privacy";
  return `${title} - ${parts.join(", ")}`;
}

function groupHeadline(ruleId: string, items: AuditFinding[]): string {
  const n = items.length;
  if (ruleId === "WCAG-4.1.2-NAME") {
    const roles = summarizeRoles(items);
    return `${plural(n, "control", "controls")} without accessible name${roles}`;
  }
  if (ruleId === "WCAG-4.1.2-FOCUS-HIDDEN") {
    const roles = summarizeRoles(items);
    return `${plural(n, "focusable element", "focusable elements")} hidden from AXTree${roles}`;
  }
  if (ruleId === "WCAG-1.1.1-IMG") {
    return `${plural(n, "image", "images")} without alt text`;
  }
  if (ruleId === "WCAG-2.4.4-LINK") {
    if (n === 1) {
      const match = items[0].message.match(/name '([^']+)'/);
      const label = match ? ` '${match[1]}'` : "";
      return `Generic link text${label} (heuristic)`;
    }
    return `${n} links with generic text (heuristic)`;
  }
  if (ruleId === "WCAG-1.3.1-LANDMARK") {
    return "Missing <main> landmark";
  }
  if (ruleId === "WCAG-1.3.1-HEADING-ORDER") {
    if (n === 1) {
      const match = items[0].message.match(/from (h\d+) to (h\d+)/i);
      return match ? `Skipped heading level (${match[1]} -> ${match[2]})` : "Skipped heading level";
    }
    return `${n} skipped heading levels`;
  }
  if (ruleId === "PRIV-003-PRECONSENT-TRACKER") {
    return `${plural(n, "tracker host", "tracker hosts")} contacted before interaction`;
  }
  if (ruleId === "PRIV-001-MISSING-CSP") {
    return "Missing Content-Security-Policy header";
  }
  if (ruleId === "PRIV-002-WEAK-CSP") {
    return "Permissive CSP ('unsafe-inline' / 'unsafe-eval')";
  }
  const base = COMPACT_RULE_TEXT[ruleId] ?? items[0].message;
  return n === 1 ? base : `${n}x ${base}`;
}

function formatDomRef(f: AuditFinding, includeNodeId: boolean): string {
  const sel = f.selector ? truncateText(cleanSelector(f.selector), 62) : "";
  if (includeNodeId) {
    const parts: string[] = [];
    if (f.nodeId) parts.push(`nodeId=${f.nodeId}`);
    if (sel) parts.push(sel);
    else if (f.targetUrl) parts.push(truncateText(f.targetUrl, 62));
    return parts.join("  ");
  }
  if (sel) return sel;
  if (f.nodeId) return `nodeId=${f.nodeId}`;
  if (f.targetUrl) return truncateText(f.targetUrl, 62);
  return "";
}

function collapsePreviewRefs(refs: string[]): string[] {
  const counts = new Map<string, number>();
  for (const r of refs) {
    if (!r) continue;
    counts.set(r, (counts.get(r) ?? 0) + 1);
  }
  return Array.from(counts.entries()).map(([label, n]) => (n > 1 ? `${label} (x${n})` : label));
}

export function formatTextSummary(
  report: AXAuditReport,
  includeTree = false,
  options?: { color?: boolean; all?: boolean; failOn?: string },
): string {
  const color = options?.color ?? false;
  const showAll = options?.all ?? false;
  const lines: string[] = [];

  lines.push(paint(`axtree-audit v${VERSION}  ${report.target}`, "1", color));

  const networkInspected =
    report.networkInspected ??
    (report.thirdPartyHosts.length > 0 || report.findings.some((f) => f.category === "privacy"));
  const hasMissingCsp = report.findings.some((f) => f.ruleId === "PRIV-001-MISSING-CSP");
  const hasWeakCsp = report.findings.some((f) => f.ruleId === "PRIV-002-WEAK-CSP");
  const mainStatus =
    report.semanticNodeCount === 0
      ? paint("n/a", "2", color)
      : report.landmarks.includes("main")
        ? paint("yes", "32", color)
        : paint("missing", "33", color);
  const cspStatus = hasMissingCsp
    ? paint("missing", "33", color)
    : hasWeakCsp
      ? paint("permissive", "33", color)
      : networkInspected
        ? paint("ok", "32", color)
        : paint("n/a", "2", color);
  const thirdPartyPart = networkInspected
    ? plural(report.thirdPartyHosts.length, "host", "hosts")
    : paint("n/a", "2", color);

  lines.push(
    `${report.semanticNodeCount.toLocaleString("en-US")} nodes (${report.interactiveCount} interactive) | <main>: ${mainStatus} | CSP: ${cspStatus} | 3rd-party: ${thirdPartyPart}`,
  );

  if (report.httpStatus !== undefined && report.httpStatus >= 400) {
    lines.push(
      paint(
        `Warning: HTTP ${report.httpStatus} returned (possible WAF/bot challenge, ${report.semanticNodeCount} nodes rendered)`,
        "33",
        color,
      ),
    );
  } else if (report.networkInspected && report.semanticNodeCount > 0 && report.semanticNodeCount <= 5) {
    lines.push(
      paint(
        `Warning: only ${report.semanticNodeCount} semantic node(s) rendered (possible WAF/bot challenge or empty SPA shell)`,
        "33",
        color,
      ),
    );
  }

  if (report.findings.length === 0) {
    lines.push("");
    lines.push(paint("No accessibility or privacy issues found.", "32", color));
  } else {
    const categories: Array<"accessibility" | "privacy"> = ["accessibility", "privacy"];
    const badgeWidth = 10;
    const detailIndent = " ".repeat(2 + badgeWidth + 2);

    for (const cat of categories) {
      const catFindings = report.findings.filter((f) => f.category === cat);
      if (catFindings.length === 0) continue;

      const grouped = new Map<string, AuditFinding[]>();
      for (const f of catFindings) {
        const list = grouped.get(f.ruleId);
        if (list) list.push(f);
        else grouped.set(f.ruleId, [f]);
      }

      const entries = Array.from(grouped.entries())
        .map(([ruleId, items]) => {
          const basis = resolveBasis(items[0]);
          return { ruleId, basis, severity: items[0].severity, items };
        })
        .toSorted((a, b) => {
          const basisDiff = basisOrder(a.basis) - basisOrder(b.basis);
          if (basisDiff !== 0) return basisDiff;
          return b.items.length - a.items.length;
        });

      lines.push("");
      lines.push(paint(formatCategoryHeader(cat, catFindings), "1", color));

      for (const entry of entries) {
        const badgeText = shortBadge(entry.items[0], entry.basis).padEnd(badgeWidth);
        const badge = paint(badgeText, basisColorCode(entry.basis, entry.severity), color);
        lines.push(`  ${badge}  ${groupHeadline(entry.ruleId, entry.items)}`);

        if (entry.ruleId === "PRIV-003-PRECONSENT-TRACKER") {
          const rows = entry.items.map((f) => ({
            host: showAll && f.targetUrl ? truncateText(f.targetUrl, 58) : (extractHost(f.targetUrl) ?? f.targetUrl ?? ""),
            type: f.resourceType ?? "",
          }));
          const hostWidth = Math.max(...rows.map((r) => r.host.length), 0);
          for (const r of rows) {
            const typeCol = r.type ? `  ${r.type}` : "";
            lines.push(paint(`${detailIndent}${r.host.padEnd(hostWidth)}${typeCol}`, "2", color));
          }
          continue;
        }

        if (entry.ruleId === "WCAG-1.3.1-LANDMARK" || entry.ruleId === "PRIV-001-MISSING-CSP" || entry.ruleId === "PRIV-002-WEAK-CSP") {
          continue;
        }

        if (showAll) {
          for (const item of entry.items) {
            const ref = formatDomRef(item, true);
            if (ref) lines.push(paint(`${detailIndent}${ref}`, "2", color));
          }
          continue;
        }

        const maxPreview = 5;
        const previewItems = entry.items.slice(0, maxPreview).map((f) => formatDomRef(f, false));
        const collapsed = collapsePreviewRefs(previewItems);
        const remaining = Math.max(0, entry.items.length - maxPreview);
        for (const ref of collapsed) {
          lines.push(paint(`${detailIndent}${ref}`, "2", color));
        }
        if (remaining > 0) {
          lines.push(paint(`${detailIndent}+${remaining} more (--all to list with nodeId)`, "2", color));
        }
      }
    }
  }

  const failKey = options?.failOn?.trim().toUpperCase();
  if (failKey && failKey !== "NONE" && SEVERITY_RANK[failKey] !== undefined) {
    const minRank = SEVERITY_RANK[failKey];
    const matched = report.findings.filter((f) => (SEVERITY_RANK[f.severity] ?? 0) >= minRank).length;
    const statusText = matched > 0 ? `FAIL (${matched} matching)` : "PASS (0 matching)";
    const statusColored = paint(statusText, matched > 0 ? "31" : "32", color);
    lines.push("");
    lines.push(`Gate (--fail-on ${failKey.toLowerCase()}): ${statusColored}`);
  }

  if (includeTree && report.tree.length > 0) {
    lines.push("");
    lines.push(paint("Computed Semantic AXTree", "1", color));
    lines.push(renderCompactAXTree(report.tree));
  }

  return lines.join("\n");
}
