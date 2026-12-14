#!/usr/bin/env bun
// SPDX-License-Identifier: MIT

import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSemanticAXTree } from "./axtree.ts";
import { fetchLiveCDPAXTree } from "./cdp.ts";
import { inspectNetworkPrivacy } from "./privacy.ts";
import { formatSarif, formatTextSummary, formatW3CEarl } from "./reporters.ts";
import type { AuditFinding, AXAuditReport, NetworkEntry, RawAXNode } from "./types.ts";
import { VERSION } from "./version.ts";

export interface SnapshotInput {
  url?: string;
  nodes: RawAXNode[];
  network?: NetworkEntry[];
  selectors?: Record<number, string>;
  httpStatus?: number;
}

export function auditAXSnapshot(input: SnapshotInput, fallbackTarget = "snapshot.json"): AXAuditReport {
  const target = input.url ?? fallbackTarget;
  const axRes = buildSemanticAXTree(input.nodes);
  const netRes = input.network
    ? inspectNetworkPrivacy(target, input.network)
    : { thirdPartyHosts: [], findings: [] };

  const allFindings = [...axRes.findings, ...netRes.findings].map((f) => {
    if (f.backendDOMNodeId && input.selectors?.[f.backendDOMNodeId] && !f.selector) {
      return { ...f, selector: input.selectors[f.backendDOMNodeId] };
    }
    return f;
  });

  return {
    target,
    timestamp: new Date().toISOString(),
    totalRawNodes: input.nodes.length,
    semanticNodeCount: axRes.semanticNodeCount,
    interactiveCount: axRes.interactiveCount,
    landmarks: axRes.landmarks,
    tree: axRes.roots,
    thirdPartyHosts: netRes.thirdPartyHosts,
    networkInspected: Boolean(input.network && input.network.length > 0),
    ...(input.httpStatus !== undefined ? { httpStatus: input.httpStatus } : {}),
    findings: allFindings,
  };
}

const SEVERITY_RANK: Record<string, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
  INFO: 0,
};

export function shouldFailForSeverity(findings: AuditFinding[], threshold: string): boolean {
  const key = threshold.trim().toUpperCase();
  if (!key || key === "NONE") return false;
  const minRank = SEVERITY_RANK[key];
  if (minRank === undefined) {
    throw new Error(`Invalid --fail-on severity threshold: ${threshold}`);
  }
  return findings.some((f) => (SEVERITY_RANK[f.severity] ?? 0) >= minRank);
}

function printUsage(): void {
  console.log(`axtree-audit v${VERSION} - Out-of-band CDP Accessibility Tree (WCAG 2.2) & privacy verifier

Usage:
  axtree-audit scan <snapshot.json> [--format text|json|sarif|earl] [--output <file>] [--no-tree] [--fail-on critical|high|medium|low|none] [--fail-on-high]
  axtree-audit live [--url <https://...>] [--cdp http://127.0.0.1:9222] [--format text|json|sarif|earl] [--output <file>] [--no-tree] [--fail-on critical|high|medium|low|none] [--fail-on-high]
  axtree-audit --live <https://...> [--cdp http://127.0.0.1:9222] [--format text|json|sarif|earl] [--output <file>]
  axtree-audit --version
  axtree-audit --help
`);
}

export async function runCli(args: string[]): Promise<number> {
  if (args.includes("--version") || args.includes("-v")) {
    console.log(`axtree-audit ${VERSION}`);
    return 0;
  }
  if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
    printUsage();
    return 0;
  }

  let cmd = args[0];
  let format = "text";
  let cdpUrl = "http://127.0.0.1:9222";
  let navUrl: string | undefined;
  let showTree = false;
  let showAll = false;
  let outputPath: string | undefined;
  let failOn = "none";
  let snapshotPath: string | undefined;

  if (cmd === "scan") {
    snapshotPath = args[1];
  } else if (cmd === "--live") {
    cmd = "live";
    if (args[1] && !args[1].startsWith("--")) {
      navUrl = args[1];
    }
  } else if (cmd === "live" && args[1] && !args[1].startsWith("--")) {
    navUrl = args[1];
  }

  for (let i = 1; i < args.length; i++) {
    if (args[i] === "--format" && args[i + 1]) {
      format = args[++i];
    } else if (args[i] === "--cdp" && args[i + 1]) {
      cdpUrl = args[++i];
    } else if ((args[i] === "--url" || args[i] === "--live") && args[i + 1]) {
      navUrl = args[++i];
      cmd = "live";
    } else if ((args[i] === "--output" || args[i] === "-o") && args[i + 1]) {
      outputPath = args[++i];
    } else if (args[i] === "--tree") {
      showTree = true;
    } else if (args[i] === "--all") {
      showAll = true;
    } else if (args[i] === "--no-tree") {
      showTree = false;
    } else if (args[i] === "--fail-on" && args[i + 1]) {
      failOn = args[++i];
    } else if (args[i] === "--fail-on-high") {
      failOn = "high";
    }
  }

  let report: AXAuditReport;

  if (cmd === "scan" && snapshotPath) {
    const raw = JSON.parse(readFileSync(snapshotPath, "utf8")) as SnapshotInput | RawAXNode[];
    const input: SnapshotInput = Array.isArray(raw) ? { nodes: raw } : raw;
    report = auditAXSnapshot(input, snapshotPath);
  } else if (cmd === "live") {
    const live = await fetchLiveCDPAXTree(cdpUrl, navUrl);
    report = auditAXSnapshot(
      {
        url: live.pageUrl,
        nodes: live.nodes,
        network: live.network,
        selectors: live.selectors,
        httpStatus: live.httpStatus,
      },
      live.pageUrl,
    );
  } else {
    printUsage();
    return 1;
  }

  const colorTty =
    !outputPath &&
    Boolean(process.stdout?.isTTY) &&
    (process.env.NO_COLOR ?? "") === "" &&
    process.env.TERM !== "dumb";

  let serialized: string;
  if (format === "sarif") {
    serialized = formatSarif(report);
  } else if (format === "earl") {
    serialized = formatW3CEarl(report);
  } else if (format === "json") {
    serialized = JSON.stringify(report, null, 2);
  } else {
    serialized = formatTextSummary(report, showTree, { color: colorTty, all: showAll, failOn });
  }

  if (outputPath) {
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, `${serialized}\n`, "utf8");
  } else {
    console.log(serialized);
  }

  return shouldFailForSeverity(report.findings, failOn) ? 2 : 0;
}

const isMain =
  import.meta.main ??
  Boolean(process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href);

if (isMain) {
  const code = await runCli(process.argv.slice(2));
  process.exit(code);
}
