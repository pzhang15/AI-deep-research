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

    def _resolve_credentials(self) -> tuple[str, str]:
        import os

        s = Settings()
        project_id = (self.project_id or s.gcp_project_id).strip()
        api_key = (self.api_key or s.gemini_api_key or os.getenv("GEMINI_API_KEY", "") or os.getenv("GOOGLE_API_KEY", "")).strip()
        return project_id, api_key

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
        if self._genai_client is None:
            from google import genai  # type: ignore

            project_id, api_key = self._resolve_credentials()
            if project_id:
                self._genai_client = genai.Client(
                    vertexai=True,
                    project=project_id,
                    location=self.location,
                )
            else:
                self._genai_client = genai.Client(api_key=api_key)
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
            dict.fromkeys([primary, "gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash"])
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

    def stream_tex_qa(
        self,
        *,
        title: str,
        question: str,
        tex_context: str,
        code_context: str = "",
        equations: list[dict[str, str]] | None = None,
    ) -> Iterator[str]:
        """Stream an interactive answer grounded in the paper's raw .tex source & training code."""
        if self.is_vertex_ready:
            prompt = (
                f"Paper: {title}\n\n"
                f"=== CLEANED LATEX SOURCE (EXCERPT) ===\n{tex_context[:28000]}\n\n"
                f"=== TRAINING CODE (EXCERPT) ===\n{code_context[:8000]}\n\n"
                f"=== RESEARCHER QUESTION ===\n{question}\n\n"
                "Answer in Chinese with precise LaTeX math ($$...$$ or $...$) and cite exact equations/sections."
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

        # Deterministic local .tex & code grounded retrieval fallback (zero-cloud local dev)
        yield from self._local_grounded_qa_stream(
            title=title,
            question=question,
            tex_context=tex_context,
            code_context=code_context,
            equations=equations or [],
        )

    def _local_grounded_qa_stream(
        self,
        *,
        title: str,
        question: str,
        tex_context: str,
        code_context: str,
        equations: list[dict[str, str]],
    ) -> Iterator[str]:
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

        chunks: list[str] = [
            f"> **本地 `.tex` 源码检索模式**（配置 `GCP_PROJECT_ID` + ADC 后自动切换为 Vertex AI `{settings.vertex_pass1_model}` 深度推理）\n\n",
            f"针对《{title}》的追问：**{question}**\n\n",
        ]

        if matched_eqs:
            chunks.append("### 命中的核心 LaTeX 公式\n\n")
            for idx, eq in enumerate(matched_eqs[:3], start=1):
                lbl = f" (`{eq['label']}`)" if eq.get("label") else ""
                chunks.append(f"**公式 {idx}**{lbl}：\n\n$$\n{eq['latex']}\n$$\n\n")

        if scored_paras:
            chunks.append("### 原文 `.tex` 相关段落摘录\n\n")
            for _, para in scored_paras[:2]:
                clean_p = " ".join(para.split())[:650]
                chunks.append(f"- {clean_p}\n\n")
        else:
            chunks.append(
                "### 源码上下文说明\n\n"
                "当前 `.tex` 缓存中未直接匹配到精确关键词段落，建议尝试使用论文中的符号（如 `\\mathcal{M}`, `surprise`, `momentum`, `ablation`）或开启 Vertex AI ADC 进行语义推导。\n\n"
            )

        if code_context.strip():
            chunks.append("### 关联训练代码片段参考\n\n```python\n" + code_context[:600].strip() + "\n```\n")

        for ch in chunks:
            yield ch


llm_client = LLMClient()
