export interface Mention {
  source: string;
  url: string;
  label: string;
}

export interface EnrichmentData {
  scholar?: {
    citation_count?: number;
    influential_citation_count?: number;
    venue?: string;
    labs?: string[];
    concepts?: string[];
    s2_tldr?: string;
  };
  discussions?: {
    openreview?: {
      forum_id?: string;
      url?: string;
      venue?: string;
      ratings?: string[];
      weaknesses?: string[];
      review_count?: number;
    };
    alphaxiv?: {
      url?: string;
      label?: string;
    };
  };
  repro?: {
    github?: {
      repo?: string;
      stars?: number;
      forks?: number;
      has_training_code?: boolean;
      url?: string;
    };
    huggingface?: {
      model_count?: number;
      models?: Array<{ id: string; downloads: number; likes: number; url: string }>;
    };
  };
}

export interface PaperHighlights {
  executive_summary: string;
  bottleneck: string;
  mechanism_delta: string;
  empirical_verdict: string;
}

export interface LineageNodeBrief {
  canonical_key: string;
  short_moniker: string;
  title: string;
  title_zh?: string;
  primary_pillar: string;
  subtopic?: string;
  subtopic_en?: string;
  published_ym?: string;
  has_review?: boolean;
  is_seed_lineage?: boolean;
}

export interface LineageEdgeItem {
  id: number;
  from_key: string;
  to_key: string;
  relation_type: "extends" | "unifies" | "challenges" | "transfers_to" | string;
  mechanism_delta_short: string;
  mechanism_delta_short_en: string;
  delta_summary: string;
  delta_summary_en: string;
  is_cross_pillar?: boolean;
  node?: LineageNodeBrief | null;
}

export interface PaperSemanticTag {
  id: string;
  zh: string;
  en: string;
}

export interface PaperTagFacet {
  id: string;
  zh: string;
  en: string;
  is_custom: boolean;
  count: number;
}

export interface ArtifactItem {
  id: number;
  canonical_key: string;
  artifact_type: string;
  title: string;
  title_zh: string;
  headline_en?: string;
  short_moniker: string;
  authors: string;
  primary_url: string;
  arxiv_id: string | null;
  github_repo: string | null;
  is_seed_lineage: boolean;
  is_bookmarked: boolean;
  primary_pillar: string;
  secondary_pillars: string[];
  shackles: string[];
  semantic_tags?: PaperSemanticTag[];
  custom_tags?: string[];
  source_channels?: string[];
  subtopic_id: string;
  subtopic: string;
  subtopic_en: string;
  lineage_role: string;
  resonance_score: number;
  rigor_score: number;
  paradigm_score: number;
  total_score: number;
  tier: string;
  is_filtered_out: boolean;
  filter_reason: string | null;
  summary_text: string;
  tldr_zh: string;
  tldr_en: string;
  highlights: PaperHighlights;
  highlights_en: PaperHighlights;
  en_mentions: Mention[];
  zh_mentions: Mention[];
  enrichment?: EnrichmentData;
  is_bilingual: boolean;
  has_review: boolean;
  note_count?: number;
  published_at: string | null;
  published_ym: string;
  era_index: number;
  era_short: string;
  era_label: string;
  era_label_en: string;
  discovered_at: string | null;
  lineage_context?: {
    predecessors: LineageEdgeItem[];
    successors: LineageEdgeItem[];
  };
}

export interface BriefingCitation {
  canonical_key: string;
  short_moniker: string;
  title: string;
  title_zh?: string;
  primary_pillar: string;
  subtopic: string;
  subtopic_en: string;
  published_ym: string;
  tldr_zh: string;
  tldr_en: string;
  has_review: boolean;
}

export interface ResearchBriefingData {
  scope: string;
  lang: string;
  period_label: string;
  headline: string;
  executive_summary: string;
  threads: Array<{
    title: string;
    synthesis: string;
    cited_keys: string[];
  }>;
  tensions: Array<{
    tension: string;
    detail: string;
    cited_keys: string[];
  }>;
  cited_keys: string[];
  citations: Record<string, BriefingCitation>;
  updated_at: string | null;
}

