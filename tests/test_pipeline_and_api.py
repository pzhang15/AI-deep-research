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
    db_file = tmp_path / "test_research.db"
    monkeypatch.setattr(settings, "database_url", f"sqlite:///{db_file}")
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
