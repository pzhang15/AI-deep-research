# Principia · AI Research Workbench (Web + Native Desktop + Mac mini OTA)

An AI-first research workbench featuring Weekly Direction Observatory, Faceted Literature Workbench, Interactive Temporal Lineage DAG, AI Tooling & Methodology Ontology, 27-Source Concurrent Ingestion with 4-Stage `O(N)` Entity Resolution, and Source-Level AI Deep-Reading Monographs.

## Architecture Modes (Monorepo Parallel Topology)

- **`src/` (Always-On Research Daemon)**: FastAPI + SQLite WAL / PostgreSQL backend with scheduled multi-source harvesting, Stage 4 semantic/cross-lingual entity resolution, Tailscale Bearer token auth (`PRINCIPIA_API_TOKEN`), and transactional Git Over-The-Air self-updates (`/api/system/ota/*`).
- **`web/` (Parallel Web Workbench)**: Next.js 15 standalone web application (`npm --prefix web run dev`).
- **`desktop/` (Parallel Native macOS Desktop App)**: Lightweight ~10MB Tauri v2 (`WKWebView` + Rust) macOS client with native Overlay traffic-light titlebar, Tailscale `principia://connect` pairing, and signed GitHub Releases OTA auto-updater.
- **`deploy/mac-mini/` (24/7 Mac mini `launchd` Suite)**: Native macOS `LaunchAgents` for zero-Docker always-on daemon supervision and 15-minute autonomous Git OTA updates with automatic SQLite WAL hot backups & rollback protection.

---

## 1. Deploy 24/7 Always-On Backend on Mac mini (with Auto-OTA)

On your Mac mini (with Tailscale connected):

```bash
git clone https://github.com/pzhang15/AI-deep-research.git ~/Principia
cd ~/Principia
bash deploy/mac-mini/install_mac_mini.sh
```

This installs `ai.principia.backend` (`KeepAlive=true`) and `ai.principia.ota-watcher`, generates `~/.principia/mac-mini.env`, and prints your 1-click Desktop pairing URI:
`principia://connect?endpoint=http://mac-mini.tailxxx.ts.net:8000&token=...`

Manage the daemon anytime with:
```bash
bash deploy/mac-mini/principia_ctl.sh {status|logs|ota-now|restart|pairing-code|uninstall}
```

---

## 2. Build or Run Parallel macOS Desktop App (`desktop/`)

```bash
npm --prefix web install
npm --prefix desktop install

# Development mode
npm --prefix desktop run dev

# Build signed native macOS Principia.app & .dmg installer
npm --prefix desktop run build
```

Paste the `principia://connect?...` URI into **Settings** (or click the bottom-left Node Status pill) to connect over Tailscale and trigger Backend or Desktop Client OTA updates from the UI.

---

## 3. Zero-Config Local Web Development

```bash
uv sync
uv run uvicorn ai_deep_research.api.app:app --host 0.0.0.0 --port 8000
npm --prefix web run dev
```

---

## 4. Parallel Agent Surface (`agy` / Gemini CLI) & Golden Eval Suite (`v9.0`)

Principia ships a dedicated Agent-First Product Surface alongside the human GUI:
- **MCP 2025 Server**: Streamable HTTP (`POST /api/mcp`) + local `stdio` (`uv run research mcp`)
- **Bundled Skills**: `.agents/skills/principia-qa-inspector/SKILL.md` & `.agents/skills/principia-research-copilot/SKILL.md`
- **Pure Markdown Mirrors**: `/llms.txt`, `/api/agent/briefing.md`, `/api/agent/ontology.md`, `/api/agent/papers/{key}.md`
- **Frontend Semantic QA Probe**: `window.__PRINCIPIA_QA__.dumpState()` & `window.__PRINCIPIA_QA__.auditDOM()`

```bash
# Print ready-to-paste MCP configs for Antigravity (agy) & Gemini CLI
uv run research agent-config --url http://127.0.0.1:8000

# Run deterministic 10-invariant Product, Data & WCAG Contrast QA Audit
uv run research qa

# Run the 60-case 5-track Golden Evaluation Suite
uv run research eval
```
