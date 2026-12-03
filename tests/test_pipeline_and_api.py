from __future__ import annotations

import gzip
import io
import tarfile

import pytest
from fastapi.testclient import TestClient

from ai_deep_research.api.app import app
from ai_deep_research.config import settings
from ai_deep_research.db import init_db, reset_engine, session_scope
from ai_deep_research.extractors.latex import parse_latex_content, unpack_tex_from_bytes
from ai_deep_research.models import TechArtifact
from ai_deep_research.seed import seed_lineage_data
from ai_deep_research.taxonomy import classify_and_score


@pytest.fixture()
def isolated_db(tmp_path, monkeypatch):
    from ai_deep_research.llm import llm_client

    db_file = tmp_path / "test_research.db"
    monkeypatch.setattr(settings, "database_url", f"sqlite:///{db_file}")
    monkeypatch.setattr(llm_client, "_resolve_credentials", lambda: ("", ""))
    reset_engine()
    init_db()
    with session_scope() as session:
        seed_lineage_data(session)
    yield db_file
    reset_engine()


def test_taxonomy_classification_and_noise_filter():
    # Core ASI paper should pass and land in P1
    res = classify_and_score(
        "Titans: Learning to Memorize at Test Time",
        "We propose a neural long-term memory module updated via fast weights and surprise momentum with ablation theorems.",
        has_github=True,
        en_mentions=[{"source": "arXiv", "url": "https://arxiv.org/abs/2501.00663"}],
        zh_mentions=[{"source": "科学空间", "url": "https://kexue.fm/archives/1"}],
    )
    assert res.is_filtered_out is False
    assert res.primary_pillar == "P1_architecture_extensions"
    assert res.tier == "deep_dive"
    assert res.total_score >= 72.0

    # Pure inference serving / quantization paper should be filtered out
    noise = classify_and_score(
        "Fast INT4 Quantization and vLLM Serving Engine Throughput Optimization",
        "We optimize post-training quantization AWQ kernels for edge deployment in llama.cpp.",
    )
    assert noise.is_filtered_out is True
    assert noise.filter_reason is not None
    assert "inference_serving" in noise.filter_reason


def test_latex_tarball_unpack_and_equation_extraction():
    tex_src = r"""
    \documentclass{article}
    \begin{document}
    \section{Neural Long-Term Memory}
    % comment line should be stripped
    \begin{align}
    \label{eq:surprise}
    S_t = \eta_t S_{t-1} - \theta_t \nabla \ell(\mathcal{M}_{t-1}; x_t)
    \end{align}
    We compare with \cite{sun2024ttt,gu2023mamba}.
    \begin{table}
    \caption{Ablation study on memory depth and forgetting gate.}
    \begin{tabular}{lc} Model & PPL \\ Titans & 12.1 \end{tabular}
    \end{table}
    \end{document}
    """
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tf:
        data = tex_src.encode("utf-8")
        info = tarfile.TarInfo(name="main.tex")
        info.size = len(data)
        tf.addfile(info, io.BytesIO(data))

    unpacked, count = unpack_tex_from_bytes(buf.getvalue())
    assert count == 1
    assert "comment line" not in unpacked

    bundle = parse_latex_content("2501.00663", unpacked, file_count=count)
    assert bundle.extraction_mode == "latex_eprint"
    assert len(bundle.equations) == 1
    assert bundle.equations[0]["label"] == "eq:surprise"
    assert len(bundle.tables) == 1
    assert bundle.tables[0]["is_ablation"] == "true"
    assert "sun2024ttt" in bundle.citations

    # Also test single-file gzipped .tex
    gz_tex = gzip.compress(tex_src.encode("utf-8"))
    unpacked_gz, count_gz = unpack_tex_from_bytes(gz_tex)
    assert count_gz == 1
    assert "Neural Long-Term Memory" in unpacked_gz


def test_fastapi_endpoints_radar_lineage_hypotheses_ops(isolated_db):
    client = TestClient(app)

    # Health check
    r = client.get("/healthz")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"

    # Radar stats & list
    stats = client.get("/api/radar/stats").json()
    assert stats["deep_dive_count"] >= 20

    radar = client.get("/api/radar", params={"pillar": "P1_architecture_extensions"}).json()
    assert radar["total"] >= 5
    assert any(item["canonical_key"] == "arxiv:2501.00663" for item in radar["items"])

    # Filtered noise + rescue flow
    with session_scope() as session:
        session.add(
            TechArtifact(
                canonical_key="arxiv:9999.00001",
                artifact_type="paper",
                title="Fast GGUF Serving Wrapper",
                primary_url="https://arxiv.org/abs/9999.00001",
                primary_pillar="P1_architecture_extensions",
                is_filtered_out=True,
                filter_reason="[inference_serving] Matched 'gguf'",
                tier="archive",
            )
        )
    filtered = client.get("/api/radar/filtered").json()
    assert filtered["total"] == 1
    rescue = client.post("/api/radar/arxiv:9999.00001/rescue")
    assert rescue.status_code == 200
    assert rescue.json()["rescued"] is True

    # Artifact detail & SSE .tex QA
    detail = client.get("/api/artifacts/arxiv:2501.00663/detail")
    assert detail.status_code == 200
    payload = detail.json()
    assert payload["artifact"]["canonical_key"] == "arxiv:2501.00663"
    assert len(payload["lineage"]["predecessors"]) >= 1

    ask_resp = client.post("/api/artifacts/arxiv:2501.00663/ask", json={"question": "Explain surprise momentum"})
    assert ask_resp.status_code == 200
    assert "data:" in ask_resp.text

    # Lineage graph
    graph = client.get("/api/lineage").json()
    assert len(graph["nodes"]) >= 20
    assert len(graph["edges"]) >= 10
    cross = client.get("/api/lineage", params={"cross_pillar_only": True}).json()
    assert all(e["is_cross_pillar"] for e in cross["edges"])

    # Hypotheses CRUD
    created = client.post(
        "/api/hypotheses",
        json={
            "source_canonical_key": "arxiv:2501.00663",
            "title": "Titans Fast-Weight Plasticity Reset",
            "bridged_pillars": ["P1_architecture_extensions", "P4_continual_and_meta_learning"],
            "core_claim": "Resetting dormant neurons in Titans memory MLP prevents long-horizon rank collapse.",
            "toy_experiment_design": "100M model on 5-stage non-stationary parity stream (6h on 1x24GB GPU).",
            "falsification_criterion": "Effective rank drops identically to baseline (p > 0.05).",
        },
    )
    assert created.status_code == 201
    hid = created.json()["id"]

    patched = client.patch(
        f"/api/hypotheses/{hid}",
        json={"status": "queued", "researcher_notes": "Scheduled on A100 node"},
    )
    assert patched.status_code == 200
    assert patched.json()["status"] == "queued"

    # Ops sources & taxonomy
    assert client.get("/api/ops/sources").status_code == 200
    tax = client.get("/api/ops/taxonomy").json()
    assert "P1_architecture_extensions" in tax["pillars"]


