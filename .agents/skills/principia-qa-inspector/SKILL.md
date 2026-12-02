---
name: principia-qa-inspector
description: Automated Product, Data, Entity-Resolution, and Dark/Light UI QA Inspector for Principia AI Research Workbench. Use when asked to run QA, audit dark-mode contrast, verify Ontology/Lineage filter subgraph re-rendering, check AI deep-reading distillation purity, or run the 60-case Principia eval suite.
---

# Principia QA Inspector Skill (`principia-qa-inspector`)

Use this skill whenever the user asks Antigravity (`agy`) or Gemini to inspect, test, or QA Principia's backend data quality, entity resolution, or Web/Tauri desktop UI.

## 1. Backend & Data Invariant QA (Zero-Browser Fast Path)

Run the deterministic 10-invariant audit and 60-case multi-track evaluation suite first:

- **Via Principia MCP Server** (preferred when connected):
  1. Call `run_full_qa_audit(check_lakehouse=true)`
  2. Call `run_eval_benchmark()`
  3. Call `inspect_er_decisions(sample_size=15)`
- **Via CLI** (when running in terminal):
  ```bash
  uv run research qa
  uv run research eval
  ```

### Hard Non-Negotiable Red Lines (`INV-01` – `INV-10`)
1. **`INV-01` Distillation Purity**: Deep-reading views (`/papers/{key}`) and Agent dossiers MUST NEVER expose raw unprocessed LaTeX dumps (`\documentclass`, `\begin{document}`). Only `AI_REVIEW_MODES` (`curated_monograph`, `ai_synthesized`, `llm`) may surface as completed deep reads, and every kept paper must have distilled EN & ZH headlines.
2. **`INV-02` – `INV-04` Storage Tier Parity**: SQLite `papers_fts` row count must equal `tech_artifacts`, DuckDB Silver Parquet (`data/lake/silver/papers.parquet`) must match active non-filtered papers, and `float16` vectors (`artifact_vectors`) must maintain `>= 95%` coverage.
3. **`INV-05` Entity Resolution Canon**: Zero duplicate `arxiv_id` split-brain rows; zero `url:openreview` rows carrying a known `arxiv_id` without promotion to `arxiv:{id}`; strict version/Roman-series separation (`Mamba` vs `Mamba-2`, `Part IV` vs `Part V`).
4. **`INV-09` Theme Contrast**: Both Light and Dark themes in `web/src/app/globals.css` must pass WCAG AAA (`>= 7.0:1`) for `--ink-primary`, WCAG AA (`>= 4.5:1`) for `--ink-body` and `--ink-secondary`, and `>= 3.5:1` for `--ink-muted` and semantic accents.

## 2. Live Web / Tauri Desktop UI Inspection (`window.__PRINCIPIA_QA__`)

Instead of guessing from screenshots alone, query the built-in semantic DOM probe in the browser console / WebDriver session:

```js
// 1. Inspect current route, theme, docked sidepanels, graph counts, and JS/Promise errors
await window.__PRINCIPIA_QA__.dumpState();

// 2. Audit live computed contrast ratios, full-height 100vh sidepanel geometry, and raw LaTeX leaks
window.__PRINCIPIA_QA__.auditDOM();

// 3. Deterministically test Dark Mode & re-audit contrast
window.__PRINCIPIA_QA__.setTheme("dark");
window.__PRINCIPIA_QA__.auditDOM();
```

### Subgraph Filter Re-Render Verification (`/ontology` & `/lineage`)
- Read `data-rendered-nodes` and `data-rendered-edges` on `[data-agent-id="ontology-atlas-canvas"]` or `[data-agent-id="metro-lineage-canvas"]` BEFORE toggling a left filter item in `[data-agent-id="left-filter-sidebar"]`.
- Toggle a filter checkbox and assert that `data-rendered-nodes` **strictly decreases** (proving true subgraph pruning & layout re-render rather than mere opacity dimming).
- Assert `[data-agent-id="right-sidepanel"]` spans full viewport height (`100vh`) with smooth `cubic-bezier(0.22, 1, 0.36, 1)` transitions.
