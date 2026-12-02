# GEMINI.md — Principia AI Research Workbench (Parallel Agent Surface)

This repository hosts **Principia**, a local-first AI Research Intelligence Workbench (Mac mini always-on FastAPI + SQLite FTS5 + Float16 SIMD Vectors + DuckDB/Parquet Lakehouse daemon, paired with Next.js 15 Web & Tauri v2 macOS Desktop clients).

## Connecting Antigravity (`agy`) or Gemini CLI

- **Local `stdio` MCP Server**: `uv run research mcp`
- **Remote Mac mini Streamable HTTP MCP**: `POST http://<mac-mini-tailscale-host>:8000/api/mcp` (pass `Authorization: Bearer $PRINCIPIA_API_TOKEN` if auth is enabled)
- **Print Ready-to-Paste Client Configs**: `uv run research agent-config --url http://127.0.0.1:8000`
- **Pure Markdown Mirrors**: `/llms.txt`, `/api/agent/briefing.md`, `/api/agent/ontology.md`, `/api/agent/papers/{canonical_key}.md`, `/api/agent/qa-report.md`

## Core Agent Workflows

1. **Automated Product, Data & UI QA** (`.agents/skills/principia-qa-inspector/SKILL.md`):
   - Run `uv run research qa` (or MCP tool `run_full_qa_audit`) to verify all 10 invariants (`INV-01` raw LaTeX leak guard, `INV-02` FTS5 parity, `INV-03` Silver Parquet parity, `INV-04` float16 vector coverage, `INV-05` ER canonical integrity, `INV-06`–`INV-08` graph/notes/worker liveness, `INV-09` Light/Dark WCAG contrast, `INV-10` UI landmarks).
   - Run `uv run research eval` (or MCP tool `run_eval_benchmark`) to run the 60-case 5-track Golden Eval Dataset (`benchmarks/principia_eval_v1.json`).
   - In browser/WebView sessions, call `window.__PRINCIPIA_QA__.dumpState()` and `window.__PRINCIPIA_QA__.auditDOM()`.
2. **Grounded Research Q&A & Note Synthesis** (`.agents/skills/principia-research-copilot/SKILL.md`):
   - Combine `query_corpus_hybrid` + `trace_concept_ontology_and_lineage` + `get_paper_agent_dossier`, cite canonical `arxiv:...` keys, explain classical root vs. true mathematical delta, and persist conclusions via `commit_agent_synthesis_note`.