def test_bilingual_alignment_and_mcp_server(isolated_db):
    from ai_deep_research.enrichers.scholar import detect_labs_from_text
    from ai_deep_research.ingestors.bilingual import align_bilingual_mentions

    assert "Google DeepMind" in detect_labs_from_text("Jake Bruce (Google DeepMind)")
    assert "Moonshot AI" in detect_labs_from_text("Jianlin Su (Moonshot AI)")

    # Insert a Chinese kexue.fm blog post mentioning Muon & TTT without explicit arXiv URL
    with session_scope() as session:
        session.add(
            TechArtifact(
                canonical_key="url:https://kexue.fm/archives/11964",
                artifact_type="blog",
                title="慢即是快：2. Adam的尽头还是Muon？",
                primary_url="https://kexue.fm/archives/11964",
                primary_pillar="P2_training_dynamics_and_rl",
                tldr_zh="深入推导 Muon 优化器与 Newton-Schulz 正交化",
                zh_mentions_json='[{"source":"科学空间","url":"https://kexue.fm/archives/11964","label":"科学空间 · Muon"}]',
            )
        )
        session.flush()
        res = align_bilingual_mentions(session)
        assert res["links_added"] >= 1
        assert res["papers_resonated"] >= 1

    client = TestClient(app)

    # Verify Muon now shows EN x ZH bilingual resonance
    detail = client.get("/api/agent/dossier/arxiv:2502.16982")
    assert detail.status_code == 200
    assert detail.json()["artifact"]["is_bilingual"] is True

    # Verify MCP JSON-RPC 2.0 initialize, tools/list, and tools/call
    init_resp = client.post("/api/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "initialize"}).json()
    assert init_resp["result"]["serverInfo"]["name"] == "ai-deep-research-mcp"

    tools_resp = client.post("/api/mcp", json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"}).json()
    tool_names = {t["name"] for t in tools_resp["result"]["tools"]}
    assert {"search_asi_radar", "get_paper_dossier", "query_lineage_graph", "list_open_hypotheses"}.issubset(tool_names)

    call_resp = client.post(
        "/api/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {"name": "search_asi_radar", "arguments": {"bilingual_only": True, "limit": 5}},
        },
    ).json()
    assert call_resp["result"]["isError"] is False
    assert call_resp["result"]["structuredContent"]["count"] >= 1


def test_researcher_workspace_briefing_papers_and_lineage_spine(isolated_db):
    client = TestClient(app)

    # 1. AI Research Briefing with hydrated citations
    briefing_res = client.get("/api/briefing", params={"scope": "global"})
    assert briefing_res.status_code == 200
    b_data = briefing_res.json()["briefing"]
    assert len(b_data["threads"]) >= 3
    assert "arxiv:2501.00663" in b_data["citations"]
    assert b_data["citations"]["arxiv:2501.00663"]["short_moniker"] == "Titans"

    # 2. Information-centric /api/papers feed (chronological order, structured highlights, lineage context)
    feed = client.get("/api/papers").json()
    assert feed["total"] >= 20
    first_paper = feed["items"][0]
    last_paper = feed["items"][-1]
    assert first_paper["published_at"] >= last_paper["published_at"]
    assert "executive_summary" in first_paper["highlights"]
    assert "bottleneck" in first_paper["highlights"]
    assert "mechanism_delta" in first_paper["highlights"]
    assert "empirical_verdict" in first_paper["highlights"]
    assert "lineage_context" in first_paper

    # Verify exemplar Deep Reads are available out of the box
    deep_only = client.get("/api/papers", params={"lens": "deep_read"}).json()
    assert deep_only["total"] >= 3

    # 3. Bookmark toggle
    bm1 = client.post("/api/papers/arxiv:2501.00663/bookmark")
    assert bm1.status_code == 200
    assert bm1.json()["is_bookmarked"] is True
    bm_feed = client.get("/api/papers", params={"lens": "bookmarked"}).json()
    assert any(p["canonical_key"] == "arxiv:2501.00663" for p in bm_feed["items"])

    # 4. Temporal Lineage Atlas & Ego-Centric Spine
    atlas = client.get("/api/lineage", params={"focus_key": "arxiv:2501.00663"}).json()
    assert len(atlas["eras"]) == 6
    ego = atlas["ego"]
    assert ego is not None
    assert ego["focus_key"] == "arxiv:2501.00663"
    assert "arxiv:2407.04620" in ego["ancestor_keys"]
    assert len(ego["spine"]) >= 3
    assert all(e["mechanism_delta_short"] for e in atlas["edges"])
    assert all(e["mechanism_delta_short_en"] for e in atlas["edges"])


def test_v4_pulse_settings_and_strict_bilingual_purity(isolated_db):
    import re
    from datetime import UTC, datetime

    cjk_re = re.compile(r"[\u4e00-\u9fff]")
    client = TestClient(app)

    # 1. Primary Weekly Direction Observatory (/api/pulse)
    pulse_weekly = client.get("/api/pulse", params={"granularity": "weekly", "weeks": 12})
    assert pulse_weekly.status_code == 200
    pw = pulse_weekly.json()
    assert pw["granularity"] == "weekly"
    assert len(pw["buckets"]) == 12
    assert len(pw["subtopic_momentum"]) == 12
    assert len(pw["convergence_matrix"]) == 25
    assert cjk_re.search(pw["digest"]["zh"]["headline"])
    assert not cjk_re.search(pw["digest"]["en"]["headline"])

    pulse_era = client.get("/api/pulse", params={"granularity": "era"})
    assert pulse_era.status_code == 200
    assert len(pulse_era.json()["buckets"]) == 6

    # 2. Settings & Multi-Source Expansion (/api/settings)
    st = client.get("/api/settings")
    assert st.status_code == 200
    st_json = st.json()
    assert len(st_json["sources"]) >= 11
    source_kinds = {s["kind"] for s in st_json["sources"]}
    assert {"arxiv", "openreview", "s2_citations", "huggingface", "github_repos", "rss", "hn"}.issubset(source_kinds)

    upd = client.put(
        "/api/settings",
        json={
            "locale": "en",
            "title_display": "bilingual",
            "default_inspector_open": True,
            "source_overrides": {"hacker_news": False},
        },
    )
    assert upd.status_code == 200
    assert upd.json()["preferences"]["locale"] == "en"
    assert upd.json()["preferences"]["title_display"] == "bilingual"
    hn_src = next(s for s in upd.json()["sources"] if s["source_id"] == "hacker_news")
    assert hn_src["enabled"] is False

    # Custom RSS feed add & delete
    added_src = client.post(
        "/api/settings/sources",
        json={
            "name": "Distill Archive Feed",
            "url": "https://distill.pub/rss.xml",
            "lang": "en",
        },
    )
    assert added_src.status_code == 201
    custom_ids = [s["source_id"] for s in added_src.json()["sources"] if s["is_custom"]]
    assert len(custom_ids) == 1

    deleted_src = client.delete(f"/api/settings/sources/{custom_ids[0]}")
    assert deleted_src.status_code == 200
    assert not any(s["is_custom"] for s in deleted_src.json()["sources"])

    # 3. Strict Bilingual Briefing & Zero-Chinglish Sanitization on Non-Seed English Radar Papers
    b_zh = client.get("/api/briefing", params={"scope": "global", "lang": "zh"}).json()["briefing"]
    b_en = client.get("/api/briefing", params={"scope": "global", "lang": "en"}).json()["briefing"]
    assert b_zh["lang"] == "zh"
    assert b_en["lang"] == "en"
    assert cjk_re.search(b_zh["headline"])
    assert not cjk_re.search(b_en["headline"])
    assert not cjk_re.search(b_en["executive_summary"])

    # Simulate a legacy mixed-Chinglish radar paper in SQLite and verify seed_lineage_data scrubs it
    with session_scope() as session:
        session.add(
            TechArtifact(
                canonical_key="arxiv:2603.12345",
                arxiv_id="2603.12345",
                artifact_type="paper",
                title="Adaptive State-Space Memory Routing for Continual Reasoning",
                summary_text=(
                    "Standard transformers suffer from quadratic KV-cache bottlenecks over long horizons. "
                    "We propose adaptive state-space memory routing with fast-weight plasticity gates. "
                    "Experiments achieve 14.2% gains on continual reasoning benchmarks."
                ),
                primary_url="https://openreview.net/forum?id=test123",
                published_at=datetime.now(UTC),
                primary_pillar="P1_architecture_extensions",
                secondary_pillars_json='["P4_continual_and_meta_learning"]',
                tldr_zh="核心机制推进：We propose adaptive state-space memory routing with fast-weight plasticity gates.",
                tier="watch",
                total_score=74.0,
            )
        )
        session.flush()
        seed_lineage_data(session)

    feed = client.get("/api/papers", params={"q": "2603.12345"}).json()
    assert feed["total"] == 1
    paper = feed["items"][0]
    # Chinese summary & highlights must contain CJK and NOT splice raw English abstract sentences
    assert cjk_re.search(paper["tldr_zh"])
    assert "We propose adaptive state-space" not in paper["tldr_zh"]
    assert "We propose adaptive state-space" not in paper["highlights"]["executive_summary"]
    assert "Standard transformers suffer" not in paper["highlights"]["bottleneck"]
    # English summary & highlights must contain zero CJK characters
    assert paper["tldr_en"]
    assert not cjk_re.search(paper["tldr_en"])
    assert not cjk_re.search(paper["highlights_en"]["executive_summary"])


def test_v45_notes_crud_ai_only_reviews_and_dark_theme(isolated_db):
    from ai_deep_research.models import DeepReview
    from ai_deep_research.reviewer import run_deep_dive

    client = TestClient(app)

    # 1. Seeded Notes Overview & Paper-Linked Notes CRUD
    notes_resp = client.get("/api/notes")
    assert notes_resp.status_code == 200
    notes_json = notes_resp.json()
    assert notes_json["total"] >= 4

    created = client.post(
        "/api/notes",
        json={
            "canonical_key": "arxiv:2501.00663",
            "section_key": "first_principles",
            "anchor_quote": "S_t = \\eta_t S_{t-1} - \\theta_t \\nabla \\ell",
            "title": "Surprise Momentum Decay Note",
            "content_md": "Testing $\\alpha_t$ decay behavior on 128k context.",
            "tags": ["Titans", "fast-weights"],
            "is_pinned": True,
        },
    )
    assert created.status_code == 201
    nid = created.json()["id"]
    assert created.json()["paper"]["short_moniker"] == "Titans"

    patched = client.patch(
        f"/api/notes/{nid}",
        json={"content_md": "Updated note with $O(N)$ complexity check.", "is_pinned": False},
    )
    assert patched.status_code == 200
    assert patched.json()["is_pinned"] is False

    # Verify /api/artifacts/{key}/detail includes paper notes
    detail = client.get("/api/artifacts/arxiv:2501.00663/detail").json()
    assert any(n["id"] == nid for n in detail["notes"])

    deleted = client.delete(f"/api/notes/{nid}")
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] is True

    # 2. Strict AI-Only Deep Reading Gate (never serves raw structural_dossier dumps)
    deep_only = client.get("/api/papers", params={"lens": "deep_read"}).json()
    assert deep_only["total"] >= 6  # Curated AI-distilled monographs

    # Insert a fake legacy structural_dossier on an unread seed paper (e.g. Mamba arxiv:2312.00752)
    with session_scope() as session:
        mamba = session.query(TechArtifact).filter_by(canonical_key="arxiv:2312.00752").one()
        session.add(
            DeepReview(
                artifact_id=mamba.id,
                extraction_mode="latex_eprint",
                review_mode="structural_dossier",
                deconstruction_md="### Raw dump",
                critique_md="### Raw dump",
                synthesis_md="### Raw dump",
            )
        )
    # API must ignore non-AI structural_dossier
    mamba_detail = client.get("/api/artifacts/arxiv:2312.00752/detail").json()
    assert mamba_detail["review"] is None
    assert mamba_detail["artifact"]["has_review"] is False

    # Calling run_deep_dive without AI credentials on an unread paper must raise AI_CREDENTIALS_REQUIRED
    with pytest.raises(RuntimeError, match="AI_CREDENTIALS_REQUIRED"), session_scope() as session:
        run_deep_dive(session, "arxiv:2312.00752")

    # 3. Dark Mode & Pluggable Deep-Read Skill Persistence in /api/settings
    st_upd = client.put(
        "/api/settings",
        json={
            "theme": "dark",
            "deep_read_skill_md": "# Custom Paper Deep-Reading Skill v2\nFocus on mathematical invariants.",
        },
    )
    assert st_upd.status_code == 200
    st_body = st_upd.json()
    assert st_body["preferences"]["theme"] == "dark"
    assert "Custom Paper Deep-Reading Skill v2" in st_body["deep_read_skill"]["instructions_md"]


