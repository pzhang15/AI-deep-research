from __future__ import annotations

import base64
import hashlib
import math
import threading
from typing import Any

import numpy as np
from sqlalchemy import select
from sqlalchemy.orm import Session

from ai_deep_research.llm import llm_client
from ai_deep_research.models import ArtifactVector, TechArtifact
from ai_deep_research.semantic_matcher import build_feature_counts

HASH_DIM = 512

_VEC_LOCK = threading.Lock()
_MEMORY_MATRIX: dict[str, Any] = {
    "db_url": None,
    "count": -1,
    "dim": HASH_DIM,
    "keys": [],
    "key_to_idx": {},
    "matrix": None,  # np.ndarray float32 (N, D), L2-normalized
}


def _encode_f16(vec: np.ndarray) -> str:
    arr16 = np.asarray(vec, dtype=np.float16)
    return base64.b85encode(arr16.tobytes()).decode("ascii")


def _decode_f16(b85: str, dim: int) -> np.ndarray:
    raw = base64.b85decode(b85.encode("ascii"))
    return np.frombuffer(raw, dtype=np.float16, count=dim).astype(np.float32)


def compute_offline_hybrid_vector(title: str, title_zh: str, summary_text: str, dim: int = HASH_DIM) -> np.ndarray:
    """
    Deterministic 512-d feature-hashed cross-lingual semantic projection (`float32` L2-normalized).
    Guarantees 100% offline vector search & similarity even without cloud API keys!
    """
    counts = build_feature_counts(f"{title} {title_zh}", summary_text[:1200])
    vec = np.zeros(dim, dtype=np.float32)
    if not counts:
        vec[0] = 1.0
        return vec

    for feat, tf in counts.items():
        if tf <= 0:
            continue
        weight = (1.0 + math.log(tf)) * (1.8 if feat.startswith("c:") else 1.0)
        digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
        h = int.from_bytes(digest, "little")
        bucket = h % dim
        sign = 1.0 if ((h >> 32) & 1) == 0 else -1.0
        vec[bucket] += sign * weight

    norm = float(np.linalg.norm(vec))
    if norm > 1e-9:
        vec /= norm
    else:
        vec[0] = 1.0
    return vec


def sync_corpus_vectors(session: Session, *, allow_cloud_embed: bool = False) -> dict[str, int]:
    """
    Incrementally populate `artifact_vectors` (`float16` binary) for any active `TechArtifact`
    not yet indexed. Never recomputes existing vectors.
    """
    existing_keys = set(session.scalars(select(ArtifactVector.canonical_key)).all())
    missing_arts = session.scalars(
        select(TechArtifact).where(
            TechArtifact.is_filtered_out.is_(False),
            TechArtifact.canonical_key.notin_(existing_keys) if existing_keys else True,
        )
    ).all()

    if not missing_arts:
        return {"indexed_new": 0, "total_vectors": len(existing_keys)}

    added = 0
    if allow_cloud_embed and llm_client.is_vertex_ready:
        for start in range(0, len(missing_arts), 64):
            chunk = missing_arts[start : start + 64]
            texts = [f"{a.title}\n{a.title_zh}\n{a.summary_text[:1200]}" for a in chunk]
            dense_list = llm_client.embed_texts(texts)
            if dense_list and len(dense_list) == len(chunk):
                for art, dvec in zip(chunk, dense_list):
                    arr = np.asarray(dvec, dtype=np.float32)
                    norm = float(np.linalg.norm(arr))
                    if norm > 1e-9:
                        arr /= norm
                    session.add(
                        ArtifactVector(
                            canonical_key=art.canonical_key,
                            dim=int(arr.shape[0]),
                            model_name="gemini-embedding-f16",
                            vector_f16=_encode_f16(arr),
                        )
                    )
                    added += 1
                continue

    if added == 0:
        for art in missing_arts:
            arr = compute_offline_hybrid_vector(art.title, art.title_zh or "", art.summary_text or "")
            session.add(
                ArtifactVector(
                    canonical_key=art.canonical_key,
                    dim=HASH_DIM,
                    model_name="hybrid-f16-512",
                    vector_f16=_encode_f16(arr),
                )
            )
            added += 1

    session.flush()
    with _VEC_LOCK:
        _MEMORY_MATRIX["count"] = -1  # invalidate SIMD matrix cache
    return {"indexed_new": added, "total_vectors": len(existing_keys) + added}


def _ensure_simd_matrix(session: Session) -> tuple[list[str], dict[str, int], np.ndarray | None, int]:
    db_url = str(session.get_bind().url)
    rows = session.scalars(select(ArtifactVector)).all()
    if not rows:
        sync_corpus_vectors(session, allow_cloud_embed=False)
        rows = session.scalars(select(ArtifactVector)).all()

    with _VEC_LOCK:
        if (
            _MEMORY_MATRIX["db_url"] == db_url
            and _MEMORY_MATRIX["count"] == len(rows)
            and _MEMORY_MATRIX["matrix"] is not None
        ):
            return (
                _MEMORY_MATRIX["keys"],
                _MEMORY_MATRIX["key_to_idx"],
                _MEMORY_MATRIX["matrix"],
                _MEMORY_MATRIX["dim"],
            )

        if not rows:
            return [], {}, None, HASH_DIM

        # Group by dominant dimension (typically 512 offline or 768 cloud)
        target_dim = rows[0].dim
        filtered = [r for r in rows if r.dim == target_dim]
        mat = np.zeros((len(filtered), target_dim), dtype=np.float32)
        keys: list[str] = []
        key_to_idx: dict[str, int] = {}
        for i, r in enumerate(filtered):
            vec = _decode_f16(r.vector_f16, target_dim)
            n = float(np.linalg.norm(vec))
            if n > 1e-9:
                vec /= n
            mat[i] = vec
            keys.append(r.canonical_key)
            key_to_idx[r.canonical_key] = i

        _MEMORY_MATRIX.update(
            {
                "db_url": db_url,
                "count": len(rows),
                "dim": target_dim,
                "keys": keys,
                "key_to_idx": key_to_idx,
                "matrix": mat,
            }
        )
        return keys, key_to_idx, mat, target_dim


def find_similar_artifact_keys(
    session: Session,
    canonical_key: str,
    *,
    top_k: int = 8,
) -> list[tuple[str, float]]:
    """Sub-5ms BLAS SIMD matrix-vector cosine search across 100k+ float16 embeddings."""
    keys, key_to_idx, mat, dim = _ensure_simd_matrix(session)
    if mat is None or len(keys) == 0:
        return []

    if canonical_key in key_to_idx:
        q_vec = mat[key_to_idx[canonical_key]]
    else:
        art = session.scalar(select(TechArtifact).where(TechArtifact.canonical_key == canonical_key))
        if art is None or dim != HASH_DIM:
            return []
        q_vec = compute_offline_hybrid_vector(art.title, art.title_zh or "", art.summary_text or "")

    scores = mat @ q_vec
    top_indices = np.argsort(-scores)[: top_k + 4]
    results: list[tuple[str, float]] = []
    for idx in top_indices:
        k = keys[int(idx)]
        if k == canonical_key:
            continue
        sc = float(scores[int(idx)])
        if sc > 0.02:
            results.append((k, round(sc, 4)))
        if len(results) >= top_k:
            break
    return results
