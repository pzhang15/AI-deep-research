from __future__ import annotations

import json
import math
import re
import unicodedata
from collections import Counter, defaultdict
from typing import Any

from ai_deep_research.llm import llm_client

# ---------------------------------------------------------------------------
# 1. Expanded Domain Acronym & Bilingual Technical Concept Thesaurus (ZH <-> EN)
# ---------------------------------------------------------------------------

EXPANDED_ACRONYM_RULES: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\bstochastic\s+gradient\s+descent\b", re.IGNORECASE), "sgd"),
    (re.compile(r"\bgroup\s+relative\s+policy\s+optimization\b", re.IGNORECASE), "grpo"),
    (re.compile(r"\bproximal\s+policy\s+optimization\b", re.IGNORECASE), "ppo"),
    (re.compile(r"\bdirect\s+preference\s+optimization\b", re.IGNORECASE), "dpo"),
    (re.compile(r"\breinforcement\s+learning\s+with\s+verifiable\s+rewards?\b", re.IGNORECASE), "rlvr"),
    (re.compile(r"\breinforcement\s+learning\b", re.IGNORECASE), "rl"),
    (re.compile(r"\blarge\s+language\s+models?\b", re.IGNORECASE), "llm"),
    (re.compile(r"\bvision[\s-]+language\s+models?\b", re.IGNORECASE), "vlm"),
    (re.compile(r"\bmixture\s+of\s+experts\b", re.IGNORECASE), "moe"),
    (re.compile(r"\bstate[\s-]+space\s+models?\b", re.IGNORECASE), "ssm"),
    (re.compile(r"\bkey[\s-]+value\b", re.IGNORECASE), "kv"),
    (re.compile(r"\bchain[\s-]+of[\s-]+thought\b", re.IGNORECASE), "cot"),
    (re.compile(r"\btest[\s-]+time\s+training\b", re.IGNORECASE), "ttt"),
    (re.compile(r"\bretrieval[\s-]+augmented\s+generation\b", re.IGNORECASE), "rag"),
    (re.compile(r"\bneural\s+tangent\s+kernels?\b", re.IGNORECASE), "ntk"),
    (re.compile(r"\brotary\s+position(?:al)?\s+embeddings?\b", re.IGNORECASE), "rope"),
    (re.compile(r"\bmonte\s+carlo\s+tree\s+search\b", re.IGNORECASE), "mcts"),
    (re.compile(r"\bbyte[\s-]+pair\s+encoding\b", re.IGNORECASE), "bpe"),
    (re.compile(r"\brecurrent\s+neural\s+networks?\b", re.IGNORECASE), "rnn"),
]

