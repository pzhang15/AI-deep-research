from __future__ import annotations

from contextlib import contextmanager
from typing import Iterator

from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session, sessionmaker

from ai_deep_research.config import settings
from ai_deep_research.models import Base

_engine: Engine | None = None
_session_factory: sessionmaker[Session] | None = None


def _configure_sqlite_engine(eng: Engine) -> Engine:
    from sqlalchemy import event

    if eng.dialect.name == "sqlite":
        @event.listens_for(eng, "connect")
        def _set_sqlite_pragma(dbapi_conn, _conn_record) -> None:
            cursor = dbapi_conn.cursor()
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.execute("PRAGMA synchronous=NORMAL")
            cursor.execute("PRAGMA busy_timeout=15000")
            cursor.close()
    return eng


def get_engine(database_url: str | None = None) -> Engine:
    global _engine
    if database_url:
        connect_args = {"check_same_thread": False, "timeout": 15} if database_url.startswith("sqlite") else {}
        return _configure_sqlite_engine(create_engine(database_url, future=True, connect_args=connect_args))
    if _engine is None:
        url = settings.resolved_database_url
        connect_args = {"check_same_thread": False, "timeout": 15} if url.startswith("sqlite") else {}
        _engine = _configure_sqlite_engine(create_engine(url, future=True, connect_args=connect_args))
    return _engine


def reset_engine() -> None:
    global _engine, _session_factory
    if _engine is not None:
        _engine.dispose()
    _engine = None
    _session_factory = None


def get_session_factory(database_url: str | None = None) -> sessionmaker[Session]:
    global _session_factory
    if database_url:
        return sessionmaker(bind=get_engine(database_url), autoflush=False, autocommit=False, expire_on_commit=False)
    if _session_factory is None:
        _session_factory = sessionmaker(
            bind=get_engine(), autoflush=False, autocommit=False, expire_on_commit=False
        )
    return _session_factory


