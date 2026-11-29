from __future__ import annotations

import gzip
import io
import logging
import re
import tarfile
from dataclasses import dataclass, field

import httpx

from ai_deep_research.storage import storage

logger = logging.getLogger(__name__)

EQUATION_ENV_RE = re.compile(
    r"\\begin\{(equation\*?|align\*?|gather\*?|multline\*?)\}(.*?)\\end\{\1\}",
    re.DOTALL,
)
TABLE_ENV_RE = re.compile(r"\\begin\{table\*?\}(.*?)\\end\{table\*?\}", re.DOTALL)
SECTION_RE = re.compile(r"\\(?:sub)?section\*?\{([^}]+)\}")
CITE_RE = re.compile(r"\\cite[a-zA-Z]*\{([^}]+)\}")
CAPTION_RE = re.compile(r"\\caption\{((?:[^{}]|\{[^{}]*\})*)\}", re.DOTALL)


@dataclass
class LatexBundle:
    arxiv_id: str
    extraction_mode: str  # latex_eprint | abstract_only
    full_tex: str = ""
    equations: list[dict[str, str]] = field(default_factory=list)
    tables: list[dict[str, str]] = field(default_factory=list)
    sections: list[str] = field(default_factory=list)
    citations: list[str] = field(default_factory=list)
    file_count: int = 0


def _strip_tex_comments(tex: str) -> str:
    lines = []
    for line in tex.splitlines():
        # Strip unescaped % comments
        cleaned = re.sub(r"(?<!\\)%.*$", "", line)
        lines.append(cleaned)
    return "\n".join(lines)


def unpack_tex_from_bytes(payload: bytes) -> tuple[str, int]:
    """Unpack .tar.gz, plain .gz, or raw .tex bytes into a concatenated cleaned LaTeX string."""
    tex_parts: list[tuple[str, str]] = []

    # 1. Try tar archive (gzip/bz2/xz/plain tar)
    try:
        with tarfile.open(fileobj=io.BytesIO(payload), mode="r:*") as tf:
            for member in tf.getmembers():
                if not member.isfile():
                    continue
                lower = member.name.lower()
                if lower.endswith(".tex") or lower.endswith(".bbl"):
                    fh = tf.extractfile(member)
                    if fh is None:
                        continue
                    raw = fh.read()
                    text = raw.decode("utf-8", errors="ignore")
                    tex_parts.append((member.name, text))
    except tarfile.TarError:
        pass

    # 2. Try single gzipped .tex
    if not tex_parts:
        try:
            text = gzip.decompress(payload).decode("utf-8", errors="ignore")
            if "\\begin{document}" in text or "\\section" in text or "\\documentclass" in text:
                tex_parts.append(("main.tex", text))
        except Exception:
            pass

    # 3. Try raw .tex
    if not tex_parts:
        text = payload.decode("utf-8", errors="ignore")
        if "\\begin{document}" in text or "\\section" in text or "\\documentclass" in text:
            tex_parts.append(("main.tex", text))

    if not tex_parts:
        return "", 0

    # Put main.tex first if present
    tex_parts.sort(key=lambda item: (0 if "main" in item[0].lower() else 1, item[0]))
    combined = "\n\n".join(
        f"% --- FILE: {name} ---\n{_strip_tex_comments(content)}" for name, content in tex_parts
    )
    return combined, len(tex_parts)


def parse_latex_content(arxiv_id: str, tex: str, file_count: int = 1) -> LatexBundle:
    """Extract equations, ablation tables, section headings, and citations from cleaned LaTeX."""
    equations: list[dict[str, str]] = []
    seen_eqs: set[str] = set()
    for match in EQUATION_ENV_RE.finditer(tex):
        env = match.group(1)
        body = match.group(2).strip()
        # Strip \label{...} inside rendered body, preserve label separately
        label_match = re.search(r"\\label\{([^}]+)\}", body)
        label = label_match.group(1) if label_match else ""
        clean_body = re.sub(r"\\label\{[^}]+\}", "", body).strip()
        if len(clean_body) < 8 or len(clean_body) > 1600:
            continue
        if clean_body in seen_eqs:
            continue
        seen_eqs.add(clean_body)
        equations.append({"env": env, "label": label, "latex": clean_body})
        if len(equations) >= 18:
            break

    tables: list[dict[str, str]] = []
    for idx, match in enumerate(TABLE_ENV_RE.finditer(tex), start=1):
        block = match.group(1)
        cap_m = CAPTION_RE.search(block)
        caption = " ".join((cap_m.group(1) if cap_m else f"Table {idx}").split())
        is_ablation = any(k in caption.lower() for k in ("ablation", "comparison", "scaling", "memory", "benchmark", "result"))
        tables.append(
            {
                "caption": caption[:240],
                "is_ablation": "true" if is_ablation else "false",
                "raw_excerpt": block.strip()[:1200],
            }
        )
        if len(tables) >= 8:
            break

    sections = []
    for m in SECTION_RE.finditer(tex):
        sec = " ".join(m.group(1).split())
        if sec and sec not in sections:
            sections.append(sec)
        if len(sections) >= 24:
            break

    citations: list[str] = []
    seen_cites: set[str] = set()
    for m in CITE_RE.finditer(tex):
        for key in m.group(1).split(","):
            ck = key.strip()
            if ck and ck not in seen_cites:
                seen_cites.add(ck)
                citations.append(ck)
        if len(citations) >= 80:
            break

    return LatexBundle(
        arxiv_id=arxiv_id,
        extraction_mode="latex_eprint",
        full_tex=tex,
        equations=equations,
        tables=tables,
        sections=sections,
        citations=citations,
        file_count=file_count,
    )


def extract_arxiv_latex(arxiv_id: str, fallback_summary: str = "") -> LatexBundle:
    """Load cached or download arXiv e-print bundle and extract LaTeX equations, tables & sections."""
    clean_id = arxiv_id.strip()
    payload = storage.load_eprint(clean_id)

    if payload is None:
        url = f"https://arxiv.org/e-print/{clean_id}"
        try:
            with httpx.Client(
                timeout=35.0,
                follow_redirects=True,
                headers={"User-Agent": "AI-Deep-Research-Observatory/0.2"},
            ) as client:
                resp = client.get(url)
                resp.raise_for_status()
                payload = resp.content
                storage.save_eprint(clean_id, payload)
        except Exception as exc:
            logger.warning("Could not download arXiv e-print %s: %s", clean_id, exc)
            return LatexBundle(
                arxiv_id=clean_id,
                extraction_mode="abstract_only",
                full_tex=fallback_summary,
            )

    tex, file_count = unpack_tex_from_bytes(payload)
    if not tex:
        return LatexBundle(
            arxiv_id=clean_id,
            extraction_mode="abstract_only",
            full_tex=fallback_summary,
        )
    return parse_latex_content(clean_id, tex, file_count=file_count)