# Maps canonical concept ID -> list of EN/ZH surface phrases.
BILINGUAL_CONCEPT_LEXICON: dict[str, list[str]] = {
    "ttt": ["test-time training", "learn at test time", "测试时训练", "测试期训练"],
    "surprise_mem": [
        "surprise gradient", "surprise-gated", "neural long-term memory",
        "learn to memorize at test time", "learns to memorize",
        "神经长期记忆", "惊奇度梯度", "测试时记忆",
    ],
    "fast_weights": ["fast weights", "fast-weight", "hebbian plasticity", "快权重", "快速权重"],
    "delta_rule": ["gated delta", "deltanet", "delta rule", "门控三角", "delta法则", "gdn2", "gdn"],
    "selective_ssm": ["selective state space", "选择性状态空间"],
    "sparse_attn": ["native sparse attention", "hardware-aligned sparse", "原生稀疏注意力", "稀疏注意力硬件对齐"],
    "kv_compress": [
        "kv cache compression", "kv cache eviction", "kv-cache compression",
        "键值缓存压缩", "kv缓存压缩", "kv缓存驱逐", "2-bit kv",
    ],
    "latent_thought": [
        "continuous latent space", "continuous thought", "latent reasoning",
        "recurrent depth", "looped transformer", "潜空间推理", "隐空间推理", "连续思维链", "循环深度",
    ],
    "byte_latent": [
        "byte latent transformer", "patches scale better than tokens",
        "dynamic byte", "unigram tokenizer", "字节潜变量", "动态字节分块",
    ],
    "muon_ortho": [
        "newton-schulz", "newton–schulz", "orthogonalize momentum", "matrix orthogonalization",
        "muon optimizer", "矩阵正交化", "牛顿-舒尔茨", "牛顿舒尔茨", "正交化动量",
    ],
    "shampoo_soap": [
        "kronecker-factored", "shampoo", "preconditioned optimizer",
        "二阶预条件", "kronecker分解",
    ],
    "mup_transfer": [
        "maximal update parametrization", "maximal update parameterization",
        "zero-shot hyperparameter transfer", "最大更新参数化", "超参数零样本迁移",
    ],
    "rlvr": [
        "verifiable reward", "verifiable rewards", "verifiable reference-based", "reward chain",
        "rule-based reward", "可验证奖励", "可验证参考奖励", "长程奖励链",
    ],
    "grpo_clip": [
        "decoupled clipping", "decoupling clipping", "clip-higher", "dynamic sampling policy",
        "group relative policy", "entropy collapse",
        "组相对策略优化", "群组相对策略优化", "解耦裁剪", "去耦裁剪", "动态采样策略", "熵坍缩",
    ],
    "r1_zero_emergent": [
        "emergent self-reflection", "aha moment", "incentivizing reasoning capability",
        "顿悟时刻", "纯强化学习涌现", "自发反思",
    ],
    "plasticity_loss": [
        "loss of plasticity", "continual backprop", "dormant neuron",
        "active forgetting", "可塑性丧失", "持续反向传播", "休眠神经元", "主动遗忘",
    ],
    "self_evolving_agent": [
        "open-ended evolution", "self-improving agent", "self-rewriting",
        "darwin godel", "darwin gödel", "自进化智能体", "开放式演化", "达尔文哥德尔", "自我改写代码",
    ],
    "world_sim": [
        "generative interactive environment", "latent action",
        "imagination rollout", "生成式交互环境", "潜动作空间",
    ],
    "jepa_pred": [
        "joint-embedding predictive", "jepa", "representation prediction",
        "联合嵌入预测", "表征空间预测",
    ],
    "speculative_decode": [
        "speculative decoding", "draft model", "推测解码", "投机采样", "投机解码",
    ],
    "formal_lean": [
        "lean 4", "lean4", "formal theorem proving", "formal verification",
        "autoformalization", "形式化验证", "形式化定理证明", "自动形式化",
    ],
    "residual_hyper": [
        "hyper-connections", "transformer residual connection", "supercharging transformer residual",
        "超连接", "残差连接扩展", "多流残差",
    ],
    "board_world_repr": [
        "emergent world representation", "othello", "board game",
        "涌现世界表征", "棋盘世界模型",
    ],
}

# Mutually exclusive focal subjects when titles follow identical templates
# (e.g. "On the Convergence of Adam..." vs "On the Convergence of Lion...")
EXCLUSIVE_METHOD_GROUPS: list[set[str]] = [
    {"adam", "adamw", "lion", "adagrad", "rmsprop", "sophia"},
    {"ppo", "dpo", "kto", "orpo", "simpo"},
    {"lean", "lean4", "coq", "isabelle", "livecodebench", "swe-bench"},
]

