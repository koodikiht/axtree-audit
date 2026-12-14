// SPDX-License-Identifier: MIT

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "bun:test";
import { buildSemanticAXTree } from "../src/axtree.ts";
import { auditAXSnapshot, shouldFailForSeverity } from "../src/cli.ts";
import { inspectNetworkPrivacy } from "../src/privacy.ts";
import { formatSarif, formatTextSummary, formatW3CEarl } from "../src/reporters.ts";
import type { RawAXNode } from "../src/types.ts";

const SAMPLE_NODES: RawAXNode[] = [
  {
    nodeId: "1",
    role: { type: "role", value: "RootWebArea" },
    name: { type: "computedString", value: "Portal Dashboard" },
    childIds: ["2", "3", "4", "5", "6"],
  },
  {
    nodeId: "2",
    role: { type: "role", value: "generic" },
    ignored: true,
    childIds: ["7"],
  },
  {
    nodeId: "7",
    role: { type: "role", value: "heading" },
    name: { type: "computedString", value: "Overview" },
    properties: [{ name: "level", value: { type: "integer", value: 1 } }],
  },
  {
    nodeId: "3",
    role: { type: "role", value: "heading" },
    name: { type: "computedString", value: "Skipped Subheading" },
    properties: [{ name: "level", value: { type: "integer", value: 3 } }],
  },
  {
    nodeId: "4",
    role: { type: "role", value: "button" },
    name: { type: "computedString", value: "" },
    properties: [{ name: "focusable", value: { type: "boolean", value: true } }],
    backendDOMNodeId: 42,
  },
  {
    nodeId: "5",
    role: { type: "role", value: "link" },
    name: { type: "computedString", value: "Click here" },
    properties: [{ name: "focusable", value: { type: "boolean", value: true } }],
  },
  {
    nodeId: "6",
    role: { type: "role", value: "image" },
    name: { type: "computedString", value: "" },
  },
];