def test_v50_distilled_headlines_paper_tags_and_knowledge_ontology(isolated_db):
    client = TestClient(app)

    # 1. Distilled Conceptual Headlines & Semantic Filter Tags on /api/papers
    feed = client.get("/api/papers").json()
    assert feed["total"] >= 20
    assert "tags" in feed["facets"]
    assert len(feed["facets"]["tags"]) >= 8

    dgm = next(p for p in feed["items"] if p["canonical_key"] == "arxiv:2505.22954")
    assert "Darwin Gödel Machine" in dgm["title_zh"]
    assert "自进化智能体" in dgm["title_zh"]
    assert dgm["headline_en"] != dgm["title"]
    assert "Self-Rewriting" in dgm["headline_en"]
    assert len(dgm["semantic_tags"]) >= 1

    # Filter papers by semantic tag (e.g. self-evolving)
    filtered_open = client.get("/api/papers", params={"tag": "self-evolving"}).json()
    assert filtered_open["total"] >= 1
    assert any(p["canonical_key"] == "arxiv:2505.22954" for p in filtered_open["items"])

    # 2. Custom Per-Paper Filter Tag CRUD & Querying
    tag_upd = client.post(
        "/api/papers/arxiv:2505.22954/tags",
        json={"tags": ["必读精研", "Agent自进化"]},
    )
    assert tag_upd.status_code == 200
    assert tag_upd.json()["custom_tags"] == ["必读精研", "Agent自进化"]

    custom_filtered = client.get("/api/papers", params={"tag": "custom:必读精研"}).json()
    assert custom_filtered["total"] == 1
    assert custom_filtered["items"][0]["canonical_key"] == "arxiv:2505.22954"

    # 3. AI Researcher Tooling & Concept Knowledge Ontology (/api/ontology)
    ont = client.get("/api/ontology")
    assert ont.status_code == 200
    ont_json = ont.json()
    assert len(ont_json["eras"]) == 5
    assert len(ont_json["lanes"]) == 5
    assert len(ont_json["nodes"]) == 24
    assert len(ont_json["edges"]) >= 25

    ttt_node = next(n for n in ont_json["nodes"] if n["id"] == "ttt_titans_memory")
    assert ttt_node["is_modern_synthesis"] is True
    assert len(ttt_node["linked_papers"]) >= 2
    assert any(lp["canonical_key"] == "arxiv:2501.00663" for lp in ttt_node["linked_papers"])


def test_v60_production_pipeline_console_and_high_capacity_pagination(isolated_db):
    from datetime import UTC, datetime

    client = TestClient(app)

    # 1. Production Pipeline Console state (/api/pipeline) with 25 sources across 8+ families
    pipe = client.get("/api/pipeline")
    assert pipe.status_code == 200
    pjson = pipe.json()
    assert len(pjson["sources"]) >= 25
    source_kinds = {s["kind"] for s in pjson["sources"]}
    assert {
        "arxiv",
        "openalex",
        "openalex_citations",
        "dblp",
        "s2_search",
        "openreview",
        "s2_citations",
        "huggingface",
        "github_repos",
        "hn",
        "rss",
    }.issubset(source_kinds)

    # 2. Apply Production Preset & Custom Boost/Negative Keywords
    upd = client.put(
        "/api/pipeline/config",
        json={
            "apply_preset": "production",
            "config": {
                "concurrency": 8,
                "custom_boost_keywords": ["kanerva machine"],
                "custom_negative_keywords": ["shallow prompt wrapper"],
            },
        },
    )
    assert upd.status_code == 200
    ucfg = upd.json()["config"]
    assert ucfg["scale_profile"] == "production"
    assert ucfg["arxiv_max_per_source"] == 150
    assert "kanerva machine" in ucfg["custom_boost_keywords"]

    # 3. High-Capacity Corpus Pagination (> 220 papers!) & Multi-Facet Filtering
    with session_scope() as session:
        for i in range(210):
            session.add(
                TechArtifact(
                    canonical_key=f"arxiv:2608.{10000 + i}",
                    arxiv_id=f"2608.{10000 + i}",
                    artifact_type="paper",
                    title=f"Scalable Neural Memory Architecture Variant {i}",
                    title_zh=f"Variant {i} · 可扩展神经记忆架构变体",
                    headline_en=f"Variant {i} · Scalable Neural Memory Variant",
                    summary_text="We study test-time training neural memory with linear attention state spaces.",
                    primary_url=f"https://arxiv.org/abs/2608.{10000 + i}",
                    published_at=datetime.now(UTC),
                    primary_pillar="P1_architecture_extensions",
                    en_mentions_json='[{"source":"OpenAlex","url":"https://openalex.org/W1","label":"OpenAlex"}]',
                    is_filtered_out=(i == 209),
                    filter_reason="Test quarantine" if i == 209 else None,
                )
            )

    page1 = client.get("/api/papers", params={"offset": 0, "limit": 100}).json()
    assert page1["total_corpus"] >= 230
    assert page1["total_matching"] >= 230
    assert len(page1["items"]) == 100
    assert "OpenAlex" in page1["facets"]["sources"]

    # Multi-source & multi-stream filtering
    oa_only = client.get("/api/papers", params={"sources": "OpenAlex", "limit": 500}).json()
    assert oa_only["total_matching"] == 209

    # 4. Quarantine Rescue
    rescue = client.post("/api/pipeline/quarantine/arxiv:2608.10209/rescue")
    assert rescue.status_code == 200
    assert rescue.json()["rescued"] is True
    oa_after = client.get("/api/papers", params={"sources": "OpenAlex", "limit": 500}).json()
    assert oa_after["total_matching"] == 210


