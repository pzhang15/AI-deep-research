from __future__ import annotations

import subprocess
import typer
from rich.console import Console
from rich.table import Table

from ai_deep_research.config import settings
from ai_deep_research.db import init_db, session_scope
from ai_deep_research.ingestors.radar import run_radar_ingestion
from ai_deep_research.reviewer import run_deep_dive
from ai_deep_research.seed import seed_lineage_data

app = typer.Typer(help="AI-Deep-Research Observatory CLI (Pure-GCP / Local Zero-Config)")
console = Console()


@app.command("init")
def cmd_init() -> None:
    """Initialize SQLite schema, dynamic Ontology & Lineage graphs, SIMD vectors, and Silver Parquet."""
    from ai_deep_research.data_engine.lakehouse import refresh_silver_parquet
    from ai_deep_research.data_engine.vector_store import sync_corpus_vectors
    from ai_deep_research.entity_resolution import repair_corrupted_arxiv_and_dates
    from ai_deep_research.graph_evolution import ensure_dynamic_ontology_seeded
    from ai_deep_research.pipeline_config import ensure_production_pipeline_defaults

    init_db()
    with session_scope() as session:
        n_art, n_edge = seed_lineage_data(session)
        repair_corrupted_arxiv_and_dates(session)
        ont_seed = ensure_dynamic_ontology_seeded(session)
        ensure_production_pipeline_defaults(session)
        vec_stats = sync_corpus_vectors(session, allow_cloud_embed=False)
        session.flush()
        refresh_silver_parquet(session)
    console.print(
        f"[bold green]Initialized DB[/bold green] at [cyan]{settings.resolved_database_url}[/cyan] "
        f"(+{n_art} seed papers, +{n_edge} lineage edges, +{ont_seed.get('nodes_added', 0)} ontology nodes, "
        f"{vec_stats.get('total_indexed', 0)} vectors synced, Silver Parquet refreshed, Production profile active)."
    )


@app.command("evolve")
def cmd_evolve() -> None:
    """Run AI-reviewed weekly Lineage & Ontology graph evolution, concept re-clustering, and summary refresh."""
    from ai_deep_research.graph_evolution import run_weekly_graph_evolution

    init_db()
    with session_scope() as session:
        seed_lineage_data(session)
        report = run_weekly_graph_evolution(session, trigger_source="cli")
    console.print(
        f"[bold green]Graph evolution complete ({report['synthesis_mode']} · {report['week_key']}):[/bold green]\n"
        f"  AI reviews synthesized : {report['reviewed_papers_count']}\n"
        f"  Ontology links updated : +{report['linked_papers_updated']} (new concepts: +{report['added_ontology_nodes']}, new concept edges: +{report['added_ontology_edges']})\n"
        f"  Lineage edges added    : +{report['added_lineage_edges']}\n"
        f"  Summary                : {report['summary_zh']}"
    )


@app.command("radar")
def cmd_radar(
    max_arxiv: int | None = typer.Option(None, "--max-arxiv", help="Optional override for arXiv max papers per stream (defaults to PipelineConfig production=150)"),
    preset: str | None = typer.Option(None, "--preset", help="Optional scale preset override: production | standard | light"),
) -> None:
    """Run multi-channel bilingual EN/ZH ASI radar ingestion (defaults to Production scale + cursor backfill)."""
    from ai_deep_research.pipeline_config import (
        apply_preset_to_config,
        ensure_production_pipeline_defaults,
        load_pipeline_config,
    )

    init_db()
    with session_scope() as session:
        seed_lineage_data(session)
        ensure_production_pipeline_defaults(session)
        cfg = load_pipeline_config(session)
        if preset:
            cfg = apply_preset_to_config(cfg, preset)
        stats = run_radar_ingestion(session, max_arxiv=max_arxiv, pipeline_cfg=cfg)

    table = Table(title=f"Bilingual ASI Radar Summary ({cfg.scale_profile})")
    table.add_column("Source")
    table.add_column("Lang")
    table.add_column("Status")
    table.add_column("Fetched", justify="right")
    for sr in stats["source_runs"]:
        table.add_row(sr["source_name"], sr["lang"], sr["status"], str(sr["items_fetched"]))
    console.print(table)
    console.print(
        f"Unique candidates: [bold]{stats['unique_candidates']}[/bold] | "
        f"Kept: [green]{stats['kept']}[/green] (+{stats['new_inserted']} new) | "
        f"Active corpus: [bold cyan]{stats['total_active_corpus']}[/bold cyan] | "
        f"Filtered noise: [yellow]{stats['filtered_out']}[/yellow]"
    )


@app.command("deep-dive")
def cmd_deep_dive(target: str = typer.Argument(..., help="arXiv ID, URL, or canonical_key (e.g. 2501.00663)")) -> None:
    """Run 4-step source-level LaTeX & code deep-dive review."""
    init_db()

    def _cb(step: str, msg: str) -> None:
        console.print(f"[bold cyan][{step}][/bold cyan] {msg}")

    with session_scope() as session:
        seed_lineage_data(session)
        artifact, review = run_deep_dive(session, target, progress_cb=_cb)

    console.print(
        f"[bold green]Deep-dive complete:[/bold green] {artifact.title}\n"
        f"  canonical_key   : {artifact.canonical_key}\n"
        f"  extraction_mode : {review.extraction_mode}\n"
        f"  review_mode     : {review.review_mode}\n"
        f"  vault_path      : {review.vault_path}"
    )