describe("axtree-audit v0.1.0 core verification", () => {
  test("collapses ignored wrappers and flags WCAG 4.1.2, 2.4.4, 1.1.1, and 1.3.1 violations", () => {
    const res = buildSemanticAXTree(SAMPLE_NODES);

    expect(res.roots.length).toBe(1);
    expect(res.interactiveCount).toBe(2);
    const ruleIds = res.findings.map((f) => f.ruleId);
    expect(ruleIds).toContain("WCAG-4.1.2-NAME");
    expect(ruleIds).toContain("WCAG-2.4.4-LINK");
    expect(ruleIds).toContain("WCAG-1.1.1-IMG");
    expect(ruleIds).toContain("WCAG-1.3.1-HEADING-ORDER");
    expect(ruleIds).toContain("WCAG-1.3.1-LANDMARK");
  });

  test("detects focusable element trapped inside an ignored AXNode", () => {
    const trapped: RawAXNode[] = [
      {
        nodeId: "10",
        role: { type: "role", value: "main" },
        name: { type: "computedString", value: "Main" },
        childIds: ["11"],
      },
      {
        nodeId: "11",
        ignored: true,
        role: { type: "role", value: "button" },
        name: { type: "computedString", value: "Ghost Button" },
        properties: [{ name: "focusable", value: { type: "boolean", value: true } }],
      },
    ];

    const res = buildSemanticAXTree(trapped);
    expect(res.findings.map((f) => f.ruleId)).toContain("WCAG-4.1.2-FOCUS-HIDDEN");
  });

  test("detects pre-consent third-party trackers and missing CSP headers", () => {
    const netRes = inspectNetworkPrivacy("https://portal.example.eu/login", [
      {
        url: "https://portal.example.eu/login",
        resourceType: "Document",
        responseHeaders: { "content-type": "text/html" },
      },
      {
        url: "https://www.google-analytics.com/g/collect?v=2",
        resourceType: "Fetch",
      },
      {
        url: "https://cdn.example.eu/app.js",
        resourceType: "Script",
      },
    ]);

    expect(netRes.thirdPartyHosts).toEqual(["www.google-analytics.com"]);
    expect(netRes.findings.map((f) => f.ruleId)).toEqual([
      "PRIV-001-MISSING-CSP",
      "PRIV-003-PRECONSENT-TRACKER",
    ]);
  });

  test("exports valid W3C EARL 1.0 JSON-LD and SARIF v2.1.0 reports", () => {
    const report = auditAXSnapshot({
      url: "https://portal.example.eu",
      nodes: SAMPLE_NODES,
      selectors: { 42: "button.menu-trigger" },
    });

    const earl = JSON.parse(formatW3CEarl(report));
    expect(earl["@context"].earl).toBe("http://www.w3.org/ns/earl#");
    expect(earl["@graph"].length).toBeGreaterThan(2);
    const nameAssertion = earl["@graph"].find(
      (n: { test?: { title?: string } }) => n.test?.title === "WCAG-4.1.2-NAME",
    );
    expect(nameAssertion.mode).toBe("earl:automatic");
    expect(nameAssertion.test.isPartOf).toBe("https://www.w3.org/TR/WCAG22/#name-role-value");
    expect(nameAssertion.result.outcome).toBe("earl:failed");
    const linkAssertion = earl["@graph"].find(
      (n: { test?: { title?: string } }) => n.test?.title === "WCAG-2.4.4-LINK",
    );
    expect(linkAssertion.test.isPartOf).toBe("https://www.w3.org/TR/WCAG22/#link-purpose-in-context");
    expect(linkAssertion.result.outcome).toBe("earl:cantTell");
    const landmarkAssertion = earl["@graph"].find(
      (n: { test?: { title?: string } }) => n.test?.title === "WCAG-1.3.1-LANDMARK",
    );
    expect(landmarkAssertion.test.isPartOf).toBe(undefined);

    const sarif = JSON.parse(formatSarif(report));
    expect(sarif.version).toBe("2.1.0");
    expect(sarif.runs[0].tool.driver.rules.length).toBe(5);
    expect(sarif.runs[0].results.length).toBe(5);
    const nameRule = sarif.runs[0].tool.driver.rules.find(
      (r: { id: string }) => r.id === "WCAG-4.1.2-NAME",
    );
    expect(nameRule.shortDescription.text).toBe("Interactive control missing accessible name");
    const btnFinding = sarif.runs[0].results.find(
      (r: { ruleId: string }) => r.ruleId === "WCAG-4.1.2-NAME",
    );
    expect(btnFinding.locations[0].physicalLocation.artifactLocation.uri).toBe("portal.example.eu");
    expect(btnFinding.locations[0].physicalLocation.region).toEqual({ startLine: 1 });
    expect(btnFinding.properties.targetUrl).toBe("https://portal.example.eu");
    expect(btnFinding.properties.selector).toBe("button.menu-trigger");
    expect(formatTextSummary(report, false)).toContain("button.menu-trigger");
    expect(shouldFailForSeverity(report.findings, "critical")).toBe(true);
    expect(shouldFailForSeverity(report.findings, "high")).toBe(true);
    expect(
      shouldFailForSeverity(
        report.findings.filter((f) => f.severity === "MEDIUM"),
        "high",
      ),
    ).toBe(false);
    expect(
      shouldFailForSeverity(
        report.findings.filter((f) => f.severity === "MEDIUM"),
        "medium",
      ),
    ).toBe(true);
    expect(shouldFailForSeverity(report.findings, "none")).toBe(false);
  });

  test("isolates multi-part public suffixes and IPv4 hosts in third-party checks", () => {
    const govRes = inspectNetworkPrivacy("https://service.gov.uk/apply", [
      {
        url: "https://service.gov.uk/apply",
        resourceType: "Document",
        responseHeaders: { "content-security-policy": "default-src 'self'" },
      },
      { url: "https://static.service.gov.uk/app.js", resourceType: "Script" },
      { url: "https://collector.other.gov.uk/pixel.gif", resourceType: "Image" },
    ]);
    expect(govRes.thirdPartyHosts).toEqual(["collector.other.gov.uk"]);

    const ipRes = inspectNetworkPrivacy("http://127.0.0.1:3000/", [
      {
        url: "http://127.0.0.1:3000/",
        resourceType: "Document",
        responseHeaders: { "content-security-policy": "default-src 'self'" },
      },
      { url: "http://10.0.0.1:9000/collect", resourceType: "Ping" },
      { url: "https://notbing.com/pixel.js", resourceType: "Script" },
    ]);
    expect(ipRes.thirdPartyHosts).toEqual(["10.0.0.1", "notbing.com"]);
    expect(ipRes.findings).toHaveLength(0);
  });

  test("writes formatted report via CLI --output and exits 2 on --fail-on breach", () => {
    const dir = mkdtempSync(join(tmpdir(), "ax-cli-"));
    try {
      const snapPath = join(dir, "snapshot.json");
      const outPath = join(dir, "nested/report.sarif");
      writeFileSync(
        snapPath,
        JSON.stringify({ url: "https://portal.example.eu/login", nodes: SAMPLE_NODES }),
      );

      const proc = spawnSync(
        "bun",
        ["run", "src/cli.ts", "scan", snapPath, "--format", "sarif", "--output", outPath, "--fail-on", "high"],
        { cwd: join(dirname(fileURLToPath(import.meta.url)), "..") },
      );

      expect(proc.status).toBe(2);
      const sarif = JSON.parse(readFileSync(outPath, "utf8"));
      expect(sarif.version).toBe("2.1.0");
      expect(sarif.runs[0].tool.driver.rules.length).toBe(5);
      expect(sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri).toBe(
        "portal.example.eu/login",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("renders normative basis table, full tracker list, --all expansion, gate line, and optional TTY ANSI colors", () => {
    const repeatedNodes: RawAXNode[] = [
      {
        nodeId: "1",
        role: { type: "role", value: "RootWebArea" },
        name: { type: "computedString", value: "Shop" },
        childIds: ["2", "3", "4", "5", "6", "7", "8"],
      },
      { nodeId: "2", role: { type: "role", value: "button" }, name: { type: "computedString", value: "" }, backendDOMNodeId: 101 },
      { nodeId: "3", role: { type: "role", value: "button" }, name: { type: "computedString", value: "" }, backendDOMNodeId: 102 },
      { nodeId: "4", role: { type: "role", value: "button" }, name: { type: "computedString", value: "" }, backendDOMNodeId: 103 },
      { nodeId: "5", role: { type: "role", value: "button" }, name: { type: "computedString", value: "" }, backendDOMNodeId: 104 },
      { nodeId: "6", role: { type: "role", value: "button" }, name: { type: "computedString", value: "" }, backendDOMNodeId: 105 },
      { nodeId: "7", role: { type: "role", value: "button" }, name: { type: "computedString", value: "" }, backendDOMNodeId: 106 },
      { nodeId: "8", role: { type: "role", value: "image" }, name: { type: "computedString", value: "" }, backendDOMNodeId: 201 },
    ];

    const report = auditAXSnapshot({
      url: "https://shop.example.de/",
      nodes: repeatedNodes,
      selectors: {
        101: "button.icon",
        102: "button.icon",
        103: "button.icon",
        104: "button.icon",
        105: "button.icon",
        106: "button.icon",
        201: "svg.logo",
      },
      network: [
        {
          url: "https://shop.example.de/",
          resourceType: "Document",
          responseHeaders: { "content-type": "text/html" },
        },
        { url: "https://www.google-analytics.com/g/collect", resourceType: "Fetch" },
        { url: "https://static.klaviyo.com/onsite/js/klaviyo.js", resourceType: "Script" },
        { url: "https://connect.facebook.net/en_US/fbevents.js", resourceType: "Script" },
        { url: "https://www.googletagmanager.com/gtm.js", resourceType: "Script" },
      ],
    });

    const plain = formatTextSummary(report, false, { color: false, failOn: "high" });
    expect(plain).toContain("shop.example.de");
    expect(plain).toContain("<main>: missing");
    expect(plain).toContain("CSP: missing");
    expect(plain).toContain("6 controls without accessible name (6 buttons)");
    expect(plain).toContain("button.icon (x5)");
    expect(plain).toContain("+1 more (--all to list with nodeId)");
    expect(plain).toContain("4 tracker hosts contacted before interaction");
    expect(plain).toContain("www.google-analytics.com");
    expect(plain).toContain("Fetch");
    expect(plain).toContain("static.klaviyo.com");
    expect(plain).toContain("Script");
    expect(plain).toContain("connect.facebook.net");
    expect(plain).toContain("www.googletagmanager.com");
    expect(plain).toContain("WCAG 4.1.2");
    expect(plain).toContain("ePrivacy");
    expect(plain).toContain("Best prac.");
    expect(plain).toContain("Gate (--fail-on high): FAIL (11 matching)");
    expect(plain.includes("\x1b[")).toBe(false);

    const expanded = formatTextSummary(report, false, { color: false, all: true });
    expect(expanded).toContain("nodeId=7  button.icon");
    expect(expanded.includes("+1 more")).toBe(false);

    const colored = formatTextSummary(report, false, { color: true, failOn: "high" });
    expect(colored).toContain("\x1b[31m");
    expect(colored).toContain("\x1b[33m");
    expect(colored).toContain("\x1b[2m");
  });

  test("evaluates CSP weakness on script-src only (ignoring style-src and nonce-guarded unsafe-inline) and shows CSP ok on clean live pages", () => {
    const nonceCsp = inspectNetworkPrivacy("https://secure.example.eu/", [
      {
        url: "https://secure.example.eu/",
        resourceType: "Document",
        responseHeaders: {
          "content-security-policy":
            "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'nonce-xyz123' 'unsafe-inline'",
        },
      },
    ]);
    expect(nonceCsp.findings).toHaveLength(0);

    const weakCsp = inspectNetworkPrivacy("https://legacy.example.eu/", [
      {
        url: "https://legacy.example.eu/",
        resourceType: "Document",
        responseHeaders: {
          "content-security-policy": "default-src 'self'; script-src 'self' 'unsafe-inline'",
        },
      },
    ]);
    expect(weakCsp.findings.map((f) => f.ruleId)).toEqual(["PRIV-002-WEAK-CSP"]);

    const cleanReport = auditAXSnapshot({
      url: "https://secure.example.eu/",
      nodes: [
        {
          nodeId: "1",
          role: { type: "role", value: "main" },
          name: { type: "computedString", value: "Home" },
        },
      ],
      network: [
        {
          url: "https://secure.example.eu/",
          resourceType: "Document",
          responseHeaders: { "content-security-policy": "default-src 'self'" },
        },
      ],
    });
    const out = formatTextSummary(cleanReport, false, { color: false });
    expect(out).toContain("CSP: ok | 3rd-party: 0 hosts");
    expect(out).toContain("No accessibility or privacy issues found.");

    const wafReport = auditAXSnapshot({
      url: "https://blocked.example.eu/",
      httpStatus: 403,
      nodes: [
        {
          nodeId: "1",
          role: { type: "role", value: "RootWebArea" },
          name: { type: "computedString", value: "Just a moment..." },
        },
      ],
      network: [
        {
          url: "https://blocked.example.eu/",
          resourceType: "Document",
          responseHeaders: { "content-security-policy": "default-src 'self'" },
        },
      ],
    });
    expect(formatTextSummary(wafReport, false, { color: false })).toContain(
      "Warning: HTTP 403 returned (possible WAF/bot challenge, 1 nodes rendered)",
    );
  });
});