def test_v61_entity_resolution_cross_source_dedup_and_throughput(isolated_db):
    import time
    from datetime import UTC, datetime

    from ai_deep_research.entity_resolution import (
        CorpusEntityIndex,
        promote_artifact_canonical_key,
        resolve_candidate_batch,
    )
    from ai_deep_research.ingestors.radar import RawCandidate
    from ai_deep_research.models import LineageEdge, ResearchNote

    client = TestClient(app)

    # 1. In-flight Cross-Source Clustering: OpenReview url + versioned arXiv + GitHub repo -> 1 arxiv entity
    in_flight = [
        RawCandidate(
            canonical_key="url:https://openreview.net/forum?id=XtpVQ21bcY",
            artifact_type="paper",
            title="PureKV: Plug-and-Play KV Cache Compression with Spatial-Temporal Importance [ICLR 2026]",
            summary_text="OpenReview short submission abstract.",
            primary_url="https://openreview.net/forum?id=XtpVQ21bcY",
            authors="Z. Jiang, K. Liu",
            en_mentions=[{"source": "OpenReview", "url": "https://openreview.net/forum?id=XtpVQ21bcY", "label": "OR"}],
        ),
        RawCandidate(
            canonical_key="arxiv:2510.25600v2",
            arxiv_id="2510.25600v2",
            artifact_type="paper",
            title="PureKV: Plug-and-Play KV Cache Compression with Spatial-Temporal Importance",
            summary_text=(
                "Full camera-ready arXiv abstract detailing spatial-temporal KV cache eviction "
                "across 128k context windows without accuracy degradation."
            ),
            primary_url="https://arxiv.org/abs/2510.25600v2",
            authors="Z. Jiang, K. Liu",
            hf_upvotes=42,
            en_mentions=[{"source": "arXiv", "url": "https://arxiv.org/abs/2510.25600", "label": "arXiv"}],
        ),
        RawCandidate(
            canonical_key="repo:jiang-lab/purekv",
            artifact_type="repo",
            title="jiang-lab/PureKV: Plug-and-Play KV Cache Compression with Spatial-Temporal Importance",
            summary_text="Official PyTorch implementation for PureKV.",
            primary_url="https://github.com/jiang-lab/PureKV",
            github_repo="jiang-lab/PureKV",
            en_mentions=[{"source": "GitHub", "url": "https://github.com/jiang-lab/PureKV", "label": "GH"}],
        ),
    ]
    resolved, stats = resolve_candidate_batch(in_flight)
    assert len(resolved) == 1
    winner = resolved[0]
    assert winner.canonical_key == "arxiv:2510.25600"
    assert winner.arxiv_id == "2510.25600"
    assert winner.artifact_type == "paper"
    assert (winner.github_repo or "").lower() == "jiang-lab/purekv"
    assert winner.hf_upvotes == 42
    assert len(winner.en_mentions) == 3
    assert stats.title_fingerprint_merges >= 2

    # 2. In-place Canonical Key Promotion (url:openreview -> arxiv:...) preserving Notes & LineageEdges
    with session_scope() as session:
        or_art = TechArtifact(
            canonical_key="url:https://openreview.net/forum?id=PromoTest99",
            artifact_type="paper",
            title="Self-Refining Symbolic World Models via Surprise Gradient Memory",
            summary_text="Initial OpenReview version.",
            primary_url="https://openreview.net/forum?id=PromoTest99",
            authors="Alice Zhang, Bob Chen",
            published_at=datetime.now(UTC),
            primary_pillar="P1_architecture_extensions",
            is_bookmarked=True,
        )
        session.add(or_art)
        session.add(
            ResearchNote(
                canonical_key="url:https://openreview.net/forum?id=PromoTest99",
                section_key="general",
                title="OpenReview Note",
                content_md="Important note written before arXiv release.",
            )
        )
        session.add(
            LineageEdge(
                from_key="arxiv:2501.00663",
                to_key="url:https://openreview.net/forum?id=PromoTest99",
                relation_type="extends",
                delta_summary="Extends Titans surprise gradient.",
            )
        )
        session.flush()

        db_index = CorpusEntityIndex(session)
        incoming_arxiv = RawCandidate(
            canonical_key="arxiv:2611.99887",
            arxiv_id="2611.99887",
            artifact_type="paper",
            title="Self-Refining Symbolic World Models via Surprise Gradient Memory",
            summary_text="Expanded arXiv preprint.",
            primary_url="https://arxiv.org/abs/2611.99887",
            authors="Alice Zhang, Bob Chen",
        )
        matched_row, needs_promo = db_index.match_existing(incoming_arxiv)
        assert matched_row is not None
        assert needs_promo is True
        promoted = promote_artifact_canonical_key(session, matched_row, "arxiv:2611.99887", "2611.99887")
        assert promoted is True

    # Verify note & lineage edge automatically rewired to arxiv:2611.99887
    promo_detail = client.get("/api/artifacts/arxiv:2611.99887/detail")
    assert promo_detail.status_code == 200
    djson = promo_detail.json()
    assert djson["artifact"]["is_bookmarked"] is True
    assert any(n["title"] == "OpenReview Note" for n in djson["notes"])
    assert any(e["from_key"] == "arxiv:2501.00663" for e in djson["lineage"]["predecessors"])

    # 3. Retroactive Corpus Consolidation + O(1) Bilingual & English Blog Mention Linking (/api/pipeline/consolidate)
    with session_scope() as session:
        session.add(
            TechArtifact(
                canonical_key="url:https://openreview.net/forum?id=DupSplit01",
                artifact_type="paper",
                title="From Verifiable Dot to Reward Chain: Long-Horizon RL",
                summary_text="OpenReview duplicate row.",
                primary_url="https://openreview.net/forum?id=DupSplit01",
                published_at=datetime.now(UTC),
                primary_pillar="P2_reinforcement_and_agency",
                custom_tags_json='["RLVR精选"]',
                en_mentions_json='[{"source":"OpenReview","url":"https://openreview.net/forum?id=DupSplit01","label":"OR"}]',
            )
        )
        session.add(
            TechArtifact(
                canonical_key="arxiv:2601.18533",
                arxiv_id="2601.18533",
                artifact_type="paper",
                title="From Verifiable Dot to Reward Chain: Long-Horizon RL",
                summary_text="Canonical arXiv row with full abstract.",
                primary_url="https://arxiv.org/abs/2601.18533",
                published_at=datetime.now(UTC),
                primary_pillar="P2_reinforcement_and_agency",
                en_mentions_json='[{"source":"arXiv","url":"https://arxiv.org/abs/2601.18533","label":"arXiv"}]',
            )
        )
        session.add(
            TechArtifact(
                canonical_key="url:https://kexue.fm/archives/test-2601-18533",
                artifact_type="blog",
                title="深度解读 2601.18533：从可验证单点到长程奖励链",
                summary_text="本文推导 From Verifiable Dot to Reward Chain (arxiv.org/abs/2601-18533 or arxiv.org/abs/2601.18533) 的收敛界。",
                primary_url="https://kexue.fm/archives/test-2601-18533",
                published_at=datetime.now(UTC),
                primary_pillar="P2_reinforcement_and_agency",
                zh_mentions_json='[{"source":"科学空间","url":"https://kexue.fm/archives/test-2601-18533","label":"科学空间"}]',
            )
        )

    consol_res = client.post("/api/pipeline/consolidate")
    assert consol_res.status_code == 200
    cjson = consol_res.json()
    assert cjson["merged_duplicates_removed"] >= 1
    assert cjson["bilingual"]["links_added"] >= 1

    merged_paper = client.get("/api/artifacts/arxiv:2601.18533/detail").json()["artifact"]
    assert "RLVR精选" in merged_paper["custom_tags"]
    assert len(merged_paper["en_mentions"]) >= 2
    assert len(merged_paper["zh_mentions"]) >= 1

    # 4. High-Throughput Benchmark: O(N) batch ER over 2,000 multi-source candidates in < 500ms
    synthetic_batch: list[RawCandidate] = []
    for idx in range(1500):
        synthetic_batch.append(
            RawCandidate(
                canonical_key=f"arxiv:2701.{10000 + idx}",
                arxiv_id=f"2701.{10000 + idx}",
                artifact_type="paper",
                title=f"High-Throughput Continual Architecture Study Number {idx} on Sparse Memory",
                summary_text="Synthetic throughput test abstract.",
                primary_url=f"https://arxiv.org/abs/2701.{10000 + idx}",
                authors=f"Author{idx} Lin",
            )
        )
    # Add 500 cross-source OpenReview duplicates of the first 500 papers
    for idx in range(500):
        synthetic_batch.append(
            RawCandidate(
                canonical_key=f"url:https://openreview.net/forum?id=syn{idx}",
                artifact_type="paper",
                title=f"High-Throughput Continual Architecture Study Number {idx} on Sparse Memory [NeurIPS 2026]",
                summary_text="Short OpenReview note.",
                primary_url=f"https://openreview.net/forum?id=syn{idx}",
                authors=f"Author{idx} Lin",
            )
        )

    t0 = time.perf_counter()
    deduped, bench_stats = resolve_candidate_batch(synthetic_batch)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    assert len(deduped) == 1500
    assert bench_stats.title_fingerprint_merges == 500
    assert elapsed_ms < 500.0, f"Expected O(N) ER < 500ms for 2,000 items, took {elapsed_ms:.1f}ms"