STOPWORDS_SEMANTIC = {
    "a", "about", "above", "across", "after", "all", "also", "am", "among", "an",
    "and", "anonymous", "any", "approach", "approaches", "are", "around", "as", "at",
    "based", "be", "because", "been", "before", "being", "between", "beyond", "both",
    "but", "by", "can", "data", "deep", "different", "do", "does", "during", "each",
    "effective", "efficient", "enable", "enables", "enabling", "evaluation",
    "existing", "experiments", "explore", "exploring", "first", "for", "framework",
    "from", "further", "general", "generation", "given", "has", "have", "high",
    "how", "however", "improve", "improved", "improving", "in", "into", "introduce",
    "introducing", "is", "it", "its", "large", "language", "learning", "method",
    "methods", "model", "modeling", "models", "modern", "more", "most", "much",
    "new", "novel", "of", "on", "one", "only", "open", "or", "other", "our", "out",
    "over", "paper", "performance", "present", "propose", "proposed", "provide",
    "recent", "research", "results", "scale", "scaling", "show", "significant",
    "simple", "single", "small", "so", "some", "source", "standard", "state",
    "study", "submission", "such", "system", "systems", "task", "tasks", "than",
    "that", "the", "their", "them", "then", "there", "these", "they", "this",
    "through", "time", "to", "toward", "towards", "train", "trained", "training",
    "two", "under", "understanding", "up", "use", "used", "using", "via", "we",
    "well", "what", "when", "where", "which", "while", "with", "within", "without",
    "work",
}

AUTHOR_SURNAME_TOKEN_RE = re.compile(r"[a-zA-Z]{2,}")
WORD_RE = re.compile(r"(?:[a-z]{2,}|[a-z]*\d+[a-z]*)")
CJK_CHUNK_RE = re.compile(r"[\u4e00-\u9fff]{2,}")


def _normalize_text(text: str) -> str:
    if not text:
        return ""
    s = text.replace("μ", "mu").replace("µ", "mu").replace("Δ", "delta").replace("δ", "delta")
    s = unicodedata.normalize("NFKD", s)
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    for pat, repl in EXPANDED_ACRONYM_RULES:
        s = pat.sub(repl, s)
    return s.lower()


def _stem_token(w: str) -> str:
    if len(w) > 6 and w.endswith("ing"):
        return w[:-3]
    if len(w) > 6 and w.endswith("tion"):
        return w[:-4]
    if len(w) > 5 and w.endswith("ed"):
        return w[:-2]
    if len(w) > 5 and w.endswith("es") and not w.endswith("ses"):
        return w[:-2]
    if len(w) > 4 and w.endswith("s") and not w.endswith(("ss", "us", "is")):
        return w[:-1]
    return w


def extract_bilingual_concepts(text: str | None) -> set[str]:
    if not text:
        return set()
    low = text.lower()
    norm = _normalize_text(text)
    found: set[str] = set()
    for cid, phrases in BILINGUAL_CONCEPT_LEXICON.items():
        for ph in phrases:
            if ph in low or ph in norm:
                found.add(cid)
                break
    return found


def has_conflicting_exclusive_methods(title_a: str, title_b: str) -> bool:
    toks_a = set(WORD_RE.findall(_normalize_text(title_a)))
    toks_b = set(WORD_RE.findall(_normalize_text(title_b)))
    for grp in EXCLUSIVE_METHOD_GROUPS:
        ha = toks_a & grp
        hb = toks_b & grp
        if ha and hb and ha != hb:
            return True
    return False


def extract_author_surnames(authors: str | None) -> list[str]:
    if not authors:
        return []
    low = authors.lower()
    if "anonymous" in low or "unknown" in low:
        return []
    surnames: list[str] = []
    for part in re.split(r"[,;&]|\band\b", authors):
        cleaned = re.sub(r"\bet\s+al\.?$", "", part, flags=re.IGNORECASE).strip()
        toks = AUTHOR_SURNAME_TOKEN_RE.findall(cleaned.lower())
        if toks:
            sur = toks[-1]
            if len(sur) >= 2 and sur not in {"ai", "team", "lab", "group", "research", "inc"}:
                if sur not in surnames:
                    surnames.append(sur)
    return surnames


def is_anonymous_or_missing_authors(authors: str | None) -> bool:
    return len(extract_author_surnames(authors)) == 0


