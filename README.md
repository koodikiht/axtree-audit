<!-- SPDX-FileCopyrightText: 2026 Mark (malfunctionAI) / KoodiKiht -->
<!-- SPDX-License-Identifier: MIT -->

# axtree-audit

[![CI](https://github.com/koodikiht/axtree-audit/actions/workflows/ci.yml/badge.svg)](https://github.com/koodikiht/axtree-audit/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/axtree-audit)](https://www.npmjs.com/package/axtree-audit) [![SLSA Build Level 3](https://img.shields.io/badge/SLSA-Build%20Level%203-brightgreen)](https://github.com/koodikiht/axtree-audit/attestations) [![REUSE status](https://api.reuse.software/badge/github.com/koodikiht/axtree-audit)](https://api.reuse.software/info/github.com/koodikiht/axtree-audit) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Out-of-band Chrome DevTools Protocol (`CDP`) accessibility tree (`AXTree`) and pre-consent network verifier. Emits `W3C EARL 1.0 JSON-LD` and `SARIF v2.1.0`.

## Why CDP instead of DOM injection

Usually web accessibility runners (`axe-core`, `pa11y`) inject a JavaScript bundle into the inspected page and walk the DOM, it breaks under a strict `Content-Security-Policy` and misses what screen readers (`NVDA`, `Orca`, `VoiceOver`) actually see, since assistive tools consume the browser's computed Accessibility Tree (`AXTree`) rather than raw HTML tags.

A widget can look valid in JSX while still computing `name: ""` in the `AXTree` (for example, `role="combobox"` elements where ARIA 1.2 forbids `nameFrom: contents`, or `<svg><use>` icons rendered without `aria-hidden="true"`). `axtree-audit` pulls `Accessibility.getFullAXTree` and `Network` events over CDP without touching the page DOM.

## Install and run

Requires `node >= 22` or `bun >= 1.1` (or install a standalone binary via Homebrew). No external runtime dependencies.

```bash
# Run directly via npx or Homebrew
npx axtree-audit live --cdp http://127.0.0.1:9222 --url https://example.org
brew install koodikiht/tap/axtree-audit

# List every affected node with its nodeId, or include the full semantic AXTree
axtree-audit live --cdp http://127.0.0.1:9222 --url https://example.org --all
axtree-audit live --cdp http://127.0.0.1:9222 --url https://example.org --tree

# Export W3C EARL 1.0 JSON-LD for WCAG conformance reporting
axtree-audit live --cdp http://127.0.0.1:9222 --url https://example.org --format earl > report.earl.json

# Scan an offline AXTree snapshot and fail CI on high/critical findings
axtree-audit scan snapshot.json --format sarif --output axtree-audit.sarif --fail-on high

# Run from source
bun test
```

## GitHub Action

Run `axtree-audit` in CI against a live preview URL or an offline snapshot (when `cdp-url` is left empty, the action launches headless Chrome on the runner and shuts it down after the scan):

```yaml
- name: Audit accessibility and pre-consent privacy
  uses: koodikiht/axtree-audit@v0.2.1
  with:
    url: https://staging.example.org
    format: sarif
    output: axtree-audit.sarif
    fail-on: high
    upload-sarif: "true"
```

Add `security-events: write` to the job permissions when `upload-sarif` is enabled.

## Rules (`v0.2.1`)

`src/axtree.ts` reduces raw CDP `AXNode` graphs by collapsing ignored wrappers (`generic`, `none`, `presentation`, `InlineTextBox`) while preserving landmarks alongside headings and interactive controls:

- `WCAG-4.1.2-NAME`: interactive control (`button`, `link`, `textbox`, `combobox`, `checkbox`) computes an empty accessible name in the browser `AXTree`.
- `WCAG-4.1.2-FOCUS-HIDDEN`: focusable node is marked `ignored: true` or trapped inside an ignored ancestor.
- `WCAG-1.1.1-IMG`: non-decorative `image` node has no label.
- `WCAG-2.4.4-LINK`: link name resolves to a generic placeholder (`click here` or `read more`).
- `WCAG-1.3.1-HEADING-ORDER` and `WCAG-1.3.1-LANDMARK`: skipped heading levels (for example `h1` straight to `h4`) or documents missing a primary `main` landmark region.
- `PRIV-001..003` (`src/privacy.ts`): flags missing or permissive `Content-Security-Policy` headers (`unsafe-inline`, `unsafe-eval`) and third-party telemetry or tracker hosts contacted before user consent.

## Upstream issues found with `axtree-audit`

| Target | Finding | Issue / PR |
| :--- | :--- | :--- |
| Gitea / Forgejo | `WCAG-4.1.2-NAME`: the Fomantic `.ui.dropdown` widget in `web_src/js/modules/fomantic/dropdown.ts` sets `role="combobox"` without `aria-label` or `aria-labelledby`, computing `name: ""` in the `AXTree`. | [`#40107`](https://github.com/go-gitea/gitea/issues/40107) / [`PR #40163`](https://github.com/go-gitea/gitea/pull/40163) (merged) |
| Lemmy UI | `WCAG-4.1.2-NAME` / `WCAG-1.1.1-IMG`: `<svg><use>` icons in `src/shared/components/common/icon.tsx` lacked `aria-hidden="true"` (exposing unlabeled `role="image"` nodes across post listings) while duplicating `#plus-square-alt` IDs and leaving icon-only buttons with `name: ""`. | [`#4368`](https://github.com/LemmyNet/lemmy-ui/issues/4368) / [`PR #4373`](https://github.com/LemmyNet/lemmy-ui/pull/4373) (merged) |

## License

MIT © 2026 Mark ([@malfunctionAI](https://github.com/malfunctionAI)) / [KoodiKiht](https://koodikiht.dev). Compliant with [FSFE REUSE 3.2](https://reuse.software/).
