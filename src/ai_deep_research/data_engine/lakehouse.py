from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import duckdb
import pyarrow as pa
import pyarrow.parquet as pq
from sqlalchemy import select
from sqlalchemy.orm import Session

from ai_deep_research.briefing import infer_published_at, resolve_subtopic_entry
from ai_deep_research.config import settings
from ai_deep_research.models import LineageEdge, TechArtifact

logger = logging.getLogger(__name__)


def append_bronze_candidates(candidates: list[Any], *, lake_dir: Path | None = None) -> Path | None:
    """
    Persist raw multi-source harvest candidates into immutable Zstandard-compressed Apache Parquet
    in `data/lake/bronze/ym=YYYY-MM/batch-<ts>.parquet` for zero-loss replayability & audit.
    """
    if not candidates:
        return None
    root = lake_dir or settings.lake_dir
    now = datetime.now(timezone.utc)
    ym = now.strftime("%Y-%m")
    part_dir = root / "bronze" / f"ym={ym}"
    part_dir.mkdir(parents=True, exist_ok=True)
    out_file = part_dir / f"harvest-{now.strftime('%Y%m%dT%H%M%SZ')}.parquet"

    rows = []
    for c in candidates:
        pub = getattr(c, "published_at", None)
        rows.append(
            {
                "canonical_key": str(getattr(c, "canonical_key", "")),
                "artifact_type": str(getattr(c, "artifact_type", "paper")),
                "arxiv_id": str(getattr(c, "arxiv_id", "") or ""),
                "github_repo": str(getattr(c, "github_repo", "") or ""),
                "title": str(getattr(c, "title", "")),
                "authors": str(getattr(c, "authors", "")),
                "primary_url": str(getattr(c, "primary_url", "")),
                "summary_text": str(getattr(c, "summary_text", ""))[:4000],
                "hf_upvotes": int(getattr(c, "hf_upvotes", 0) or 0),
                "hn_points": int(getattr(c, "hn_points", 0) or 0),
                "published_at": pub.isoformat() if pub else "",
                "ingested_at": now.isoformat(),
            }
        )

    table = pa.Table.from_pylist(rows)
    pq.write_table(table, out_file, compression="zstd", compression_level=6)
    return out_file


def refresh_silver_parquet(session: Session, *, lake_dir: Path | None = None) -> dict[str, Any]:
    """
    Materialize clean deduplicated corpus & lineage edges into columnar Zstandard Parquet
    (`data/lake/silver/papers.parquet` + `edges.parquet`) for sub-15ms DuckDB OLAP analytics.
    """
    root = lake_dir or settings.lake_dir
    silver_dir = root / "silver"
    silver_dir.mkdir(parents=True, exist_ok=True)

    arts = session.scalars(select(TechArtifact).where(TechArtifact.is_filtered_out.is_(False))).all()
    edges = session.scalars(select(LineageEdge)).all()

    paper_rows = []
    for a in arts:
        dt = a.published_at or infer_published_at(a.arxiv_id) or a.discovered_at or datetime.now(timezone.utc)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        sub = resolve_subtopic_entry(a.title, a.summary_text, a.primary_pillar, a.subtopic or "")
        en_m = json.loads(a.en_mentions_json or "[]")
        zh_m = json.loads(a.zh_mentions_json or "[]")
        paper_rows.append(
            {
                "id": int(a.id),
                "canonical_key": a.canonical_key,
                "artifact_type": a.artifact_type,
                "arxiv_id": a.arxiv_id or "",
                "short_moniker": a.short_moniker or "",
                "title": a.title,
                "title_zh": a.title_zh or "",
                "primary_pillar": a.primary_pillar,
                "subtopic_id": sub["id"],
                "has_code": bool(a.github_repo),
                "is_bookmarked": bool(a.is_bookmarked),
                "is_seed": bool(a.is_seed_lineage),
                "is_bilingual": bool(en_m and zh_m),
                "mention_count": len(en_m) + len(zh_m),
                "total_score": float(a.total_score),
                "published_ts": dt,
                "published_ym": dt.strftime("%Y-%m"),
            }
        )

    papers_pq = silver_dir / "papers.parquet"
    edges_pq = silver_dir / "edges.parquet"

    if paper_rows:
        tmp_papers = silver_dir / ".papers.parquet.tmp"
        pq.write_table(pa.Table.from_pylist(paper_rows), tmp_papers, compression="zstd", compression_level=6)
        tmp_papers.replace(papers_pq)
    if edges:
        edge_rows = [
            {
                "id": int(e.id),
                "from_key": e.from_key,
                "to_key": e.to_key,
                "relation_type": e.relation_type,
            }
            for e in edges
        ]
        tmp_edges = silver_dir / ".edges.parquet.tmp"
        pq.write_table(pa.Table.from_pylist(edge_rows), tmp_edges, compression="zstd", compression_level=6)
        tmp_edges.replace(edges_pq)

    return {
        "silver_papers_rows": len(paper_rows),
        "silver_papers_bytes": papers_pq.stat().st_size if papers_pq.exists() else 0,
        "silver_edges_rows": len(edges),
    }