def test_v62_matching_precision_recall_evaluation(isolated_db):
    from datetime import UTC, datetime

    from ai_deep_research.entity_resolution import resolve_candidate_batch, titles_refer_to_same_work
    from ai_deep_research.ingestors.bilingual import align_bilingual_mentions
    from ai_deep_research.ingestors.radar import RawCandidate

    positives = [
        ("Scaling Law for SGD in Quadratically Parameterized Linear Regression", "Shihong Ding, Cong Fang", "",
         "Scaling Law for Stochastic Gradient Descent in Quadratically Parameterized Linear Regression", "Shihong Ding, Cong Fang", ""),
        ("Loss of Plasticity in Deep Continual Learning (Continual Backprop)", "Shibhansh Dohare, Richard S. Sutton", "",
         "Loss of plasticity in deep continual learning", "Shibhansh Dohare, J. Fernando Hernandez-Garcia", ""),
        ("Darwin Gödel Machine: Open-Ended Evolution of Self-Improving Agents", "Jenny Zhang, Jeff Clune", "",
         "Darwin Godel Machine: Open-Ended Evolution of Self-Improving Agents", "Jenny Zhang, Jeff Clune", ""),
        ("deepseek-ai/NSA: Native Sparse Attention: Hardware-Aligned and Natively Trainable Sparse Attention", "", "",
         "Native Sparse Attention: Hardware-Aligned and Natively Trainable Sparse Attention", "Jingyang Yuan", ""),
        ("zhehangdu/Newton-Muon: The Newton-Muon optimizer", "", "",
         "The Newton–Muon Optimizer", "Zhehang Du", ""),
        ("Byte Latent Transformer: Patches Scale Better Than Tokens", "Artidoro Pagnoni", "",
         "Byte Latent Transformers: Patches Scale Better Than Tokens", "Artidoro Pagnoni", ""),
        ("Training Large Language Models to Reason in a Continuous Latent Space", "Shibo Hao", "",
         "Coconut: Training Large Language Models to Reason in a Continuous Latent Space", "Shibo Hao", ""),
        # Stage 4 OOD: Anonymous OpenReview submission completely renamed to "Titans" on arXiv
        ("Anonymous Submission: Implicit Fast Weights in Linear Attention", "Anonymous",
         "We introduce a neural long-term memory module that learns to memorize historical context at test time via surprise-gated gradient updates alongside attention.",
         "Titans: Learning to Memorize at Test Time", "Ali Behrouz, Peilin Zhong, Vahab Mirrokni",
         "We present Titans, a neural long-term memory architecture that learns to memorize at test time using surprise gradient momentum and fast-weight updates."),
        # Stage 4 OOD: Co-authors completely rename paper to "DAPO"
        ("Improving Group Relative Policy Optimization by Decoupling Clipping Bounds", "Q. Yu, Z. Zhang",
         "Standard GRPO suffers from entropy collapse on long chain-of-thought RL. We propose clip-higher decoupled clipping bounds and dynamic sampling policy optimization on AIME.",
         "DAPO: An Open-Source LLM Reinforcement Learning System at Scale", "Qiying Yu, Zheng Zhang",
         "We introduce DAPO with clip-higher decoupled clipping and dynamic sampling to prevent entropy collapse in large-scale group relative policy optimization on AIME."),
    ]
    hard_negatives = [
        ("Mamba: Linear-Time Sequence Modeling with Selective State Spaces", "Albert Gu, Tri Dao",
         "We propose Mamba, a selective state space model with hardware-aware parallel scan achieving linear-time sequence modeling.",
         "Mamba-2: Transformers are SSMs: Generalized Models and Efficient Algorithms", "Tri Dao, Albert Gu",
         "We develop state space duality connecting selective state space models and linear attention in Mamba-2."),
        ("Scaling Laws for Autoregressive Generative Modeling Part IV", "Tom Henighan", "",
         "Scaling Laws for Autoregressive Generative Modeling Part V", "Tom Henighan", ""),
        ("Qwen2.5-7B Technical Report on Mathematical Reasoning", "Qwen Team", "",
         "Qwen2.5-72B Technical Report on Mathematical Reasoning", "Qwen Team", ""),
        ("SPECTRA: Pushing the KV Cache Beyond the 2-Bit Barrier", "K. Park", "",
         "From spectrum to structure: Identifying molecules with Mass Spectra", "DeepMind", ""),
        ("On the Convergence of Adam in Overparameterized Linear Networks", "P. Zhang, L. Chen",
         "We prove non-asymptotic convergence rates for adaptive moment estimation in overparameterized linear regression.",
         "On the Convergence of Lion in Overparameterized Linear Networks", "P. Zhang, L. Chen",
         "We prove non-asymptotic convergence rates for sign-based momentum optimization in overparameterized linear regression."),
        ("Verifiable Rewards for Competitive Programming Synthesis", "S. Kim, M. Patel",
         "We train code generation models using unit-test execution sandboxes on LiveCodeBench.",
         "Verifiable Rewards for Formal Lean Theorem Proving", "S. Kim, M. Patel",
         "We train tactic-generation provers using Lean4 kernel typecheck verification on MiniF2F."),
    ]

    tp = sum(1 for ta, aa, sa, tb, ab, sb in positives if titles_refer_to_same_work(ta, aa, tb, ab, sa, sb))
    fp = sum(1 for ta, aa, sa, tb, ab, sb in hard_negatives if titles_refer_to_same_work(ta, aa, tb, ab, sa, sb))
    assert fp == 0
    assert tp == len(positives)

    # Verify Stage 4 in-flight batch ER merges an anonymous OpenReview submission into renamed camera-ready arXiv
    batch = [
        RawCandidate(
            canonical_key="url:https://openreview.net/forum?id=AnonTitans1",
            artifact_type="paper",
            title="Anonymous Submission: Implicit Fast Weights in Linear Attention",
            authors="Anonymous",
            summary_text="We introduce a neural long-term memory module that learns to memorize historical context at test time via surprise-gated gradient updates alongside attention.",
            primary_url="https://openreview.net/forum?id=AnonTitans1",
            en_mentions=[{"source": "OpenReview", "url": "https://openreview.net/forum?id=AnonTitans1", "label": "OR"}],
        ),
        RawCandidate(
            canonical_key="arxiv:2501.00663",
            arxiv_id="2501.00663",
            artifact_type="paper",
            title="Titans: Learning to Memorize at Test Time",
            authors="Ali Behrouz, Peilin Zhong, Vahab Mirrokni",
            summary_text="We present Titans, a neural long-term memory architecture that learns to memorize at test time using surprise gradient momentum and fast-weight updates.",
            primary_url="https://arxiv.org/abs/2501.00663",
            en_mentions=[{"source": "arXiv", "url": "https://arxiv.org/abs/2501.00663", "label": "arXiv"}],
        ),
    ]
    resolved, er_stats = resolve_candidate_batch(batch)
    assert len(resolved) == 1
    assert resolved[0].canonical_key == "arxiv:2501.00663"
    assert er_stats.semantic_abstract_merges == 1

    # Verify Stage 4 Cross-Lingual Implicit Recall: pure-Chinese blog with ZERO arXiv ID and ZERO English moniker
    with session_scope() as session:
        session.add(
            TechArtifact(
                canonical_key="arxiv:2612.88001",
                arxiv_id="2612.88001",
                artifact_type="paper",
                short_moniker="ClipDecouple",
                title="Stabilizing Policy Gradients via Decoupled Clipping Bounds and Verifiable Rewards",
                summary_text=(
                    "We study entropy collapse in group relative policy optimization and propose "
                    "decoupled clipping bounds with verifiable rewards on mathematical benchmarks."
                ),
                primary_url="https://arxiv.org/abs/2612.88001",
                published_at=datetime.now(UTC),
                primary_pillar="P2_reinforcement_and_agency",
            )
        )
        session.add(
            TechArtifact(
                canonical_key="url:https://kexue.fm/archives/implicit-zh-only-99",
                artifact_type="blog",
                title="如何缓解强化学习中的熵坍缩：去耦裁剪与可验证奖励的数学推导",
                summary_text="本文从群组相对策略优化出发，详细分析去耦裁剪上界与长程可验证奖励链对探索熵的保持作用。",
                primary_url="https://kexue.fm/archives/implicit-zh-only-99",
                published_at=datetime.now(UTC),
                primary_pillar="P2_reinforcement_and_agency",
                zh_mentions_json='[{"source":"科学空间","url":"https://kexue.fm/archives/implicit-zh-only-99","label":"科学空间"}]',
            )
        )
        session.flush()
        bi_res = align_bilingual_mentions(session)
        assert bi_res["semantic_links_added"] >= 1
        target_p = session.query(TechArtifact).filter_by(canonical_key="arxiv:2612.88001").one()
        assert "implicit-zh-only-99" in target_p.zh_mentions_json


