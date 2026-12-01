from __future__ import annotations

from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml

from ai_deep_research.config import settings


@dataclass
class ClassificationResult:
    primary_pillar: str
    secondary_pillars: list[str]
    shackles: list[str]
    paradigm_score: float
    rigor_score: float
    resonance_score: float
    total_score: float
    tier: str
    is_filtered_out: bool = False
    filter_reason: str | None = None
    matched_keywords: dict[str, list[str]] = field(default_factory=dict)


@lru_cache(maxsize=1)
def load_taxonomy(path: Path | None = None) -> dict[str, Any]:
    target = path or (settings.config_dir / "asi_taxonomy.yaml")
    with target.open("r", encoding="utf-8") as fh:
        return yaml.safe_load(fh)


_sources_cache: tuple[float, dict[str, Any]] | None = None


def load_sources_config(path: Path | None = None) -> dict[str, Any]:
    global _sources_cache
    target = path or (settings.config_dir / "sources.yaml")
    mtime = target.stat().st_mtime
    if path is None and _sources_cache is not None and _sources_cache[0] == mtime:
        return _sources_cache[1]
    with target.open("r", encoding="utf-8") as fh:
        data = yaml.safe_load(fh)
    if path is None:
        _sources_cache = (mtime, data)
    return data


def classify_and_score(
    title: str,
    summary: str,
    *,
    has_github: bool = False,
    en_mentions: list[dict[str, Any]] | None = None,
    zh_mentions: list[dict[str, Any]] | None = None,
    hf_upvotes: int = 0,
    hn_points: int = 0,
    custom_negative_keywords: list[str] | None = None,
    custom_boost_keywords: list[str] | None = None,
    min_admission_score: float = 0.0,
) -> ClassificationResult:
    """Classify an artifact into the 5 ASI pillars, apply the anti-noise gate, and compute 3D scores."""
    tax = load_taxonomy()
    text = f"{title}\n{summary}".lower()

    pillars_cfg: dict[str, Any] = tax["pillars"]
    pillar_scores: dict[str, float] = {}
    strong_hits_total = 0
    matched_keywords: dict[str, list[str]] = {}

    for pillar_id, pcfg in pillars_cfg.items():
        score = 0.0
        hits: list[str] = []
        for kw in pcfg.get("keywords", {}).get("strong", []):
            if kw.lower() in text:
                score += 18.0
                strong_hits_total += 1
                hits.append(kw)
        for kw in pcfg.get("keywords", {}).get("moderate", []):
            if kw.lower() in text:
                score += 7.0
                hits.append(kw)
        pillar_scores[pillar_id] = score
        if hits:
            matched_keywords[pillar_id] = hits

    custom_boost_bonus = 0.0
    for bkw in custom_boost_keywords or []:
        if bkw.strip() and bkw.strip().lower() in text:
            custom_boost_bonus += 12.0
            strong_hits_total += 1

    # Anti-inference / anti-wrapper negative filter gateway
    neg_cfg = tax.get("negative_filters", {})
    override_threshold = int(neg_cfg.get("override_if_strong_pillar_hits", 2))
    is_filtered_out = False
    filter_reason: str | None = None

    for cneg in custom_negative_keywords or []:
        pat = cneg.strip().lower()
        if pat and pat in text and strong_hits_total < override_threshold:
            is_filtered_out = True
            filter_reason = f"[custom_blocklist] Matched '{cneg.strip()}'"
            break

    if not is_filtered_out and strong_hits_total < override_threshold:
        for bucket_name in ("inference_serving", "shallow_wrapper"):
            bucket = neg_cfg.get(bucket_name, {})
            for pat in bucket.get("patterns", []):
                if pat.lower() in text:
                    is_filtered_out = True
                    filter_reason = f"[{bucket_name}] Matched '{pat}': {bucket.get('reason', '')}"
                    break
            if is_filtered_out:
                break

    ranked = sorted(pillar_scores.items(), key=lambda kv: kv[1], reverse=True)
    if ranked and ranked[0][1] > 0:
        primary_pillar = ranked[0][0]
        secondary_pillars = [pid for pid, sc in ranked[1:] if sc >= 14.0][:2]
    else:
        primary_pillar = "P1_architecture_extensions"
        secondary_pillars = []

    # Map to the 4 fundamental ASI shackles
    shackles: list[str] = []
    if any(k in text for k in ("test-time", "fast weight", "titans", "memory", "delta", "online adaptation")):
        shackles.append("static_weights")
    if any(k in text for k in ("latent reasoning", "looped", "recurrent depth", "adaptive compute", "coconut", "patch")):
        shackles.append("fixed_compute_depth")
    if any(k in text for k in ("self-play", "rlvr", "verifiable", "world model", "synthetic", "open-ended", "evolution")):
        shackles.append("human_data_wall")
    if any(k in text for k in ("plasticity", "continual", "forgetting", "meta-learning", "lifelong", "self-modifying")):
        shackles.append("plasticity_loss")
    if not shackles:
        shackles.append("static_weights")

    # 3-Dimensional scoring (0-100 each)
    top_pillar_raw = (ranked[0][1] if ranked else 0.0) + custom_boost_bonus
    cross_pillar_bonus = 10.0 * len(secondary_pillars)
    paradigm_score = min(98.0, round(38.0 + top_pillar_raw * 1.15 + cross_pillar_bonus, 1))

    # Rigor: mathematical/experimental markers + open-source training code
    rigor_markers = [
        "theorem", "proof", "ablation", "scaling", "convergence", "theoretical",
        "equation", "gradient", "loss", "benchmark", "empirical", "architecture",
    ]
    rigor_hits = sum(1 for m in rigor_markers if m in text)
    rigor_score = min(96.0, round(44.0 + rigor_hits * 5.5 + (14.0 if has_github else 0.0), 1))

    # Resonance: bilingual EN x ZH signals + community upvotes/points
    en_count = len(en_mentions or [])
    zh_count = len(zh_mentions or [])
    bilingual_bonus = 24.0 if (en_count > 0 and zh_count > 0) else 0.0
    resonance_score = min(
        98.0,
        round(
            32.0
            + min(20.0, en_count * 7.0)
            + min(20.0, zh_count * 12.0)
            + min(18.0, hf_upvotes * 0.4 + hn_points * 0.12)
            + bilingual_bonus,
            1,
        ),
    )

    weights = tax.get("scoring_weights", {"paradigm": 0.45, "rigor": 0.35, "resonance": 0.20})
    total_score = round(
        paradigm_score * weights["paradigm"]
        + rigor_score * weights["rigor"]
        + resonance_score * weights["resonance"],
        1,
    )

    if not is_filtered_out and min_admission_score > 0 and total_score < min_admission_score:
        is_filtered_out = True
        filter_reason = f"[admission_threshold] Score {total_score} < min {min_admission_score}"

    thresholds = tax.get("tier_thresholds", {"deep_dive": 72.0, "radar": 45.0})
    if is_filtered_out:
        tier = "archive"
    elif total_score >= float(thresholds["deep_dive"]):
        tier = "deep_dive"
    elif total_score >= float(thresholds["radar"]):
        tier = "radar"
    else:
        tier = "archive"

    return ClassificationResult(
        primary_pillar=primary_pillar,
        secondary_pillars=secondary_pillars,
        shackles=shackles,
        paradigm_score=paradigm_score,
        rigor_score=rigor_score,
        resonance_score=resonance_score,
        total_score=total_score,
        tier=tier,
        is_filtered_out=is_filtered_out,
        filter_reason=filter_reason,
        matched_keywords=matched_keywords,
    )
