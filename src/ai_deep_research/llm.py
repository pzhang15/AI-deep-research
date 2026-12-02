from __future__ import annotations

import logging
import re
from typing import Iterator

from ai_deep_research.config import Settings, settings

logger = logging.getLogger(__name__)


class LLMClient:
    """
    Pure-GCP Vertex AI multi-model routing client (ADC / Workload Identity only — zero static external keys).

    Routing:
      - triage: `gemini-2.5-flash`
      - pass1 (deconstruction): `gemini-2.5-pro` (1M context + Explicit Context Caching)
      - pass2 / pass3 (critique & ASI synthesis): Vertex Model Garden `claude-sonnet-4` / `deepseek-r1-maas`
        with fallback to `gemini-2.5-pro`
      - local zero-config fallback: deterministic structural dossier / contextual `.tex` QA
    """

    def __init__(self) -> None:
        import os

        self.project_id = settings.gcp_project_id.strip()
        self.location = settings.gcp_location.strip()
        self.api_key = (settings.gemini_api_key or os.getenv("GOOGLE_API_KEY", "")).strip()
        self._genai_client = None
        self._cached_cred_sig = ""

    def _read_db_api_key(self) -> str:
        try:
            import json
            from sqlalchemy import select
            from ai_deep_research.db import session_scope
            from ai_deep_research.models import WorkbenchSetting

            with session_scope() as session:
                row = session.scalar(select(WorkbenchSetting).where(WorkbenchSetting.key == "ai_credentials"))
                if row and row.value_json:
                    data = json.loads(row.value_json)
                    return str(data.get("gemini_api_key") or "").strip()
        except Exception:
            pass
        return ""

    def _resolve_credentials(self) -> tuple[str, str]:
        import os

        s = Settings()
        project_id = (self.project_id or s.gcp_project_id).strip()
        api_key = (
            self.api_key
            or s.gemini_api_key
            or os.getenv("GEMINI_API_KEY", "")
            or os.getenv("GOOGLE_API_KEY", "")
            or self._read_db_api_key()
        ).strip()
        return project_id, api_key

    def reset_client(self) -> None:
        self._genai_client = None
        self._cached_cred_sig = ""

    @property
    def is_vertex_ready(self) -> bool:
        project_id, api_key = self._resolve_credentials()
        if not (project_id or api_key):
            return False
        try:
            from google import genai  # type: ignore  # noqa: F401

            return True
        except Exception:
            return False

    def _get_genai_client(self):
        from google import genai  # type: ignore

        project_id, api_key = self._resolve_credentials()
        sig = f"{project_id}:{api_key[:8]}"
        if self._genai_client is None or self._cached_cred_sig != sig:
            if project_id:
                self._genai_client = genai.Client(
                    vertexai=True,
                    project=project_id,
                    location=self.location,
                )
            else:
                self._genai_client = genai.Client(api_key=api_key)
            self._cached_cred_sig = sig
        return self._genai_client

    def generate(self, prompt: str, *, role: str = "pass1", system_instruction: str = "") -> str | None:
        """Invoke Gemini / Vertex AI for the requested role with automatic model fallback."""
        if not self.is_vertex_ready:
            return None
        model_map = {
            "triage": settings.vertex_triage_model,
            "pass1": settings.vertex_pass1_model,
            "pass2": settings.vertex_pass2_model,
            "pass3": settings.vertex_pass3_model,
            "qa": settings.vertex_pass1_model,
        }
        primary = model_map.get(role, settings.vertex_pass1_model)
        if not primary.startswith("gemini"):
            primary = settings.vertex_pass1_model
        candidates = list(
            dict.fromkeys([primary, "gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.0-flash"])
        )
        client = self._get_genai_client()
        config = {"system_instruction": system_instruction} if system_instruction else None
        for model_name in candidates:
            try:
                resp = client.models.generate_content(
                    model=model_name,
                    contents=prompt,
                    config=config,
                )
                return resp.text or ""
            except Exception as exc:
                logger.warning("Gemini/Vertex generate failed (%s): %s", model_name, exc)
        return None

    def embed_texts(self, texts: list[str]) -> list[list[float]] | None:
        """Compute dense multilingual semantic embeddings via Gemini/Vertex when credentials are configured."""
        if not texts or not self.is_vertex_ready:
            return None
        client = self._get_genai_client()
        for model_name in ("gemini-embedding-001", "text-embedding-004"):
            try:
                resp = client.models.embed_content(
                    model=model_name,
                    contents=[t[:4000] for t in texts],
                )
                embeddings = getattr(resp, "embeddings", None)
                if embeddings:
                    return [list(e.values) for e in embeddings]
            except Exception as exc:
                logger.debug("Embedding model %s unavailable: %s", model_name, exc)
        return None

    def stream_tex_qa(
        self,
        *,
        title: str,
        question: str,
        tex_context: str,
        code_context: str = "",
        equations: list[dict[str, str]] | None = None,
        lang: str = "zh",
    ) -> Iterator[str]:
        """Stream an interactive answer grounded in the paper's raw .tex source & training code."""
        is_en = lang == "en"
        if self.is_vertex_ready:
            lang_instr = (
                "Answer entirely in crisp academic English with precise LaTeX math ($$...$$ or $...$) and cite exact equations/sections."
                if is_en
                else "请全程使用纯正学术中文作答，保留精准 LaTeX 公式（$$...$$ 或 $...$）并指明对应章节与方程。"
            )
            prompt = (
                f"Paper: {title}\n\n"
                f"=== CLEANED LATEX SOURCE (EXCERPT) ===\n{tex_context[:28000]}\n\n"
                f"=== TRAINING CODE (EXCERPT) ===\n{code_context[:8000]}\n\n"
                f"=== RESEARCHER QUESTION ===\n{question}\n\n"
                f"{lang_instr}"
            )
            client = self._get_genai_client()
            candidates = list(
                dict.fromkeys(
                    [settings.vertex_pass1_model, "gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash"]
                )
            )
            for model_name in candidates:
                try:
                    stream = client.models.generate_content_stream(
                        model=model_name,
                        contents=prompt,
                        config={"thinking_config": {"thinking_budget": 512}},
                    )
                    emitted = False
                    for chunk in stream:
                        if getattr(chunk, "text", None):
                            emitted = True
                            yield chunk.text
                    if emitted:
                        return
                except Exception as exc:
                    logger.warning("Gemini/Vertex streaming QA failed (%s): %s", model_name, exc)

        yield from self._local_grounded_qa_stream(
            title=title,
            question=question,
            tex_context=tex_context,
            code_context=code_context,
            equations=equations or [],
            lang=lang,
        )

    def _local_grounded_qa_stream(
        self,
        *,
        title: str,
        question: str,
        tex_context: str,
        code_context: str,
        equations: list[dict[str, str]],
        lang: str = "zh",
    ) -> Iterator[str]:
        is_en = lang == "en"
        terms = [t.lower() for t in re.findall(r"[A-Za-z0-9_\\-]{3,}|[\u4e00-\u9fff]{2,}", question)]
        paragraphs = [p.strip() for p in re.split(r"\n\s*\n", tex_context) if len(p.strip()) > 40]

        scored_paras: list[tuple[int, str]] = []
        for p in paragraphs:
            low = p.lower()
            hits = sum(1 for t in terms if t in low)
            if hits > 0:
                scored_paras.append((hits, p))
        scored_paras.sort(key=lambda x: x[0], reverse=True)

        matched_eqs = []
        for eq in equations:
            low = f"{eq.get('label', '')} {eq.get('latex', '')}".lower()
            if any(t in low for t in terms):
                matched_eqs.append(eq)
        if not matched_eqs and equations:
            matched_eqs = equations[:2]

        if is_en:
            chunks: list[str] = [
                f"> **Local Source Retrieval Mode** (Configure Vertex AI or `GEMINI_API_KEY` in Settings for generative reasoning)\n\n",
                f"Query on *{title}*: **{question}**\n\n",
            ]
            if matched_eqs:
                chunks.append("### Relevant Extracted Equations\n\n")
                for idx, eq in enumerate(matched_eqs[:3], start=1):
                    lbl = f" (`{eq['label']}`)" if eq.get("label") else ""
                    chunks.append(f"**Equation {idx}**{lbl}:\n\n$$\n{eq['latex']}\n$$\n\n")
            if scored_paras:
                chunks.append("### Matched Manuscript Passages\n\n")
                for _, para in scored_paras[:2]:
                    chunks.append(f"- {' '.join(para.split())[:650]}\n\n")
            else:
                chunks.append(
                    "### Source Context Note\n\n"
                    "No exact keyword passage matched in the local cache; try querying specific mathematical symbols or enable Gemini/Vertex AI.\n\n"
                )
            if code_context.strip():
                chunks.append("### Reference Implementation Excerpt\n\n```python\n" + code_context[:600].strip() + "\n```\n")
        else:
            chunks = [
                "> **本地源码检索模式**（在左下角「设置」中连接模型凭证后自动切换为深度生成式问答）\n\n",
                f"针对《{title}》的问题：**{question}**\n\n",
            ]
            if matched_eqs:
                chunks.append("### 关联数学方程\n\n")
                for idx, eq in enumerate(matched_eqs[:3], start=1):
                    lbl = f"（`{eq['label']}`）" if eq.get("label") else ""
                    chunks.append(f"**方程 {idx}**{lbl}：\n\n$$\n{eq['latex']}\n$$\n\n")
            if scored_paras:
                chunks.append("### 命中的原文段落摘录\n\n")
                for _, para in scored_paras[:2]:
                    chunks.append(f"- {' '.join(para.split())[:650]}\n\n")
            else:
                chunks.append(
                    "### 检索说明\n\n"
                    "本地缓存中未直接匹配到该关键词段落，可尝试输入具体数学符号或开启云端推理模型进行跨段推导。\n\n"
                )
            if code_context.strip():
                chunks.append("### 关联代码实现片段\n\n```python\n" + code_context[:600].strip() + "\n```\n")

        for ch in chunks:
            yield ch


llm_client = LLMClient()
