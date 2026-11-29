from __future__ import annotations

import logging
from typing import Any

import httpx

logger = logging.getLogger(__name__)

PRIORITY_PATTERNS = (
    "memory",
    "titans",
    "ttt",
    "model",
    "attention",
    "optimizer",
    "muon",
    "train",
    "grpo",
    "rl",
    "layer",
    "block",
)


def extract_github_training_code(github_repo: str | None, max_files: int = 3) -> list[dict[str, Any]]:
    """Fetch key Python/CUDA training & architecture code snippets from a GitHub repository."""
    if not github_repo or "/" not in github_repo:
        return []
    owner_repo = github_repo.strip().strip("/")
    snippets: list[dict[str, Any]] = []
    try:
        with httpx.Client(
            timeout=15.0,
            follow_redirects=True,
            headers={
                "Accept": "application/vnd.github+json",
                "User-Agent": "AI-Deep-Research-Observatory/0.2",
            },
        ) as client:
            repo_resp = client.get(f"https://api.github.com/repos/{owner_repo}")
            if repo_resp.status_code != 200:
                return []
            default_branch = repo_resp.json().get("default_branch", "main")
            tree_resp = client.get(
                f"https://api.github.com/repos/{owner_repo}/git/trees/{default_branch}",
                params={"recursive": "1"},
            )
            if tree_resp.status_code != 200:
                return []
            tree = tree_resp.json().get("tree", [])
            py_files = [
                item["path"]
                for item in tree
                if item.get("type") == "blob"
                and item.get("path", "").endswith((".py", ".cu", ".triton"))
                and "test" not in item.get("path", "").lower()
            ]

            def _rank(path: str) -> tuple[int, int]:
                low = path.lower()
                score = sum(1 for p in PRIORITY_PATTERNS if p in low)
                return (-score, len(path))

            py_files.sort(key=_rank)
            for path in py_files[:max_files]:
                raw_url = f"https://raw.githubusercontent.com/{owner_repo}/{default_branch}/{path}"
                fresp = client.get(raw_url)
                if fresp.status_code != 200:
                    continue
                content = fresp.text
                lines = content.splitlines()
                excerpt = "\n".join(lines[:120])
                snippets.append(
                    {
                        "repo": owner_repo,
                        "path": path,
                        "url": f"https://github.com/{owner_repo}/blob/{default_branch}/{path}",
                        "language": "cuda" if path.endswith(".cu") else "python",
                        "code": excerpt,
                    }
                )
    except Exception as exc:
        logger.warning("GitHub code extraction failed for %s: %s", owner_repo, exc)
    return snippets