export interface PapersFeedResponse {
  items: ArtifactItem[];
  total: number;
  total_matching?: number;
  total_corpus?: number;
  offset?: number;
  limit?: number;
  facets: {
    streams?: Record<string, number>;
    eras?: Record<string, number>;
    era_labels?: Record<string, string>;
    sources?: Record<string, number>;
    subtopics: Record<string, number>;
    shackles: Record<string, number>;
    tags?: PaperTagFacet[];
    deep_read_count: number;
    bookmarked_count: number;
    with_code_count?: number;
    with_notes_count?: number;
    bilingual_count?: number;
  };
}

export interface PulseBucket {
  key: string;
  label: string;
  label_zh: string;
  label_en: string;
  total: number;
  by_pillar: Record<string, number>;
  by_subtopic: Record<string, number>;
  paper_keys: string[];
}

export interface SubtopicMomentumRow {
  subtopic_id: string;
  pillar: string;
  label_zh: string;
  label_en: string;
  counts: number[];
  recent_count: number;
  prev_count: number;
  total_count: number;
  delta_pct: number;
  trend: "surging" | "rising" | "steady" | "cooling";
  code_ratio: number;
  paper_keys: string[];
}

export interface ConvergenceCell {
  row_pillar: string;
  col_pillar: string;
  is_diagonal: boolean;
  count: number;
  paper_keys: string[];
}

export interface GraphEvolutionLogItem {
  id: number;
  week_key: string;
  trigger_source: string;
  synthesis_mode: "llm" | "semantic" | string;
  reviewed_papers_count: number;
  added_ontology_nodes: number;
  added_ontology_edges: number;
  added_lineage_edges: number;
  linked_papers_updated: number;
  headline_zh: string;
  headline_en: string;
  summary_zh: string;
  summary_en: string;
  created_at: string | null;
}

export interface GraphEvolutionStatus {
  current_week: string;
  ai_ready: boolean;
  total_ai_reviews: number;
  pending_ai_reviewed_changes: number;
  latest_log: GraphEvolutionLogItem | null;
  history: GraphEvolutionLogItem[];
}

export interface PulseDashboardResponse {
  granularity: string;
  pillars: string[];
  buckets: PulseBucket[];
  subtopic_momentum: SubtopicMomentumRow[];
  convergence_matrix: ConvergenceCell[];
  digest: {
    zh: { headline: string; summary: string };
    en: { headline: string; summary: string };
    highlight_keys: string[];
    top_bridge: { pillar_a: string; pillar_b: string; count: number };
  };
  evolution?: GraphEvolutionStatus;
  papers_map: Record<string, ArtifactItem>;
  total_tracked: number;
}

export interface RecentDossierItem {
  canonical_key: string;
  short_title: string;
  title: string;
  primary_pillar: string;
  total_score: number;
  equation_count: number;
  code_count: number;
  reviewed_at: string | null;
}

export interface RadarStats {
  sources_scanned: number;
  enabled_sources_count?: number;
  total_sources_count?: number;
  total_kept?: number;
  deep_dive_count: number;
  radar_count: number;
  reviewed_count: number;
  bilingual_resonance_count: number;
  code_backed_count?: number;
  filtered_noise_count: number;
  lineage_edge_count?: number;
  ontology_node_count?: number;
  ontology_edge_count?: number;
  hypothesis_count?: number;
  note_count?: number;
  pillar_counts: Record<string, number>;
  recent_dossiers?: RecentDossierItem[];
}

export interface EquationItem {
  env: string;
  label: string;
  latex: string;
}

export interface CodeSnippet {
  repo: string;
  path: string;
  url: string;
  language: string;
  code: string;
}