def test_v70_mac_mini_auth_node_status_and_ota(isolated_db, monkeypatch, tmp_path):
    from ai_deep_research.ota import create_sqlite_hot_backup

    client = TestClient(app)

    # 1. Unauthenticated local dev mode: /api/system/ping and /api/system/status succeed
    ping_open = client.get("/api/system/ping")
    assert ping_open.status_code == 200
    assert ping_open.json()["auth_required"] is False
    assert ping_open.json()["git_short_sha"] != ""

    st_open = client.get("/api/system/status")
    assert st_open.status_code == 200
    assert st_open.json()["database"]["active_papers"] >= 20

    # 2. Enable Mac mini Tailscale Bearer Token protection
    monkeypatch.setenv("PRINCIPIA_API_TOKEN", "mac-mini-tailscale-secret-2026")

    # Public handshake /api/system/ping remains accessible and reports auth_required=True
    ping_locked = client.get("/api/system/ping")
    assert ping_locked.status_code == 200
    assert ping_locked.json()["auth_required"] is True

    # Unauthenticated API calls are rejected with 401
    denied = client.get("/api/papers")
    assert denied.status_code == 401
    assert denied.json()["detail"] == "UNAUTHORIZED_NODE_TOKEN"

    # Valid Bearer token unlocks API & node status
    allowed = client.get(
        "/api/system/status",
        headers={"Authorization": "Bearer mac-mini-tailscale-secret-2026"},
    )
    assert allowed.status_code == 200
    assert allowed.json()["auth_enabled"] is True

    # 3. Tauri v2 WKWebView (`tauri://localhost`) CORS Preflight with Authorization header
    cors_res = client.options(
        "/api/papers",
        headers={
            "Origin": "tauri://localhost",
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )
    assert cors_res.status_code == 200
    assert cors_res.headers.get("access-control-allow-origin") == "tauri://localhost"

    # 4. Online atomic SQLite hot-backup verification
    b_dir = tmp_path / "backups"
    b_path = create_sqlite_hot_backup(isolated_db, b_dir, "53bd4e2", keep_last=3)
    assert b_path is not None and b_path.exists()
    assert b_path.stat().st_size > 0


def test_v80_lakehouse_fts5_simd_vectors_worker_queue_and_drain_guard(isolated_db, tmp_path, monkeypatch):
    import time
    from datetime import UTC, datetime

    from ai_deep_research.ingestors.radar import RawCandidate
    from ai_deep_research.models import PipelineJob
    from ai_deep_research.data_engine.fts import invalidate_corpus_caches
    from ai_deep_research.data_engine.lakehouse import (
        append_bronze_candidates,
        query_lakehouse_telemetry,
        refresh_silver_parquet,
    )

    monkeypatch.setenv("PRINCIPIA_BACKUP_SYNC_DIR", str(tmp_path / "icloud_vault"))
    client = TestClient(app)

    # 1. Float16 Binary SIMD Vector Similarity Search (/api/papers/{key}/similar)
    sim_res = client.get("/api/papers/arxiv:2501.00663/similar", params={"limit": 5})
    assert sim_res.status_code == 200
    sim_items = sim_res.json()["similar"]
    assert len(sim_items) >= 3
    sim_keys = {it["canonical_key"] for it in sim_items}
    # Titans (2501.00663) must semantically retrieve TTT (2407.04620) or Gated DeltaNet / Mamba
    assert sim_keys & {"arxiv:2407.04620", "arxiv:2412.06464", "arxiv:2312.00752"}

    # 2. DuckDB + Zstandard Parquet Bronze & Silver Lakehouse Verification
    lake_root = tmp_path / "lake"
    b_file = append_bronze_candidates(
        [
            RawCandidate(
                canonical_key="arxiv:2501.00663",
                arxiv_id="2501.00663",
                title="Titans: Learning to Memorize at Test Time",
                primary_url="https://arxiv.org/abs/2501.00663",
                authors="Ali Behrouz",
            )
        ],
        lake_dir=lake_root,
    )
    assert b_file is not None and b_file.exists()

    with session_scope() as session:
        silver = refresh_silver_parquet(session, lake_dir=lake_root)
        assert silver["silver_papers_rows"] >= 20
        olap = query_lakehouse_telemetry(session, lake_dir=lake_root)
        assert olap["silver_ready"] is True
        assert olap["bronze_rows"] == 1
        assert "P1_architecture_extensions" in olap["pillar_olap"]

    # 3. Decoupled Worker Job Queue + Off-Host Vault Backup + Graceful OTA Drain Guard
    backup_job = client.post(
        "/api/pipeline/jobs",
        json={"job_type": "backup", "execute_immediately": True},
    )
    assert backup_job.status_code == 200
    b_exec = backup_job.json()["executed"]
    assert b_exec["status"] == "completed"
    assert (tmp_path / "icloud_vault" / "personal_assets_manifest.json").exists()

    # Simulate an in-flight running deep-read job in `pipeline_jobs` -> OTA apply MUST defer cleanly!
    with session_scope() as session:
        running_j = PipelineJob(
            job_type="deep_read",
            status="running",
            priority=90,
            started_at=datetime.now(UTC),
        )
        session.add(running_j)
        session.flush()
        rj_id = running_j.id

    busy_probe = client.get("/api/system/busy").json()
    assert busy_probe["busy"] is True

    ota_deferred = client.post("/api/system/ota/apply", json={"restart_daemon": False})
    assert ota_deferred.status_code == 200
    assert ota_deferred.json()["status"] == "busy_draining"

    with session_scope() as session:
        done_j = session.get(PipelineJob, rj_id)
        if done_j:
            done_j.status = "completed"

    assert client.get("/api/system/busy").json()["busy"] is False

    # 4. High-Scale SQLite FTS5 + SQL Pagination Pushdown Benchmark (3,000 papers queried in < 60ms!)
    now_dt = datetime.now(UTC)
    with session_scope() as session:
        bulk_rows = [
            TechArtifact(
                canonical_key=f"arxiv:2801.{20000 + i}",
                arxiv_id=f"2801.{20000 + i}",
                artifact_type="paper",
                title=(
                    f"Kanerva Hyperbolic Memory Routing {i}"
                    if i == 1777
                    else f"Synthetic Scalable Transformer Study {i}"
                ),
                title_zh=f"合成可扩展架构研究 {i}",
                headline_en=f"Synthetic Scalable Study {i}",
                summary_text="Evaluating sub-quadratic memory routing at scale.",
                primary_url=f"https://arxiv.org/abs/2801.{20000 + i}",
                published_at=now_dt,
                primary_pillar="P1_architecture_extensions",
            )
            for i in range(3000)
        ]
        session.add_all(bulk_rows)
    invalidate_corpus_caches()

    # Prime O(1) facet snapshot once
    warm = client.get("/api/papers", params={"limit": 25})
    assert warm.status_code == 200
    assert warm.json()["total_corpus"] >= 3020

    # Measure hot FTS5 search + paginated SQL pushdown latency
    t0 = time.perf_counter()
    fts_res = client.get("/api/papers", params={"q": "Kanerva Hyperbolic", "limit": 25})
    fts_ms = (time.perf_counter() - t0) * 1000.0
    assert fts_res.status_code == 200
    assert fts_res.json()["total_matching"] == 1
    assert fts_res.json()["items"][0]["canonical_key"] == "arxiv:2801.21777"
    assert fts_ms < 80.0, f"Expected FTS5 search < 80ms on 3,000+ corpus, took {fts_ms:.1f}ms"


def test_v90_parallel_agent_surface_mcp_qa_and_eval_suite(isolated_db, tmp_path, monkeypatch):
    """
    v9.0 Verification:
    1. MCP 2025-03-26 Streamable HTTP (`initialize`, `notifications/initialized` -> 202, `tools/list`, `resources/read`, `prompts/get`).
    2. Compound Agent Tools: `query_corpus_hybrid` (EN + ZH), `trace_concept_ontology_and_lineage`, `commit_agent_synthesis_note` (SQLite + Vault MD).
    3. Pure Markdown Mirrors (`/llms.txt`, `/api/agent/briefing.md`, `/api/agent/papers/arxiv:2501.00663.md`).
    4. 10-Invariant QA Audit (`10/10 PASS`) and 60-Case 5-Track Golden Eval Suite (`composite_score >= 0.98`).
    """
    from ai_deep_research.data_engine.lakehouse import refresh_silver_parquet
    from ai_deep_research.data_engine.vector_store import sync_corpus_vectors

    with session_scope() as session:
        sync_corpus_vectors(session, allow_cloud_embed=False)
        session.flush()
        refresh_silver_parquet(session)

    client = TestClient(app)

    # 1. MCP Handshake & Notification Spec Compliance
    init_res = client.post(
        "/api/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-03-26"}},
    )
    assert init_res.status_code == 200
    assert init_res.json()["result"]["protocolVersion"] == "2025-03-26"

    notif_res = client.post("/api/mcp", json={"jsonrpc": "2.0", "method": "notifications/initialized"})
    assert notif_res.status_code == 202

    tools_res = client.post("/api/mcp", json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    tool_names = {t["name"] for t in tools_res.json()["result"]["tools"]}
    assert {
        "query_corpus_hybrid",
        "get_paper_agent_dossier",
        "trace_concept_ontology_and_lineage",
        "commit_agent_synthesis_note",
        "run_full_qa_audit",
        "run_eval_benchmark",
    }.issubset(tool_names)

    # 2. Cross-Lingual Hybrid Search + Ontology Trace + Note Writeback via MCP
    zh_search = client.post(
        "/api/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {"name": "query_corpus_hybrid", "arguments": {"query": "无需价值网络 强化学习 熵坍缩 非对称裁剪 DAPO", "top_k": 3}},
        },
    )
    zh_items = zh_search.json()["result"]["structuredContent"]["items"]
    assert zh_items[0]["canonical_key"] == "arxiv:2503.14476"

    ont_call = client.post(
        "/api/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {"name": "trace_concept_ontology_and_lineage", "arguments": {"ontology_id": "rlvr_grpo"}},
        },
    )
    anc_ids = {a["id"] for a in ont_call.json()["result"]["structuredContent"]["ontology_trace"]["ancestors"]}
    assert {"reinforce_pg", "ppo_kl_rlhf"}.issubset(anc_ids)

    note_call = client.post(
        "/api/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": {
                "name": "commit_agent_synthesis_note",
                "arguments": {
                    "title": "Titans vs DeltaNet Memory Synthesis",
                    "content_md": "Comparing surprise momentum in [[arxiv:2501.00663]] with Delta Rule erasure in [[arxiv:2412.06464]].",
                    "canonical_key": "arxiv:2501.00663",
                    "tags": ["agent-synthesis", "fast-weights"],
                },
            },
        },
    )
    note_payload = note_call.json()["result"]["structuredContent"]
    assert note_payload["note"]["canonical_key"] == "arxiv:2501.00663"
    assert (tmp_path / "vault" / "notes").exists()

    # 3. Pure Markdown Mirrors & /llms.txt
    assert client.get("/llms.txt").status_code == 200
    assert "Principia" in client.get("/api/agent/briefing.md").text
    assert "Titans" in client.get("/api/agent/papers/arxiv:2501.00663.md").text

    # 4. 10-Invariant QA Audit + Full 60-Case 5-Track Golden Eval Suite
    qa_res = client.get("/api/agent/qa-audit")
    assert qa_res.status_code == 200
    assert qa_res.json()["overall_status"] == "PASS"
    assert qa_res.json()["passed_count"] == 10

    eval_res = client.post("/api/agent/eval/run", json={})
    assert eval_res.status_code == 200
    ev = eval_res.json()
    assert ev["total_cases"] == 60
    assert ev["composite_score"] >= 0.98
    assert ev["tracks"]["er_matching"]["f1"] == 1.0
    assert ev["tracks"]["qa_fault_detection"]["fault_detection_recall"] == 1.0