def init_db(database_url: str | None = None) -> Engine:
    engine = get_engine(database_url)
    # Check if legacy v3 research_briefings table lacks the `lang` column (safe drop & recreate since deterministically seeded)
    with engine.begin() as conn:
        if engine.dialect.name == "sqlite":
            tables = {
                row[0]
                for row in conn.exec_driver_sql(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                ).fetchall()
            }
            if "research_briefings" in tables:
                rb_cols = {
                    row[1]
                    for row in conn.exec_driver_sql("PRAGMA table_info(research_briefings)").fetchall()
                }
                if "lang" not in rb_cols:
                    conn.exec_driver_sql("DROP TABLE research_briefings")

    Base.metadata.create_all(bind=engine)

    # Idempotent column migrations for existing local SQLite databases
    with engine.begin() as conn:
        if engine.dialect.name == "sqlite":
            art_cols = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(tech_artifacts)").fetchall()}
            for col_name, ddl in [
                ("enrichment_json", "TEXT NOT NULL DEFAULT '{}'"),
                ("title_zh", "VARCHAR(512) NOT NULL DEFAULT ''"),
                ("headline_en", "VARCHAR(512) NOT NULL DEFAULT ''"),
                ("custom_tags_json", "TEXT NOT NULL DEFAULT '[]'"),
                ("short_moniker", "VARCHAR(128) NOT NULL DEFAULT ''"),
                ("is_bookmarked", "BOOLEAN NOT NULL DEFAULT 0"),
                ("subtopic", "VARCHAR(128) NOT NULL DEFAULT ''"),
                ("lineage_role", "VARCHAR(32) NOT NULL DEFAULT 'extends'"),
                ("tldr_en", "TEXT NOT NULL DEFAULT ''"),
                ("highlights_json", "TEXT NOT NULL DEFAULT '{}'"),
            ]:
                if col_name not in art_cols:
                    conn.exec_driver_sql(f"ALTER TABLE tech_artifacts ADD COLUMN {col_name} {ddl}")

            rev_cols = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(deep_reviews)").fetchall()}
            for col_name, ddl in [
                ("deconstruction_en_md", "TEXT NOT NULL DEFAULT ''"),
                ("critique_en_md", "TEXT NOT NULL DEFAULT ''"),
                ("synthesis_en_md", "TEXT NOT NULL DEFAULT ''"),
            ]:
                if col_name not in rev_cols:
                    conn.exec_driver_sql(f"ALTER TABLE deep_reviews ADD COLUMN {col_name} {ddl}")

            edge_cols = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(lineage_edges)").fetchall()}
            for col_name, ddl in [
                ("mechanism_delta_short", "VARCHAR(160) NOT NULL DEFAULT ''"),
                ("mechanism_delta_short_en", "VARCHAR(160) NOT NULL DEFAULT ''"),
                ("delta_summary_en", "TEXT NOT NULL DEFAULT ''"),
            ]:
                if col_name not in edge_cols:
                    conn.exec_driver_sql(f"ALTER TABLE lineage_edges ADD COLUMN {col_name} {ddl}")

            hyp_cols = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(research_hypotheses)").fetchall()}
            for col_name, ddl in [
                ("title_en", "VARCHAR(512) NOT NULL DEFAULT ''"),
                ("core_claim_en", "TEXT NOT NULL DEFAULT ''"),
                ("toy_experiment_design_en", "TEXT NOT NULL DEFAULT ''"),
                ("falsification_criterion_en", "TEXT NOT NULL DEFAULT ''"),
            ]:
                if col_name not in hyp_cols:
                    conn.exec_driver_sql(f"ALTER TABLE research_hypotheses ADD COLUMN {col_name} {ddl}")

            # Purge legacy non-AI regex/abstract dumps (`structural_dossier`) so only AI-distilled monographs remain
            conn.exec_driver_sql(
                "DELETE FROM deep_reviews WHERE review_mode = 'structural_dossier'"
            )
            # Production query indexes for fast multi-thousand paper filtering & sorting
            conn.exec_driver_sql(
                "CREATE INDEX IF NOT EXISTS ix_tech_artifacts_kept_pub ON tech_artifacts (is_filtered_out, published_at DESC)"
            )
            conn.exec_driver_sql(
                "CREATE INDEX IF NOT EXISTS ix_tech_artifacts_pillar ON tech_artifacts (primary_pillar)"
            )
            conn.exec_driver_sql(
                "CREATE INDEX IF NOT EXISTS ix_tech_artifacts_kept_disc ON tech_artifacts (is_filtered_out, discovered_at DESC)"
            )
            conn.exec_driver_sql(
                "CREATE INDEX IF NOT EXISTS ix_source_runs_sid_ran ON source_runs (source_id, ran_at DESC)"
            )
            conn.exec_driver_sql(
                "CREATE INDEX IF NOT EXISTS ix_pipeline_jobs_status_prio ON pipeline_jobs (status, priority DESC, id ASC)"
            )

            # Real-Time SQLite FTS5 Full-Text Search Index + Auto-Sync Triggers
            conn.exec_driver_sql(
                """
                CREATE VIRTUAL TABLE IF NOT EXISTS papers_fts USING fts5(
                    canonical_key UNINDEXED,
                    title,
                    title_zh,
                    headline_en,
                    short_moniker,
                    authors,
                    subtopic,
                    summary_text,
                    tldr_zh,
                    tldr_en,
                    custom_tags_json,
                    tokenize='unicode61'
                )
                """
            )
            conn.exec_driver_sql(
                """
                CREATE TRIGGER IF NOT EXISTS trg_papers_fts_ai AFTER INSERT ON tech_artifacts BEGIN
                    INSERT INTO papers_fts (
                        rowid, canonical_key, title, title_zh, headline_en, short_moniker,
                        authors, subtopic, summary_text, tldr_zh, tldr_en, custom_tags_json
                    ) VALUES (
                        new.id, new.canonical_key, new.title, new.title_zh, new.headline_en, new.short_moniker,
                        new.authors, new.subtopic, new.summary_text, new.tldr_zh, new.tldr_en, new.custom_tags_json
                    );
                END
                """
            )
            conn.exec_driver_sql(
                """
                CREATE TRIGGER IF NOT EXISTS trg_papers_fts_ad AFTER DELETE ON tech_artifacts BEGIN
                    DELETE FROM papers_fts WHERE rowid = old.id;
                END
                """
            )
            conn.exec_driver_sql(
                """
                CREATE TRIGGER IF NOT EXISTS trg_papers_fts_au AFTER UPDATE ON tech_artifacts BEGIN
                    DELETE FROM papers_fts WHERE rowid = old.id;
                    INSERT INTO papers_fts (
                        rowid, canonical_key, title, title_zh, headline_en, short_moniker,
                        authors, subtopic, summary_text, tldr_zh, tldr_en, custom_tags_json
                    ) VALUES (
                        new.id, new.canonical_key, new.title, new.title_zh, new.headline_en, new.short_moniker,
                        new.authors, new.subtopic, new.summary_text, new.tldr_zh, new.tldr_en, new.custom_tags_json
                    );
                END
                """
            )
            # Idempotent backfill for existing rows not yet indexed in papers_fts
            conn.exec_driver_sql(
                """
                INSERT INTO papers_fts (
                    rowid, canonical_key, title, title_zh, headline_en, short_moniker,
                    authors, subtopic, summary_text, tldr_zh, tldr_en, custom_tags_json
                )
                SELECT
                    id, canonical_key, title, title_zh, headline_en, short_moniker,
                    authors, subtopic, summary_text, tldr_zh, tldr_en, custom_tags_json
                FROM tech_artifacts
                WHERE id NOT IN (SELECT rowid FROM papers_fts)
                """
            )
    return engine


@contextmanager
def session_scope(database_url: str | None = None) -> Iterator[Session]:
    factory = get_session_factory(database_url)
    session = factory()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()