export interface DeepReviewData {
  id: number;
  artifact_id: number;
  extraction_mode: string;
  review_mode: string;
  deconstruction_md: string;
  critique_md: string;
  synthesis_md: string;
  deconstruction_en_md: string;
  critique_en_md: string;
  synthesis_en_md: string;
  hypotheses: Array<{
    title: string;
    title_en?: string;
    bridged_pillars: string[];
    core_claim: string;
    core_claim_en?: string;
    toy_experiment_design: string;
    toy_experiment_design_en?: string;
    falsification_criterion: string;
    falsification_criterion_en?: string;
  }>;
  extracted_equations: EquationItem[];
  extracted_code: CodeSnippet[];
  vault_path: string | null;
  reviewed_at: string | null;
}

export interface HypothesisItem {
  id: number;
  source_canonical_key: string;
  title: string;
  title_en: string;
  bridged_pillars: string[];
  core_claim: string;
  core_claim_en: string;
  toy_experiment_design: string;
  toy_experiment_design_en: string;
  falsification_criterion: string;
  falsification_criterion_en: string;
  status: "proposed" | "queued" | "validated" | "falsified";
  researcher_notes: string;
  created_at: string | null;
  updated_at: string | null;
}

export interface ResearchNotePaperBrief {
  canonical_key: string;
  short_moniker: string;
  title: string;
  title_zh?: string;
  primary_pillar: string;
  subtopic: string;
  subtopic_en: string;
  published_ym: string;
  has_review: boolean;
}