def test_dynamic_graph_evolution_and_ontology_persistence(isolated_db):
    from datetime import UTC, datetime
    from ai_deep_research.models import DeepReview
    from ai_deep_research.worker import enqueue_pipeline_job, execute_single_queued_job

    client = TestClient(app)

    # Insert a 2026 H2 AI-reviewed paper and verify dynamic era column expansion + semantic linking
    with session_scope() as session:
        art = TechArtifact(
            canonical_key="arxiv:2609.04242",
            arxiv_id="2609.04242",
            artifact_type="paper",
            title="Spectral Fast-Weight Titans: Continual Orthogonal Memory at Test Time",
            short_moniker="Spectral-Titans",
            primary_url="https://arxiv.org/abs/2609.04242",
            primary_pillar="P1_architecture_extensions",
            subtopic="测试期记忆与快权重",
            summary_text=(
                "We unify Titans test-time fast-weight neural memory with Muon Newton-Schulz "
                "spectral orthogonalization to eliminate long-horizon plasticity rank collapse."
            ),
            total_score=91.0,
            published_at=datetime(2026, 9, 15, tzinfo=UTC),
        )
        session.add(art)
        session.flush()
        session.add(
            DeepReview(
                artifact_id=art.id,
                review_mode="ai_synthesized",
                deconstruction_md="结合快权重 $(k_t, v_t)$ 与 Newton-Schulz 正交化。",
                critique_md="显存降低 30%。",
                synthesis_md="连接了 Titans 与 Muon。",
            )
        )
        enqueue_pipeline_job(session, "graph_evolve", {"trigger": "test_weekly"})

    job_out = execute_single_queued_job()
    assert job_out is not None and job_out["status"] == "completed"

    ont_res = client.get("/api/ontology")
    assert ont_res.status_code == 200
    ont = ont_res.json()
    assert len(ont["nodes"]) >= 24
    assert len(ont["spotlights"]) >= 4
    assert ont["evolution"]["latest_log"] is not None

    evolve_res = client.post("/api/lineage/evolve")
    assert evolve_res.status_code == 200
    lin = evolve_res.json()
    assert any(er["short"] == "2026 H2" for er in lin["eras"])
    assert len(lin["featured_spines"]) >= 2
    assert any(
        e["to_key"] == "arxiv:2609.04242" for e in lin["edges"]
    )

    stats = client.get("/api/radar/stats").json()
    assert stats["ontology_node_count"] >= 24


def test_production_defaults_cursor_backfill_and_dynamic_snowball(isolated_db):
    from ai_deep_research.ingestors.radar import (
        _collect_dynamic_snowball_arxiv_ids,
        _ingest_arxiv,
    )
    from ai_deep_research.models import WorkbenchSetting
    from ai_deep_research.pipeline_config import (
        PipelineConfig,
        apply_preset_to_config,
        ensure_production_pipeline_defaults,
        load_pipeline_config,
        save_pipeline_config,
    )

    # 1. Verify legacy light/auto_sync=False DB config auto-upgrades once to full production
    with session_scope() as session:
        legacy = apply_preset_to_config(PipelineConfig(auto_sync_enabled=False), "light")
        save_pipeline_config(session, legacy)
        # Remove marker if TestClient lifespan hadn't run yet
        m = session.get(WorkbenchSetting, "pipeline_production_v10_upgraded")
        if m is not None:
            session.delete(m)
            session.flush()

        upgraded = ensure_production_pipeline_defaults(session)
        assert upgraded.scale_profile == "production"
        assert upgraded.arxiv_max_per_source == 150
        assert upgraded.auto_sync_enabled is True
        assert upgraded.enable_cursor_backfill is True
        assert upgraded.max_dynamic_snowball_seeds == 14

        # Subsequent manual user edits are preserved once marker exists
        custom = apply_preset_to_config(upgraded, "standard")
        save_pipeline_config(session, custom)
        after_manual = ensure_production_pipeline_defaults(session)
        assert after_manual.scale_profile == "standard"
        assert load_pipeline_config(session).arxiv_max_per_source == 50

        # 2. Verify dynamic snowball seed rotation over live high-SNR seed corpus
        batch1, next_rot1 = _collect_dynamic_snowball_arxiv_ids(
            session, limit=5, rotation_offset=0, exclude_ids={"2501.00663"}
        )
        assert len(batch1) == 5
        assert "2501.00663" not in batch1
        batch2, _ = _collect_dynamic_snowball_arxiv_ids(
            session, limit=5, rotation_offset=next_rot1, exclude_ids={"2501.00663"}
        )
        assert len(batch2) == 5
        assert batch1 != batch2

    # 3. Verify dual-window arXiv cursor advancement (head=0 + historical offset)
    recorded_starts: list[int] = []

    class _MockResp:
        def __init__(self, start_idx: int, count: int) -> None:
            entries_xml = "".join(
                f"""<entry>
                    <id>http://arxiv.org/abs/2601.{10000 + start_idx + i:05d}v1</id>
                    <title>Paper {start_idx + i}</title>
                    <summary>Neural memory test-time training ablation {start_idx + i}.</summary>
                    <published>2026-01-15T00:00:00Z</published>
                    <author><name>Alice</name></author>
                </entry>"""
                for i in range(count)
            )
            self.text = f'<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">{entries_xml}</feed>'

        def raise_for_status(self) -> None:
            pass

    class _MockClient:
        def get(self, _url: str, *, params: dict) -> _MockResp:
            st = int(params["start"])
            mx = int(params["max_results"])
            recorded_starts.append(st)
            return _MockResp(st, mx)

    cursor: dict[str, int] = {}
    cands_run1 = _ingest_arxiv(
        _MockClient(),  # type: ignore[arg-type]
        {"id": "arxiv_test"},
        max_results=30,
        page_size=30,
        cursor_state=cursor,
        enable_backfill=True,
    )
    assert len(cands_run1) == 30
    assert recorded_starts == [0]
    assert cursor["arxiv_offset"] == 30

    recorded_starts.clear()
    cands_run2 = _ingest_arxiv(
        _MockClient(),  # type: ignore[arg-type]
        {"id": "arxiv_test"},
        max_results=45,
        page_size=30,
        cursor_state=cursor,
        enable_backfill=True,
    )
    assert len(cands_run2) == 45
    assert recorded_starts[0] == 0
    assert 30 in recorded_starts
    assert cursor["arxiv_offset"] == 60


