from __future__ import annotations

import logging
from typing import Any

import httpx

logger = logging.getLogger(__name__)


def fetch_openreview_signals(title: str, client: httpx.Client) -> dict[str, Any]:
    """Query OpenReview API v2 for matching peer-reviewed forum, venue, and decision/weakness notes."""
    if not title or len(title) < 8:
        return {}
    clean_title = title.split("(")[0].strip()
    try:
        resp = client.get(
            "https://api2.openreview.net/notes/search",
            params={"query": clean_title[:120], "limit": 3, "source": "forum"},
        )
        if resp.status_code != 200:
            return {}
        notes = resp.json().get("notes") or []
        best = None
        target_words = set(clean_title.lower().split()[:5])
        for n in notes:
            content = n.get("content") or {}
            t_val = content.get("title")
            ntitle = t_val.get("value", "") if isinstance(t_val, dict) else str(t_val or "")
            if not ntitle:
                continue
            overlap = len(target_words & set(ntitle.lower().split()))
            if overlap >= min(3, len(target_words)):
                best = n
                break
        if not best:
            return {}

        forum_id = best.get("forum") or best.get("id")
        content = best.get("content") or {}
        venue_obj = content.get("venue")
        venue = venue_obj.get("value", "") if isinstance(venue_obj, dict) else str(venue_obj or "")

        # Fetch top review replies for this forum (ratings / weaknesses)
        weaknesses: list[str] = []
        ratings: list[str] = []
        if forum_id:
            rresp = client.get(
                "https://api2.openreview.net/notes",
                params={"forum": forum_id, "limit": 12},
            )
            if rresp.status_code == 200:
                for rn in rresp.json().get("notes") or []:
                    rc = rn.get("content") or {}
                    rating_obj = rc.get("rating") or rc.get("recommendation")
                    if rating_obj:
                        rval = rating_obj.get("value") if isinstance(rating_obj, dict) else rating_obj
                        if rval is not None:
                            ratings.append(str(rval))
                    weak_obj = rc.get("weaknesses") or rc.get("limitations")
                    if weak_obj:
                        wval = weak_obj.get("value") if isinstance(weak_obj, dict) else str(weak_obj)
                        if wval and len(str(wval).strip()) > 20:
                            weaknesses.append(str(wval).strip()[:320])

        return {
            "forum_id": forum_id,
            "url": f"https://openreview.net/forum?id={forum_id}" if forum_id else "",
            "venue": venue,
            "ratings": ratings[:6],
            "weaknesses": weaknesses[:3],
            "review_count": len(ratings) or len(weaknesses),
        }
    except Exception as exc:
        logger.debug("OpenReview lookup failed for %s: %s", title[:40], exc)
        return {}


def build_alphaxiv_signal(arxiv_id: str | None) -> dict[str, Any]:
    """Attach canonical alphaXiv discussion overlay link for arXiv preprints."""
    if not arxiv_id:
        return {}
    clean_id = arxiv_id.strip()
    return {
        "url": f"https://www.alphaxiv.org/abs/{clean_id}",
        "label": f"alphaXiv:{clean_id}",
    }