export interface ResearchNoteItem {
  id: number;
  canonical_key: string | null;
  section_key: string;
  anchor_quote: string;
  title: string;
  content_md: string;
  tags: string[];
  is_pinned: boolean;
  paper: ResearchNotePaperBrief | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface NotesListResponse {
  items: ResearchNoteItem[];
  total: number;
  all_tags: Array<{ tag: string; count: number }>;
}

export interface ArtifactDetailResponse {
  artifact: ArtifactItem;
  review: DeepReviewData | null;
  notes: ResearchNoteItem[];
  lineage: {
    predecessors: LineageEdgeItem[];
    successors: LineageEdgeItem[];
  };
  hypotheses: HypothesisItem[];
  has_eprint_cache: boolean;
  vertex_ready: boolean;
}

export interface EraColumn {
  index: number;
  short: string;
  label: string;
  label_en: string;
}

export interface FeaturedLineageSpine {
  key: string;
  zh: string;
  en: string;
  chain: string;
  pillar?: string;
}

export interface LineageAtlasResponse {
  eras: EraColumn[];
  nodes: ArtifactItem[];
  edges: LineageEdgeItem[];
  total_connected_nodes?: number;
  max_nodes?: number;
  ego?: {
    focus_key: string;
    ancestor_keys: string[];
    descendant_keys: string[];
    active_edge_ids: number[];
    spine: Array<{
      role: "ancestor" | "focus" | "descendant";
      node: ArtifactItem;
      incoming_deltas: LineageEdgeItem[];
    }>;
  } | null;
  featured_spines?: FeaturedLineageSpine[];
  evolution?: GraphEvolutionStatus;
}

export interface WorkbenchSourceItem {
  source_id: string;
  family: string;
  name: string;
  name_en: string;
  lang: string;
  kind: string;
  url: string;
  enabled: boolean;
  is_custom: boolean;
  last_run: {
    status: string;
    items_fetched: number;
    items_kept: number;
    items_filtered: number;
    error_message: string | null;
    ran_at: string | null;
  } | null;
}

export interface WorkbenchSettingsResponse {
  preferences: {
    locale: "zh" | "en";
    theme?: "light" | "dark" | "system";
    title_display: "original" | "bilingual";
    default_inspector_open: boolean;
  };
  sources: WorkbenchSourceItem[];
  filtered_items: ArtifactItem[];
  deep_read_skill?: {
    instructions_md: string;
    has_stored_api_key: boolean;
    masked_api_key: string;
  };
  runtime: {
    database_backend: string;
    vault_dir: string;
    gcs_bucket: string | null;
    vertex_ready: boolean;
    triage_model: string;
    deep_read_model: string;
  };
}

export interface OntologyEra {
  index: number;
  short_zh: string;
  short_en: string;
  subtitle_zh: string;
  subtitle_en: string;
}

export interface OntologyLane {
  id: string;
  name_zh: string;
  name_en: string;
  desc_zh: string;
  desc_en: string;
  hex: string;
}

export interface OntologyLinkedPaper {
  canonical_key: string;
  short_moniker: string;
  title: string;
  title_zh: string;
  headline_en?: string;
  primary_pillar: string;
  published_ym: string;
  has_review: boolean;
}

export interface OntologyNode {
  id: string;
  lane: string;
  era_index: number;
  year_hint: string;
  is_modern_synthesis: boolean;
  source_mode?: "seed" | "ai_evolved" | string;
  name_zh: string;
  name_en: string;
  short_zh: string;
  short_en: string;
  subtitle_zh: string;
  subtitle_en: string;
  formula: string;
  demystified_zh: string;
  demystified_en: string;
  role_zh: string;
  role_en: string;
  properties_zh: string[];
  properties_en: string[];
  why_important_zh: string;
  why_important_en: string;
  limitations_zh: string;
  limitations_en: string;
  paper_keys: string[];
  linked_papers: OntologyLinkedPaper[];
}

export interface OntologyEdge {
  id: number;
  from_id: string;
  to_id: string;
  relation: "generalizes" | "recombines" | "fixes_bottleneck" | "dual_of";
  delta_zh: string;
  delta_en: string;
  source_mode?: string;
}

export interface OntologySpotlightItem {
  id: string;
  zh: string;
  en: string;
  lane?: string;
  linked_count?: number;
  source_mode?: string;
}

export interface KnowledgeOntologyResponse {
  eras: OntologyEra[];
  lanes: OntologyLane[];
  nodes: OntologyNode[];
  edges: OntologyEdge[];
  spotlights?: OntologySpotlightItem[];
  evolution?: GraphEvolutionStatus;
}

export interface PipelineConfigData {
  scale_profile: string;
  arxiv_max_per_source: number;
  arxiv_page_size: number;
  openalex_per_query: number;
  dblp_per_query: number;
  s2_search_per_query: number;
  openreview_per_query: number;
  s2_citations_per_seed: number;
  openalex_citations_per_seed: number;
  hf_backfill_weeks: number;
  hf_per_day_limit: number;
  github_per_query: number;
  hn_per_query: number;
  rss_limit_per_feed: number;
  concurrency: number;
  request_timeout_sec: number;
  enable_cursor_backfill?: boolean;
  max_dynamic_snowball_seeds?: number;
  min_admission_score: number;
  require_abstract_min_chars: number;
  auto_wire_lineage: boolean;
  auto_distill_headlines: boolean;
  custom_negative_keywords: string[];
  custom_boost_keywords: string[];
  auto_sync_enabled: boolean;
  auto_sync_interval_hours: number;
}

export interface EntityResolutionTelemetry {
  raw_candidates?: number;
  unique_entities_after_batch_er?: number;
  exact_id_merges?: number;
  title_fingerprint_merges?: number;
  fuzzy_title_author_merges?: number;
  semantic_abstract_merges?: number;
  db_canonical_promotions?: number;
  retroactive_db_merges?: number;
  bilingual_mentions_linked?: number;
  er_elapsed_ms?: number;
}

export interface PipelineConsoleResponse {
  config: PipelineConfigData;
  presets: Record<string, { label_zh: string; label_en: string; [k: string]: unknown }>;
  families: Array<{ id: string; name_zh: string; name_en: string }>;
  sources: Array<WorkbenchSourceItem & { query_count: number }>;
  corpus: {
    total_in_db: number;
    kept_papers: number;
    seed_papers: number;
    harvested_papers: number;
    quarantined_count: number;
    lineage_edges: number;
    enabled_sources: number;
    total_sources: number;
    vectors_f16_count?: number;
    watermarks_count?: number;
    by_channel: Record<string, number>;
    by_pillar: Record<string, number>;
    by_type?: Record<string, number>;
    by_namespace?: Record<string, number>;
  };
  lakehouse?: {
    engine: string;
    silver_ready: boolean;
    silver_rows: number;
    silver_size_kb: number;
    bronze_batches: number;
    bronze_rows?: number;
    bronze_size_kb: number;
  };
  worker_jobs?: Array<{
    id: number;
    job_type: string;
    status: string;
    priority: number;
    attempts: number;
    error_message?: string | null;
    created_at?: string | null;
    finished_at?: string | null;
  }>;
  entity_resolution?: EntityResolutionTelemetry & {
    semantic_abstract_merges?: number;
    semantic_mentions_linked?: number;
  };
  recent_runs: Array<{
    id: number;
    source_id: string;
    source_name: string;
    lang: string;
    status: string;
    items_fetched: number;
    items_kept: number;
    items_filtered: number;
    error_message: string | null;
    ran_at: string | null;
  }>;
  quarantine_items: ArtifactItem[];
  runtime: {
    database_backend: string;
    vertex_ready: boolean;
    triage_model: string;
    deep_read_model: string;
  };
}

import {
  getBackendAuthHeaders,
  isTauriDesktop,
  resolveBackendApiUrl,
} from "./connection";
import {
  enqueueOfflineNoteMutation,
  flushOfflineOutbox,
  getCachedGetResponse,
  isCacheableReadPath,
  putCachedGetResponse,
} from "./offlineCache";

export function paperHref(canonicalKey: string): string {
  if (isTauriDesktop()) {
    return `/paper/?key=${encodeURIComponent(canonicalKey)}`;
  }
  return `/papers/${encodeURIComponent(canonicalKey)}`;
}

async function rawSend(path: string, init?: RequestInit): Promise<Response> {
  const targetUrl = resolveBackendApiUrl(path);
  return fetch(targetUrl, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...getBackendAuthHeaders(),
      ...(init?.headers || {}),
    },
    cache: "no-store",
  });
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method || "GET").toUpperCase();

  try {
    const res = await rawSend(path, init);
    if (!res.ok) {
      if (res.status === 401 && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("principia:auth-error"));
      }
      const txt = await res.text();
      throw new Error(txt || `HTTP ${res.status}`);
    }
    const json = (await res.json()) as T;
    if (method === "GET" && isCacheableReadPath(path)) {
      void putCachedGetResponse(path, json);
      void flushOfflineOutbox(async (p, o) => {
        const r = await rawSend(p, o);
        if (!r.ok) throw new Error("flush failed");
      });
    }
    return json;
  } catch (err) {
    // Airplane / Offline Mode Fallback for GET reads and Note writes!
    const isNetworkOffline =
      err instanceof TypeError ||
      (err instanceof Error && /fetch|network|failed/i.test(err.message));

    if (isNetworkOffline && method === "GET" && isCacheableReadPath(path)) {
      const cached = await getCachedGetResponse<T>(path);
      if (cached !== null) {
        return cached;
      }
    }
    if (
      isNetworkOffline &&
      (method === "POST" || method === "PATCH") &&
      path.startsWith("/api/notes") &&
      typeof init?.body === "string"
    ) {
      await enqueueOfflineNoteMutation(path, method, init.body);
      const parsed = JSON.parse(init.body) as Record<string, unknown>;
      return {
        id: Date.now(),
        canonical_key: (parsed.canonical_key as string) || null,
        section_key: (parsed.section_key as string) || "general",
        anchor_quote: (parsed.anchor_quote as string) || "",
        title: (parsed.title as string) || "Offline Note (Pending Sync)",
        content_md: (parsed.content_md as string) || "",
        tags: (parsed.tags as string[]) || [],
        is_pinned: Boolean(parsed.is_pinned),
        paper: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as unknown as T;
    }
    throw err;
  }
}

