from __future__ import annotations

import logging
from typing import Any

import httpx

logger = logging.getLogger(__name__)


def fetch_github_repro_signals(github_repo: str | None, client: httpx.Client) -> dict[str, Any]:
    """Fetch GitHub star velocity, forks, language, and training-code verification signals."""
    if not github_repo or "/" not in github_repo:
        return {}
    owner_repo = github_repo.strip().strip("/")
    try:
        resp = client.get(
            f"https://api.github.com/repos/{owner_repo}",
            headers={"Accept": "application/vnd.github+json"},
        )
        if resp.status_code != 200:
            return {}
        data = resp.json()
        desc = (data.get("description") or "").lower()
        topics = [t.lower() for t in (data.get("topics") or [])]
        hay = f"{owner_repo.lower()} {desc} {' '.join(topics)}"
        has_training = any(
            k in hay
            for k in ("train", "pytorch", "jax", "rl", "optimizer", "muon", "titans", "ttt", "mamba", "dreamer", "dgm", "backprop", "pretrain")
        )
        return {
            "repo": owner_repo,
            "stars": int(data.get("stargazers_count") or 0),
            "forks": int(data.get("forks_count") or 0),
            "language": data.get("language") or "",
            "pushed_at": data.get("pushed_at"),
            "has_training_code": has_training,
            "url": f"https://github.com/{owner_repo}",
        }
    except Exception as exc:
        logger.debug("GitHub repro lookup failed for %s: %s", owner_repo, exc)
        return {}


def fetch_hf_assets(arxiv_id: str | None, client: httpx.Client) -> dict[str, Any]:
    """Check HuggingFace Hub for released checkpoints or datasets tagged with arxiv:{id}."""
    if not arxiv_id:
        return {}
    clean_id = arxiv_id.strip()
    try:
        mresp = client.get(
            "https://huggingface.co/api/models",
            params={"search": f"arxiv:{clean_id}", "limit": 4},
        )
        models = []
        if mresp.status_code == 200:
            for m in mresp.json()[:4]:
                if m.get("id"):
                    models.append(
                        {
                            "id": m["id"],
                            "downloads": int(m.get("downloads") or 0),
                            "likes": int(m.get("likes") or 0),
                            "url": f"https://huggingface.co/{m['id']}",
                        }
                    )
        return {
            "models": models,
            "model_count": len(models),
        }
    except Exception as exc:
        logger.debug("HF asset lookup failed for %s: %s", clean_id, exc)
        return {}