def authors_compatible_and_overlapping(authors_a: str | None, authors_b: str | None) -> tuple[bool, int]:
    sur_a = extract_author_surnames(authors_a)
    sur_b = extract_author_surnames(authors_b)
    if not sur_a or not sur_b:
        return False, 0
    shared = set(sur_a) & set(sur_b)
    if sur_a[0] == sur_b[0]:
        return True, len(shared)
    if len(shared) >= 2:
        return True, len(shared)
    if len(shared) == 1 and (sur_a[0] in sur_b[:2] or sur_b[0] in sur_a[:2]):
        return True, 1
    return False, len(shared)


def build_feature_counts(title: str | None, summary_text: str | None = "", *, title_weight: int = 2) -> Counter[str]:
    """
    Build unified sparse feature counts combining:
      - Bilingual AI concept projections (`c:<cid>`)
      - Stemmed technical English unigrams & adjacent bigrams (title weighted 2x)
      - Informative Chinese character 2/3-grams
    """
    counts: Counter[str] = Counter()
    t_str = title or ""
    s_str = summary_text or ""
    combined = f"{t_str}\n{s_str}".strip()
    if not combined:
        return counts

    for cid in extract_bilingual_concepts(combined):
        counts[f"c:{cid}"] += 3

    for segment, weight in ((t_str, title_weight), (s_str, 1)):
        if not segment:
            continue
        norm = _normalize_text(segment)
        en_tokens = [
            _stem_token(w)
            for w in WORD_RE.findall(norm)
            if w not in STOPWORDS_SEMANTIC and (len(w) >= 3 or w in {"rl", "kv", "mu"})
        ]
        en_tokens = [t for t in en_tokens if t not in STOPWORDS_SEMANTIC and len(t) >= 2]
        for tok in en_tokens:
            counts[tok] += weight
        for i in range(len(en_tokens) - 1):
            counts[f"bg:{en_tokens[i]}_{en_tokens[i + 1]}"] += 1

    CJK_GENERIC = {
        "研究", "模型", "方法", "提出", "通过", "基于", "实现", "训练", "推理", "学习",
        "网络", "实验", "性能", "架构", "系统", "算法", "问题", "机制", "方向", "探索",
        "优化", "能力", "智能", "大模型", "语言模型", "深度学习", "强化学习", "注意力",
        "本文", "分析", "详细", "出发", "如何", "其中", "我们",
    }
    for chunk in CJK_CHUNK_RE.findall(combined):
        for n in (2, 3):
            if len(chunk) >= n:
                for idx in range(len(chunk) - n + 1):
                    gram = chunk[idx : idx + n]
                    if gram not in CJK_GENERIC:
                        counts[f"zh:{gram}"] += 1

    return counts


