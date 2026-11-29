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
    """Initialize SQLite/Cloud SQL schema and seed 24 foundational ASI lineage papers."""
    init_db()
    with session_scope() as session:
        n_art, n_edge = seed_lineage_data(session)
    console.print(
        f"[bold green]Initialized DB[/bold green] at [cyan]{settings.resolved_database_url}[/cyan] "
        f"(+{n_art} seed papers, +{n_edge} lineage edges)."
    )


@app.command("radar")
def cmd_radar(max_arxiv: int = typer.Option(15, "--max-arxiv", help="Max arXiv papers to fetch")) -> None:
    """Run bilingual EN/ZH ASI radar ingestion with anti-noise filtering."""
    init_db()
    with session_scope() as session:
        seed_lineage_data(session)
        stats = run_radar_ingestion(session, max_arxiv=max_arxiv)

    table = Table(title="Bilingual ASI Radar Summary")
    table.add_column("Source")
    table.add_column("Lang")
    table.add_column("Status")
    table.add_column("Fetched", justify="right")
    for sr in stats["source_runs"]:
        table.add_row(sr["source_name"], sr["lang"], sr["status"], str(sr["items_fetched"]))
    console.print(table)
    console.print(
        f"Unique candidates: [bold]{stats['unique_candidates']}[/bold] | "
        f"Kept: [green]{stats['kept']}[/green] | "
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
    """Start the stdio MCP JSON-RPC 2.0 server for downstream Research & Coding Agents."""
    from ai_deep_research.mcp_server import run_stdio_mcp_server

    run_stdio_mcp_server()


@app.command("serve")
def cmd_serve(
    host: str = typer.Option(settings.api_host, help="Bind host"),
    port: int = typer.Option(settings.api_port, help="Bind port"),
    reload: bool = typer.Option(False, help="Enable auto-reload"),
) -> None:
    """Start the FastAPI Observatory backend server."""
    import uvicorn

    uvicorn.run("ai_deep_research.api.app:app", host=host, port=port, reload=reload)


if __name__ == "__main__":
    app()