def query_lakehouse_telemetry(session: Session | None = None, *, lake_dir: Path | None = None) -> dict[str, Any]:
    """Run embedded DuckDB OLAP summary over Silver & Bronze Parquet partitions."""
    root = lake_dir or settings.lake_dir
    silver_pq = root / "silver" / "papers.parquet"
    if not silver_pq.exists() and session is not None:
        refresh_silver_parquet(session, lake_dir=root)

    bronze_files = list((root / "bronze").rglob("*.parquet")) if (root / "bronze").exists() else []
    bronze_bytes = sum(f.stat().st_size for f in bronze_files)
    silver_bytes = silver_pq.stat().st_size if silver_pq.exists() else 0

    if not silver_pq.exists():
        return {
            "engine": "DuckDB + Zstd Parquet",
            "silver_ready": False,
            "silver_rows": 0,
            "silver_size_kb": 0.0,
            "bronze_batches": len(bronze_files),
            "bronze_size_kb": round(bronze_bytes / 1024, 1),
            "pillar_olap": {},
        }

    con = duckdb.connect(":memory:")
    try:
        total_rows = int(
            con.execute("SELECT COUNT(*) FROM read_parquet(?)", [str(silver_pq)]).fetchone()[0]  # type: ignore[index]
        )
        pillar_rows = con.execute(
            "SELECT primary_pillar, COUNT(*) AS cnt, ROUND(AVG(total_score), 1) AS avg_sc "
            "FROM read_parquet(?) GROUP BY primary_pillar ORDER BY cnt DESC",
            [str(silver_pq)],
        ).fetchall()
        bronze_rows = 0
        if bronze_files:
            glob_pat = str(root / "bronze" / "**" / "*.parquet")
            bronze_rows = int(
                con.execute("SELECT COUNT(*) FROM read_parquet(?)", [glob_pat]).fetchone()[0]  # type: ignore[index]
            )
    finally:
        con.close()

    return {
        "engine": "DuckDB + Zstd Parquet",
        "silver_ready": True,
        "silver_rows": total_rows,
        "silver_size_kb": round(silver_bytes / 1024, 1),
        "bronze_batches": len(bronze_files),
        "bronze_rows": bronze_rows,
        "bronze_size_kb": round(bronze_bytes / 1024, 1),
        "pillar_olap": {r[0]: {"count": int(r[1]), "avg_score": float(r[2])} for r in pillar_rows},
    }


def compact_eprint_cache_strip_figures(eprints_dir: Path | None = None) -> dict[str, Any]:
    """
    Strip heavy `.png/.jpg/.jpeg/.pdf/.eps` figure binaries from unpacked `.tex` directories
    so 50,000+ cached `.tex` papers fit in a few GB on Mac mini SSD.
    """
    root = eprints_dir or settings.eprints_dir
    if not root.exists():
        return {"files_removed": 0, "bytes_reclaimed": 0}

    heavy_exts = {".png", ".jpg", ".jpeg", ".pdf", ".eps", ".mp4", ".gif"}
    removed = 0
    reclaimed = 0
    for f in root.rglob("*"):
        if f.is_file() and f.suffix.lower() in heavy_exts:
            try:
                sz = f.stat().st_size
                f.unlink()
                removed += 1
                reclaimed += sz
            except OSError:
                pass
    return {"files_removed": removed, "bytes_reclaimed": reclaimed}