class CorpusSemanticIndex:
    """
    O(N) Inverted-Feature Sparse BM25/TF-IDF Semantic Retrieval Index.
    Supports sub-millisecond top-K cosine + concept-coverage retrieval over thousands of papers.
    """

    def __init__(self, doc_counters: list[Counter[str]], *, max_terms_per_doc: int = 28) -> None:
        self.num_docs = max(1, len(doc_counters))
        self.max_terms_per_doc = max_terms_per_doc

        df: Counter[str] = Counter()
        for c in doc_counters:
            for feat in c.keys():
                df[feat] += 1

        self.idf: dict[str, float] = {}
        for feat, freq in df.items():
            base = math.log((self.num_docs + 1.5) / (freq + 0.5)) + 1.0
            if feat.startswith("c:"):
                base *= 1.45
            self.idf[feat] = base

        self.vectors: list[dict[str, float]] = []
        self.inverted: dict[str, list[tuple[int, float]]] = defaultdict(list)

        for doc_idx, counter in enumerate(doc_counters):
            vec = self._encode_counter(counter, max_terms=max_terms_per_doc)
            self.vectors.append(vec)
            for feat, w in vec.items():
                if len(self.inverted[feat]) < 120 or feat.startswith("c:"):
                    self.inverted[feat].append((doc_idx, w))

    def _encode_counter(self, counter: Counter[str], *, max_terms: int = 28) -> dict[str, float]:
        if not counter:
            return {}
        default_idf = math.log(self.num_docs + 1.5) + 1.0
        raw_weights: list[tuple[float, str]] = []
        for feat, tf in counter.items():
            if tf <= 0:
                continue
            idf_val = self.idf.get(feat, default_idf * (1.35 if feat.startswith("c:") else 1.0))
            w = (1.0 + math.log(tf)) * idf_val
            raw_weights.append((w, feat))

        if len(raw_weights) > max_terms:
            raw_weights.sort(reverse=True)
            raw_weights = raw_weights[:max_terms]

        norm_sq = sum(w * w for w, _ in raw_weights)
        if norm_sq <= 1e-12:
            return {}
        inv_norm = 1.0 / math.sqrt(norm_sq)
        return {feat: w * inv_norm for w, feat in raw_weights}

    def vectorize_text(self, title: str, summary_text: str = "", *, max_terms: int = 24) -> dict[str, float]:
        return self._encode_counter(build_feature_counts(title, summary_text), max_terms=max_terms)

    @staticmethod
    def cosine(vec_a: dict[str, float], vec_b: dict[str, float]) -> float:
        if not vec_a or not vec_b:
            return 0.0
        if len(vec_a) > len(vec_b):
            vec_a, vec_b = vec_b, vec_a
        dot = 0.0
        for k, va in vec_a.items():
            vb = vec_b.get(k)
            if vb is not None:
                dot += va * vb
        return dot

    @staticmethod
    def query_coverage(query_vec: dict[str, float], doc_vec: dict[str, float]) -> float:
        """Fraction of query weight mass explained by `doc_vec` (asymmetric containment for short blogs)."""
        if not query_vec or not doc_vec:
            return 0.0
        total_q = sum(query_vec.values())
        if total_q <= 1e-12:
            return 0.0
        hit_q = sum(w for k, w in query_vec.items() if k in doc_vec)
        return hit_q / total_q

    def top_k_similar(
        self,
        query_vec: dict[str, float],
        *,
        k: int = 5,
        min_score: float = 0.30,
        exclude_idx: int | None = None,
    ) -> list[tuple[int, float]]:
        if not query_vec:
            return []
        scores: dict[int, float] = defaultdict(float)
        for feat, qw in query_vec.items():
            for doc_idx, dw in self.inverted.get(feat, ()):
                if doc_idx != exclude_idx:
                    scores[doc_idx] += qw * dw

        ranked = [
            (doc_idx, sc)
            for doc_idx, sc in scores.items()
            if sc >= min_score
        ]
        ranked.sort(key=lambda item: -item[1])
        return ranked[:k]


def _unbiased_pair_cosine(ca: Counter[str], cb: Counter[str]) -> float:
    """Sublinear-TF cosine without 2-doc DF self-penalization (boosts shared c:* concepts 1.45x)."""
    if not ca or not cb:
        return 0.0

    def _to_vec(c: Counter[str]) -> dict[str, float]:
        raw = {
            k: (1.0 + math.log(tf)) * (1.45 if k.startswith("c:") else 1.0)
            for k, tf in c.items()
            if tf > 0
        }
        nsq = sum(v * v for v in raw.values())
        if nsq <= 1e-12:
            return {}
        inv = 1.0 / math.sqrt(nsq)
        return {k: v * inv for k, v in raw.items()}

    return CorpusSemanticIndex.cosine(_to_vec(ca), _to_vec(cb))