export async function consumeSSE(
  url: string,
  body: Record<string, unknown> | null,
  onEvent: (data: Record<string, unknown>) => void
): Promise<void> {
  const targetUrl = resolveBackendApiUrl(url);
  const res = await fetch(targetUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...getBackendAuthHeaders(),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok || !res.body) {
    if (res.status === 401 && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("principia:auth-error"));
    }
    throw new Error(`SSE request failed (${res.status})`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() || "";
    for (const part of parts) {
      const line = part.split("\n").find((l) => l.startsWith("data: "));
      if (!line) continue;
      try {
        const parsed = JSON.parse(line.slice(6));
        onEvent(parsed);
      } catch {
        // ignore malformed chunk
      }
    }
  }
}

export interface LiveOperationItem {
  op_id: string;
  op_type: string;
  status: "running" | "completed" | "failed";
  pid: number;
  title_zh: string;
  title_en: string;
  phase_zh: string;
  phase_en: string;
  phase_index: number;
  total_phases: number;
  current: number;
  total: number;
  percent: number;
  rate_per_sec: number;
  eta_sec: number | null;
  elapsed_sec: number;
  current_item: string;
  metrics: Record<string, number | string>;
  started_at: string;
  updated_at: string;
}

export interface LiveTelemetryEvent {
  id: string;
  ts: string;
  pid: number;
  level: "info" | "success" | "warn" | "error";
  stage: string;
  message_zh: string;
  message_en: string;
}