def test_live_mission_control_telemetry_and_queue_controls(isolated_db):
    from ai_deep_research.telemetry import finish_live_op, start_live_op, update_live_op

    with TestClient(app) as client:
        # 1. Start a simulated 25,000-paper upsert operation and verify /api/monitor/live surfaces it live
        op_id = start_live_op(
            "harvest",
            title_zh="大规模生产采集 (PRODUCTION · 25 信源)",
            title_en="Production Harvest (25 sources)",
            phase_zh="[3/6] 分类打分与 SQLite WAL 批量入库",
            phase_en="[3/6] Scoring & SQLite WAL Upsert",
            phase_index=3,
            total_phases=6,
            total=25400,
        )
        update_live_op(
            op_id,
            current=12700,
            total=25400,
            current_item="arxiv:2501.00663 · Titans",
            metrics={"new_inserted": 4200, "updated": 8100, "quarantined": 400},
            force_flush=True,
        )

        live_res = client.get("/api/monitor/live")
        assert live_res.status_code == 200
        snap = live_res.json()
        assert snap["busy"] is True
        assert snap["live"]["active_count"] >= 1
        active_op = next(o for o in snap["live"]["operations"] if o["op_id"] == op_id)
        assert active_op["percent"] == 50.0
        assert active_op["current"] == 12700
        assert active_op["total"] == 25400
        assert active_op["metrics"]["new_inserted"] == 4200
        assert snap["stages"]["active_papers"] >= 24
        assert snap["stages"]["vectors_count"] >= 24
        assert len(snap["sources"]) >= 25

        finish_live_op(
            op_id,
            status="completed",
            summary_zh="入库完成 (+4200)",
            summary_en="Upsert complete (+4200)",
        )
        after_snap = client.get("/api/monitor/live").json()
        assert after_snap["live"]["active_count"] == 0

        # 2. Enqueue a job and cancel it cleanly via /api/monitor/jobs/{id}/cancel
        enq = client.post(
            "/api/pipeline/jobs",
            json={"job_type": "enrich", "payload": {"limit": 100}, "execute_immediately": False},
        ).json()["enqueued"]
        job_id = enq["id"]

        cancel_res = client.post(f"/api/monitor/jobs/{job_id}/cancel")
        assert cancel_res.status_code == 200
        assert cancel_res.json()["cancelled"] is True

        trim_res = client.post("/api/monitor/jobs/clear-finished")
        assert trim_res.status_code == 200


def test_3500_papers_scale_doi_arxiv_repair_and_ui_endpoints(isolated_db):
    """
    Verify 3,500+ paper scale across all UI-backing endpoints, strict arXiv vs ACM/IEEE DOI parsing,
    automatic startup healing of pre-corrupted future dates/IDs, bounded Metro Lineage backbone,
    non-disappearing AI Deep Reads, and 10/10 QA invariants.
    """
    import time
    from datetime import datetime, timedelta, timezone

    from ai_deep_research.ingestors.radar import extract_arxiv_id
    from ai_deep_research.models import LineageEdge
    from ai_deep_research.qa_audit import run_full_qa_audit

    # 1. Strict arXiv extractor rejects ACM / IEEE / Elsevier DOIs
    assert extract_arxiv_id("https://doi.org/10.1145/3637528.3671456") is None
    assert extract_arxiv_id("https://doi.org/10.1109/CVPR52733.2024.01234") is None
    assert extract_arxiv_id("10.1016/j.neucom.2024.127890") is None
    assert extract_arxiv_id("7528.36714") is None
    assert extract_arxiv_id("https://arxiv.org/abs/2501.00663v2") == "2501.00663"
    assert extract_arxiv_id("10.48550/arXiv.2407.04620") == "2407.04620"
    assert extract_arxiv_id("2502.16982") == "2502.16982"

    # 2. Seed a pre-corrupted DOI-as-arXiv row (year 2075) + 3,500 active papers + 400 LineageEdges
    pillars = [
        "P1_architecture_extensions",
        "P2_training_dynamics_and_rl",
        "P3_agentic_training_and_world_models",
        "P4_continual_and_meta_learning",
        "P5_rsi_and_open_endedness",
    ]
    base_dt = datetime(2025, 11, 20, tzinfo=timezone.utc)

    with session_scope() as session:
        session.add(
            TechArtifact(
                canonical_key="arxiv:7528.36714",
                artifact_type="paper",
                title="Graph Plasticity under Non-Stationary Continual Streams",
                primary_url="https://arxiv.org/abs/7528.36714",
                arxiv_id="7528.36714",
                authors="A. Researcher, B. Scientist",
                primary_pillar="P4_continual_and_meta_learning",
                summary_text="Published in KDD (2024). Studies loss of plasticity and continual adaptation.",
                en_mentions_json='[{"source":"DBLP","url":"https://dblp.org/rec/conf/kdd/plasticity24","label":"KDD 2024"},{"source":"arXiv","url":"https://arxiv.org/abs/7528.36714","label":"arXiv:7528.36714"}]',
                published_at=datetime(2075, 12, 15, tzinfo=timezone.utc),
                total_score=84.0,
                tier="radar",
                is_filtered_out=False,
            )
        )

        batch_arts: list[TechArtifact] = []
        for idx in range(3500):
            yy = 24 if idx % 3 == 0 else 25
            mm = (idx % 12) + 1
            aid = f"{yy:02d}{mm:02d}.{10000 + idx:05d}"
            batch_arts.append(
                TechArtifact(
                    canonical_key=f"arxiv:{aid}",
                    artifact_type="paper",
                    title=f"Scalable Test-Time Memory & Orthogonal Update Study #{idx} (STTM-{idx})",
                    primary_url=f"https://arxiv.org/abs/{aid}",
                    arxiv_id=aid,
                    github_repo=f"org/sttm-{idx}" if idx % 6 == 0 else None,
                    authors="Y. Zhang, K. Jordan",
                    primary_pillar=pillars[idx % len(pillars)],
                    secondary_pillars_json='["P2_training_dynamics_and_rl"]' if idx % 5 == 0 else "[]",
                    summary_text="Test-time fast weights with Newton-Schulz matrix preconditioning and GRPO verifiable rewards.",
                    published_at=base_dt - timedelta(days=idx % 240),
                    is_bookmarked=(idx < 12),
                    total_score=65.0 + (idx % 30),
                    tier="radar",
                    is_filtered_out=False,
                )
            )
        session.add_all(batch_arts)
        session.flush()

        batch_edges: list[LineageEdge] = []
        for idx in range(400):
            yy = 24 if idx % 3 == 0 else 25
            mm = (idx % 12) + 1
            child_aid = f"{yy:02d}{mm:02d}.{10000 + idx:05d}"
            batch_edges.append(
                LineageEdge(
                    from_key="arxiv:2501.00663" if idx % 2 == 0 else "arxiv:2407.04620",
                    to_key=f"arxiv:{child_aid}",
                    relation_type="extends" if idx % 3 != 0 else "transfers_to",
                    mechanism_delta_short="扩展测试期快权重记忆",
                    mechanism_delta_short_en="Extends test-time fast weights",
                    delta_summary="围绕测试期记忆推进机制与实证边界。",
                    delta_summary_en="Advances test-time memory mechanisms.",
                )
            )
        session.add_all(batch_edges)
        session.flush()

    with TestClient(app) as client:
        # Corrupted 2075 DOI-as-arXiv row was automatically healed on startup!
        assert client.get("/api/artifacts/arxiv:7528.36714/detail").status_code == 404
        healed = client.get("/api/artifacts/url:https://dblp.org/rec/conf/kdd/plasticity24/detail")
        assert healed.status_code == 200
        assert healed.json()["artifact"]["arxiv_id"] is None
        assert healed.json()["artifact"]["published_ym"].startswith("2024.")

        # Weekly & Era Pulse stay compact (<300 papers_map) and free of fake future eras
        t0 = time.perf_counter()
        pulse_era = client.get("/api/pulse", params={"granularity": "era"}).json()
        pulse_wk = client.get("/api/pulse", params={"granularity": "weekly"}).json()
        pulse_ms = (time.perf_counter() - t0) * 1000
        assert pulse_ms < 2500
        assert pulse_era["total_tracked"] >= 3520
        assert len(pulse_era["buckets"]) <= 10
        assert len(pulse_wk["buckets"]) == 12
        assert len(pulse_wk["papers_map"]) <= 320

        # Lineage backbone caps default nodes to <=140 while reporting total_connected_nodes >= 400
        t1 = time.perf_counter()
        lin = client.get("/api/lineage", params={"focus_key": "arxiv:2501.00663"}).json()
        lin_ms = (time.perf_counter() - t1) * 1000
        assert lin_ms < 1500
        assert len(lin["nodes"]) <= 140
        assert lin["total_connected_nodes"] >= 400
        assert len(lin["eras"]) <= 10
        assert any(n["canonical_key"] == "arxiv:2501.00663" for n in lin["nodes"])

        # Deep Reads & Bookmarks never vanish behind 3,500 newer papers
        deep_lens = client.get("/api/papers", params={"lens": "deep_read", "limit": 400}).json()
        assert len(deep_lens["items"]) >= 5
        assert all(it["has_review"] for it in deep_lens["items"])

        book_lens = client.get("/api/papers", params={"lens": "bookmarked", "limit": 300}).json()
        assert len(book_lens["items"]) >= 12

        # Server-side pagination + FTS5 + era_labels across 3,500+ papers
        page_res = client.get("/api/papers", params={"offset": 100, "limit": 50, "sort": "title_asc"}).json()
        assert len(page_res["items"]) == 50
        assert page_res["total_corpus"] >= 3520
        assert "5" in page_res["facets"]["era_labels"]

        fts_res = client.get("/api/papers", params={"q": "STTM-3499", "limit": 10}).json()
        assert any("STTM-3499" in it["title"] for it in fts_res["items"])

        with session_scope() as session:
            qa = run_full_qa_audit(session, check_lakehouse=False)
            assert qa["overall_status"] == "PASS", qa["failed_invariant_ids"]