def pairwise_semantic_paper_match(
    title_a: str,
    summary_a: str,
    authors_a: str,
    title_b: str,
    summary_b: str,
    authors_b: str,
    *,
    precomputed_cosine: float | None = None,
) -> tuple[bool, float]:
    """
    Stage 4 High-Recall Semantic Verifier for paper pairs that did not match lexically on title
    (e.g. anonymous OpenReview submission renamed to 'Titans', or co-authors renaming a GRPO draft to 'DAPO').
    Returns `(is_same_work, similarity_score)`.
    """
    from ai_deep_research.entity_resolution import _structural_series_markers

    if has_conflicting_exclusive_methods(title_a, title_b):
        return False, 0.0

    nums_a, rom_a = _structural_series_markers(title_a)
    nums_b, rom_b = _structural_series_markers(title_b)
    if nums_a != nums_b or rom_a != rom_b:
        return False, 0.0

    author_match, shared_surnames = authors_compatible_and_overlapping(authors_a, authors_b)
    anon_either = is_anonymous_or_missing_authors(authors_a) or is_anonymous_or_missing_authors(authors_b)

    if not author_match and not anon_either:
        return False, 0.0

    has_abstracts = len((summary_a or "").strip()) >= 80 and len((summary_b or "").strip()) >= 80
    if not has_abstracts and not author_match:
        return False, 0.0

    c_full_a = build_feature_counts(title_a, summary_a)
    c_full_b = build_feature_counts(title_b, summary_b)
    pair_cos = _unbiased_pair_cosine(c_full_a, c_full_b)
    eff_cos = max(pair_cos, precomputed_cosine or 0.0)

    shared_concepts = extract_bilingual_concepts(f"{title_a} {summary_a}") & extract_bilingual_concepts(
        f"{title_b} {summary_b}"
    )

    abs_cos = 0.0
    if has_abstracts:
        abs_cos = _unbiased_pair_cosine(
            build_feature_counts("", summary_a),
            build_feature_counts("", summary_b),
        )

    # Optional Dense Vertex/Gemini Embedding boost when credentials are configured
    if llm_client.is_vertex_ready and has_abstracts:
        vecs = llm_client.embed_texts(
            [f"{title_a}\n{summary_a[:1200]}", f"{title_b}\n{summary_b[:1200]}"]
        )
        if vecs and len(vecs) == 2:
            dot = sum(x * y for x, y in zip(vecs[0], vecs[1]))
            na = math.sqrt(sum(x * x for x in vecs[0]))
            nb = math.sqrt(sum(x * x for x in vecs[1]))
            dense_sim = dot / max(1e-12, na * nb)
            if dense_sim >= 0.90:
                return True, dense_sim

    non_concept_overlap = {t for t in (set(c_full_a.keys()) & set(c_full_b.keys())) if not t.startswith("c:")}

    # Path 1: Same co-authors + strong abstract/mechanism overlap (e.g. GRPO draft -> DAPO, Coconut rename)
    if author_match and has_abstracts:
        if (abs_cos >= 0.34 or eff_cos >= 0.36) and (
            len(shared_concepts) >= 1
            or abs_cos >= 0.45
            or (shared_surnames >= 2 and len(non_concept_overlap) >= 6 and eff_cos >= 0.38)
        ):
            if len(non_concept_overlap) >= 4 or (
                shared_surnames >= 2 and len(shared_concepts) >= 1 and eff_cos >= 0.38 and len(non_concept_overlap) >= 3
            ):
                return True, max(eff_cos, abs_cos)

    # Path 2: Same co-authors + heavy subtitle rewrite (even when abstracts are short/missing)
    if author_match and not has_abstracts:
        if eff_cos >= 0.46 and shared_surnames >= 1:
            return True, eff_cos

    # Path 3: Anonymous OpenReview submission <-> Camera-ready Preprint
    if anon_either and has_abstracts:
        if (abs_cos >= 0.36 or eff_cos >= 0.38) and len(shared_concepts) >= 1 and len(non_concept_overlap) >= 4:
            return True, max(eff_cos, abs_cos)
        if abs_cos >= 0.54 and len(non_concept_overlap) >= 6:
            return True, abs_cos

    return False, eff_cos