@app.command("sync-vault")
def cmd_sync_vault() -> None:
    """Sync local vault/ with GCS gs://<GCS_BUCKET_NAME>/vault/ via gcloud storage rsync."""
    if not settings.gcs_bucket_name:
        console.print("[yellow]GCS_BUCKET_NAME is not set. Local vault is at:[/yellow]", settings.vault_dir)
        raise typer.Exit(code=0)
    dest = f"gs://{settings.gcs_bucket_name}/vault/"
    cmd = ["gcloud", "storage", "rsync", "--recursive", str(settings.vault_dir), dest]
    console.print(f"Running: {' '.join(cmd)}")
    subprocess.run(cmd, check=True)


@app.command("enrich")
def cmd_enrich(limit: int = typer.Option(15, "--limit", help="Max papers to enrich across Scholar/OpenAlex/OpenReview/GitHub-HF")) -> None:
    """Run bilingual ENxZH alignment and multi-dimensional academic/repro enrichment."""
    from ai_deep_research.enrichers.pipeline import run_multi_dimensional_enrichment

    init_db()
    with session_scope() as session:
        seed_lineage_data(session)
        stats = run_multi_dimensional_enrichment(session, limit=limit)
    console.print(
        f"[bold green]Multi-dimensional enrichment complete:[/bold green]\n"
        f"  Bilingual ENxZH aligned : +{stats['bilingual']['links_added']} links across {stats['bilingual']['papers_resonated']} papers\n"
        f"  Papers enriched         : {stats['papers_enriched']}\n"
        f"  Verified citation edges : +{stats['new_citation_edges']}"
    )


@app.command("mcp")
def cmd_mcp() -> None:
    """Start the stdio MCP JSON-RPC 2.0 server for Antigravity (agy) & Gemini CLI."""
    from ai_deep_research.mcp_server import run_stdio_mcp_server

    run_stdio_mcp_server()


@app.command("qa")
def cmd_qa() -> None:
    """Run Principia's deterministic 10-invariant Product, Data & WCAG UX QA Audit."""
    from ai_deep_research.data_engine.lakehouse import query_lakehouse_telemetry, refresh_silver_parquet
    from ai_deep_research.data_engine.vector_store import sync_corpus_vectors
    from ai_deep_research.entity_resolution import repair_corrupted_arxiv_and_dates
    from ai_deep_research.graph_evolution import ensure_dynamic_ontology_seeded
    from ai_deep_research.qa_audit import run_full_qa_audit

    init_db()
    with session_scope() as session:
        seed_lineage_data(session)
        repair_stats = repair_corrupted_arxiv_and_dates(session)
        ensure_dynamic_ontology_seeded(session)
        sync_corpus_vectors(session, allow_cloud_embed=False)
        session.flush()
        if (
            not query_lakehouse_telemetry().get("silver_ready")
            or repair_stats.get("repaired_arxiv_ids", 0) > 0
            or repair_stats.get("repaired_dates", 0) > 0
        ):
            refresh_silver_parquet(session)
        audit = run_full_qa_audit(session)

    table = Table(title=f"Principia 10-Invariant QA Audit ({audit['overall_status']})")
    table.add_column("ID", style="cyan")
    table.add_column("Invariant")
    table.add_column("Status")
    for inv in audit["invariants"]:
        badge = "[bold green]PASS[/bold green]" if inv["passed"] else "[bold red]FAIL[/bold red]"
        table.add_row(inv["id"], inv["title"], badge)
    console.print(table)
    if audit["overall_status"] != "PASS":
        raise typer.Exit(code=1)


@app.command("eval")
def cmd_eval() -> None:
    """Run the 60-case Principia Multi-Track Golden Eval Suite."""
    from ai_deep_research.eval_suite import render_eval_markdown, run_eval_benchmark

    init_db()
    with session_scope() as session:
        seed_lineage_data(session)
    report = run_eval_benchmark()
    console.print(render_eval_markdown(report))


@app.command("agent-config")
def cmd_agent_config(
    base_url: str = typer.Option("http://127.0.0.1:8000", "--url", help="Mac mini / local backend base URL"),
) -> None:
    """Print ready-to-paste MCP configuration snippets for Antigravity (agy) and Gemini CLI."""
    import json
    from ai_deep_research.api.routes_agent import build_client_mcp_configs

    cfg = build_client_mcp_configs(base_url=base_url)
    console.print("[bold cyan]1. Antigravity (agy) Local stdio `mcp_config.json`:[/bold cyan]")
    console.print_json(json.dumps(cfg["antigravity_stdio_mcp_config"]))
    console.print("\n[bold cyan]2. Antigravity (agy) Remote Mac mini Tailscale `mcp_config.json`:[/bold cyan]")
    console.print_json(json.dumps(cfg["antigravity_remote_http_mcp_config"]))
    console.print("\n[bold cyan]3. Gemini CLI `.gemini/settings.json`:[/bold cyan]")
    console.print_json(json.dumps(cfg["gemini_cli_settings_json"]))


@app.command("serve")
def cmd_serve(
    host: str = typer.Option(settings.api_host, help="Bind host"),
    port: str = typer.Option(str(settings.api_port), help="Bind port"),
    reload: bool = typer.Option(False, help="Enable auto-reload"),
) -> None:
    """Start the FastAPI Observatory backend server."""
    import uvicorn

    uvicorn.run("ai_deep_research.api.app:app", host=host, port=int(port), reload=reload)


if __name__ == "__main__":
    app()