export interface MonitorSourceMatrixItem {
  source_id: string;
  name: string;
  name_en: string;
  family: string;
  kind: string;
  enabled: boolean;
  status: "fetching" | "ok" | "error" | "idle" | "disabled";
  last_fetched: number;
  elapsed_ms: number;
  total_harvested: number;
  cursor: Record<string, number>;
  last_ran_at: string | null;
  error_message: string | null;
}

export interface MonitorJobItem {
  id: number;
  job_type: string;
  status: string;
  priority: number;
  attempts: number;
  worker_pid?: number | null;
  result?: Record<string, unknown>;
  error_message?: string | null;
  created_at?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  duration_sec?: number | null;
  payload?: Record<string, unknown>;
}

export interface RecentIngestedItem {
  canonical_key: string;
  short_moniker: string;
  title: string;
  title_zh: string;
  primary_pillar: string;
  total_score: number;
  has_code: boolean;
  discovered_at: string | null;
}

export interface LiveMissionControlResponse {
  server_time: string;
  busy: boolean;
  live: {
    active_count: number;
    operations: LiveOperationItem[];
    events: LiveTelemetryEvent[];
    updated_at: string | null;
  };
  stages: {
    active_papers: number;
    quarantined_papers: number;
    total_in_db: number;
    fts5_rows: number;
    vectors_count: number;
    silver_rows: number;
    silver_size_kb: number;
    silver_updated_at: string | null;
    bronze_batches: number;
    bronze_size_kb: number;
    enriched_count: number;
    llm_distilled_count: number;
    deep_reads_count: number;
    code_backed_count: number;
    bilingual_count: number;
    lineage_edges_count: number;
    ontology_nodes_count: number;
    notes_count: number;
    pillar_breakdown: Record<string, number>;
    recent_ingested: RecentIngestedItem[];
    entity_resolution: EntityResolutionTelemetry;
    last_graph_evolution_at: string | null;
  };
  queue: {
    counts: {
      queued: number;
      running: number;
      completed: number;
      failed: number;
      cancelled: number;
    };
    jobs: MonitorJobItem[];
    daily_llm_budget: {
      used_today: number;
      daily_limit: number;
      vertex_ready: boolean;
      model: string;
    };
    pipeline_config: {
      scale_profile: string;
      concurrency: number;
      auto_sync_enabled: boolean;
      auto_sync_interval_hours: number;
      enable_cursor_backfill: boolean;
    };
  };
  sources: MonitorSourceMatrixItem[];
  system: {
    node_name: string;
    os: string;
    arch: string;
    uptime_sec: number;
    cpu_cores: number;
    load_avg: [number, number, number];
    rss_mb: number;
    db_backend: string;
    db_size_mb: number;
    wal_size_mb: number;
    wal_active: boolean;
    in_flight_sync_ops: number;
    running_worker_pids: number[];
  };
}

