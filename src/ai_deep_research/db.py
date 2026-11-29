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
            cols = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(tech_artifacts)").fetchall()}
            if "enrichment_json" not in cols:
                conn.exec_driver_sql(
                    "ALTER TABLE tech_artifacts ADD COLUMN enrichment_json TEXT NOT NULL DEFAULT '{}'"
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
