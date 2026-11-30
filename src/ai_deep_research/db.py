from __future__ import annotations

from contextlib import contextmanager
from typing import Iterator

from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session, sessionmaker

from ai_deep_research.config import settings
from ai_deep_research.models import Base

_engine: Engine | None = None
_session_factory: sessionmaker[Session] | None = None


def get_engine(database_url: str | None = None) -> Engine:
    global _engine
    if database_url:
        connect_args = {"check_same_thread": False} if database_url.startswith("sqlite") else {}
        return create_engine(database_url, future=True, connect_args=connect_args)
    if _engine is None:
        url = settings.resolved_database_url
        connect_args = {"check_same_thread": False} if url.startswith("sqlite") else {}
        _engine = create_engine(url, future=True, connect_args=connect_args)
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
    Base.metadata.create_all(bind=engine)
    # Lightweight idempotent migration for pre-existing local SQLite databases
    with engine.begin() as conn:
        if engine.dialect.name == "sqlite":
            art_cols = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(tech_artifacts)").fetchall()}
            sqlite_art_migrations = [
                ("enrichment_json", "TEXT NOT NULL DEFAULT '{}'"),
                ("short_moniker", "VARCHAR(128) NOT NULL DEFAULT ''"),
                ("is_bookmarked", "BOOLEAN NOT NULL DEFAULT 0"),
                ("subtopic", "VARCHAR(128) NOT NULL DEFAULT ''"),
                ("lineage_role", "VARCHAR(32) NOT NULL DEFAULT 'extends'"),
                ("highlights_json", "TEXT NOT NULL DEFAULT '{}'"),
            ]
            for col_name, ddl in sqlite_art_migrations:
                if col_name not in art_cols:
                    conn.exec_driver_sql(f"ALTER TABLE tech_artifacts ADD COLUMN {col_name} {ddl}")

            edge_cols = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(lineage_edges)").fetchall()}
            if "mechanism_delta_short" not in edge_cols:
                conn.exec_driver_sql(
                    "ALTER TABLE lineage_edges ADD COLUMN mechanism_delta_short VARCHAR(160) NOT NULL DEFAULT ''"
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
