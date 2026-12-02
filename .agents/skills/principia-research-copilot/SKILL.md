---
name: principia-research-copilot
description: Grounded Cross-Paper Research Q&A, AI Tooling Ontology Genealogy, and Double-Linked Note Synthesis Copilot for Principia. Use when answering technical ML/AI research questions over the user's Principia corpus, comparing papers, tracing classical-to-modern concept evolution, or saving research notes.
---

# Principia Research Copilot Skill (`principia-research-copilot`)

Principia intentionally keeps the human Deep-Reading Studio clean and distraction-free (no embedded chat widget), delegating deep multi-paper reasoning and Q&A to Antigravity (`agy`) and Gemini via the **Parallel Agent Surface**.

## Standard Research Q&A Workflow

1. **Hybrid Retrieval (`query_corpus_hybrid`)**:
   - Search across English and Chinese technical concepts (fused SQLite `FTS5` + bilingual `c:*` concept bridges + `float16` SIMD vectors).
2. **Genealogical Grounding (`trace_concept_ontology_and_lineage`)**:
   - Always anchor "new" buzzwords in Principia's 24-node **AI Researcher Tooling Ontology** (`mle_cross_entropy`, `hebbian_fast_weights`, `reinforce_pg`, `ppo_kl_rlhf`, `selective_ssm_mamba`, `delta_rule_memory`, `ttt_titans_memory`, `spectral_ortho_muon`, `rlvr_grpo`, `evolutionary_code_rsi`, etc.) and paper-level `LineageEdge` graph.
   - Explicitly distinguish **Inherited Classical Root** vs. **True Mathematical Delta** (what concrete bottleneck was solved).
3. **Deep Dossier Inspection (`get_paper_agent_dossier`)**:
   - Pull full dossiers for the top 2–4 papers (`arxiv:...`), reading the AI-distilled 3-act monograph, LaTeX equations, and any existing user `ResearchNote` annotations.
4. **Writeback to Double-Linked Notes (`commit_agent_synthesis_note`)**:
   - When the user finds a synthesis valuable or asks to save conclusions, call `commit_agent_synthesis_note` with `[[arxiv:...]]` wikilinks so it appears immediately in both `/notes` UI and `vault/notes/*.md`.

## Pure Markdown Fallback (No-MCP / URL Reader Mode)
- Index: `/llms.txt`
- Pulse Briefing: `/api/agent/briefing.md`
- Ontology Atlas: `/api/agent/ontology.md`
- Single Paper Dossier: `/api/agent/papers/{canonical_key}.md`
