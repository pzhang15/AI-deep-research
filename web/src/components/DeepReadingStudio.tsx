"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Bookmark,
  Check,
  ChevronDown,
  Copy,
  Eye,
  ExternalLink,
  GitFork,
  Loader2,
  NotebookPen,
  PenLine,
  Pin,
  Plus,
  Quote,
  Settings,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  apiFetch,
  ArtifactDetailResponse,
  consumeSSE,
  paperHref,
  ResearchNoteItem,
} from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { getPillarMeta, RELATION_META, SHACKLE_META } from "@/lib/pillars";
import {
  CollapsibleInspector,
  InspectorToggleButton,
  SmoothCollapse,
} from "./CollapsibleInspector";
import { InlineMathText, MarkdownMath } from "./MarkdownMath";

export function DeepReadingStudio({ canonicalKey }: { canonicalKey: string }) {
  const {
    locale,
    inspectorOpen,
    setInspectorOpen,
    toggleInspector,
    l,
    paperTitle,
    paperSecondaryTitle,
    paperSubtopic,
    paperThesis,
    paperHighlights,
    edgeShortDelta,
  } = useWorkbench();

  const [data, setData] = useState<ArtifactDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showHighlightsRecap, setShowHighlightsRecap] = useState(false);

  // AI Deep-Read distillation execution state
  const [runningDive, setRunningDive] = useState(false);
  const [diveStep, setDiveStep] = useState("");
  const [diveError, setDiveError] = useState<string | null>(null);

  // Integrated Research Notes state
  const [notes, setNotes] = useState<ResearchNoteItem[]>([]);
  const [activeNoteId, setActiveNoteId] = useState<number | null>(null);
  const [editorMode, setEditorMode] = useState<"write" | "preview">("write");
  const [draftTitle, setDraftTitle] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [draftQuote, setDraftQuote] = useState("");
  const [draftSection, setDraftSection] = useState("general");
  const [draftTags, setDraftTags] = useState<string[]>([]);
  const [draftPinned, setDraftPinned] = useState(false);
  const [tagInput, setTagInput] = useState("");
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">("idle");

  // Text selection floating quote capture state
  const [selectionPopup, setSelectionPopup] = useState<{
    text: string;
    x: number;
    y: number;
  } | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const saveTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);

  const syncDraftFromNote = useCallback((note: ResearchNoteItem | null) => {
    dirtyRef.current = false;
    if (!note) {
      setActiveNoteId(null);
      setDraftTitle("");
      setDraftContent("");
      setDraftQuote("");
      setDraftSection("general");
      setDraftTags([]);
      setDraftPinned(false);
      return;
    }
    setActiveNoteId(note.id);
    setDraftTitle(note.title);
    setDraftContent(note.content_md);
    setDraftQuote(note.anchor_quote);
    setDraftSection(note.section_key || "general");
    setDraftTags(note.tags || []);
    setDraftPinned(note.is_pinned);
  }, []);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<ArtifactDetailResponse>(
        `/api/artifacts/${encodeURIComponent(canonicalKey)}/detail`
      );
      setData(res);
      const loadedNotes = res.notes || [];
      setNotes(loadedNotes);
      syncDraftFromNote(loadedNotes[0] || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [canonicalKey, syncDraftFromNote]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  // Debounced auto-save for active note
  useEffect(() => {
    if (!dirtyRef.current || activeNoteId === null) return;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);

    setSaveStatus("saving");
    saveTimerRef.current = window.setTimeout(async () => {
      try {
        const updated = await apiFetch<ResearchNoteItem>(
          `/api/notes/${activeNoteId}`,
          {
            method: "PATCH",
            body: JSON.stringify({
              title: draftTitle,
              content_md: draftContent,
              anchor_quote: draftQuote,
              section_key: draftSection,
              tags: draftTags,
              is_pinned: draftPinned,
            }),
          }
        );
        dirtyRef.current = false;
        setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
        setSaveStatus("saved");
        window.dispatchEvent(new CustomEvent("observatory:refresh"));
      } catch {
        setSaveStatus("idle");
      }
    }, 600);

    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [
    activeNoteId,
    draftTitle,
    draftContent,
    draftQuote,
    draftSection,
    draftTags,
    draftPinned,
  ]);

  const handleCreateNote = useCallback(
    async (opts?: { quote?: string; section?: string; initialTitle?: string }) => {
      const created = await apiFetch<ResearchNoteItem>("/api/notes", {
        method: "POST",
        body: JSON.stringify({
          canonical_key: canonicalKey,
          section_key: opts?.section || "general",
          anchor_quote: opts?.quote || "",
          title:
            opts?.initialTitle ||
            (data
              ? l(
                  `${data.artifact.short_moniker} 精读批注`,
                  `${data.artifact.short_moniker} Reading Note`
                )
              : l("新建精读笔记", "New Reading Note")),
          content_md: "",
          tags: data ? [data.artifact.short_moniker] : [],
          is_pinned: false,
        }),
      });
      setNotes((prev) => [created, ...prev]);
      syncDraftFromNote(created);
      setEditorMode("write");
      setInspectorOpen(true);
      setSaveStatus("saved");
      window.dispatchEvent(new CustomEvent("observatory:refresh"));
      window.setTimeout(() => textareaRef.current?.focus(), 140);
    },
    [canonicalKey, data, l, setInspectorOpen, syncDraftFromNote]
  );

  const handleDeleteNote = async (id: number) => {
    await apiFetch(`/api/notes/${id}`, { method: "DELETE" });
    const remaining = notes.filter((n) => n.id !== id);
    setNotes(remaining);
    syncDraftFromNote(remaining[0] || null);
    window.dispatchEvent(new CustomEvent("observatory:refresh"));
  };

  const handleQuoteSelection = useCallback(
    async (quoteText: string, section = "general") => {
      const clean = quoteText.replace(/\s+/g, " ").trim().slice(0, 360);
      if (!clean) return;
      setSelectionPopup(null);
      window.getSelection()?.removeAllRanges();

      if (activeNoteId !== null && !draftQuote) {
        dirtyRef.current = true;
        setDraftQuote(clean);
        setDraftSection(section);
        setEditorMode("write");
        setInspectorOpen(true);
        window.setTimeout(() => textareaRef.current?.focus(), 120);
      } else {
        await handleCreateNote({ quote: clean, section });
      }
    },
    [activeNoteId, draftQuote, handleCreateNote, setInspectorOpen]
  );

  // Detect mouse text selection inside monograph container
  const handleMonographMouseUp = () => {
    const sel = window.getSelection();
    const text = sel?.toString().trim() || "";
    if (text.length < 10) {
      setSelectionPopup(null);
      return;
    }
    try {
      const range = sel!.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      setSelectionPopup({
        text,
        x: rect.left + rect.width / 2,
        y: Math.max(56, rect.top - 10),
      });
    } catch {
      setSelectionPopup(null);
    }
  };

  const copyId = () => {
    navigator.clipboard.writeText(canonicalKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const toggleBookmark = async () => {
    if (!data) return;
    const res = await apiFetch<{ canonical_key: string; is_bookmarked: boolean }>(
      `/api/papers/${encodeURIComponent(canonicalKey)}/bookmark`,
      { method: "POST" }
    );
    setData({
      ...data,
      artifact: { ...data.artifact, is_bookmarked: res.is_bookmarked },
    });
  };

  const triggerDeepDive = async () => {
    if (runningDive) return;
    setRunningDive(true);
    setDiveError(null);
    setDiveStep(l("正在连接 AI 精读引擎...", "Connecting to AI Deep-Read Engine..."));
    try {
      let errText = "";
      await consumeSSE(
        `/api/artifacts/${encodeURIComponent(canonicalKey)}/deep-dive`,
        null,
        (evt) => {
          if (evt.event === "progress") {
            setDiveStep(`${evt.step}: ${evt.message}`);
          } else if (evt.event === "error") {
            errText = String(evt.message || "");
          }
        }
      );
      if (errText) {
        setDiveError(errText);
      } else {
        await loadDetail();
        window.dispatchEvent(new CustomEvent("observatory:refresh"));
      }
    } catch (e) {
      setDiveError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunningDive(false);
      setDiveStep("");
    }
  };

  const addTag = () => {
    const t = tagInput.trim();
    if (!t || draftTags.includes(t)) {
      setTagInput("");
      return;
    }
    dirtyRef.current = true;
    setDraftTags([...draftTags, t]);
    setTagInput("");
  };

  if (loading) {
    return (
      <div className="flex h-full w-full items-center justify-center gap-2 text-sm text-[var(--ink-secondary)]">
        <Loader2 className="h-4 w-4 animate-spin" />
        {l("正在铺展 AI 精读工作台...", "Opening AI Deep Reading Studio...")}
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-20 text-sm text-[var(--ink-secondary)]">
        {l("未找到文献", "Paper not found")} <code>{canonicalKey}</code>：{error}
      </div>
    );
  }

  const { artifact, review, lineage, vertex_ready } = data;
  const pm = getPillarMeta(artifact.primary_pillar);
  const hl = paperHighlights(artifact);
  const secondaryTitle = paperSecondaryTitle(artifact);
  const labs = artifact.enrichment?.scholar?.labs || [];
  const cites = artifact.enrichment?.scholar?.citation_count || 0;

  const deconMd =
    locale === "zh"
      ? review?.deconstruction_md || ""
      : review?.deconstruction_en_md || review?.deconstruction_md || "";
  const critMd =
    locale === "zh"
      ? review?.critique_md || ""
      : review?.critique_en_md || review?.critique_md || "";
  const synthMd =
    locale === "zh"
      ? review?.synthesis_md || ""
      : review?.synthesis_en_md || review?.synthesis_md || "";

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* Floating Text-Selection "Quote to Note" Pill */}
      {selectionPopup && (
        <button
          type="button"
          style={{
            left: `${selectionPopup.x}px`,
            top: `${selectionPopup.y}px`,
            transform: "translate(-50%, -100%)",
          }}
          onMouseDown={(e) => {
            e.preventDefault();
            handleQuoteSelection(selectionPopup.text, "selection");
          }}
          className="fixed z-50 inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--ink-primary)] px-3 py-1.5 text-xs font-medium text-[var(--bg-canvas)] shadow-lg hover:opacity-95 animate-workbench-in"
        >
          <Quote className="h-3 w-3 text-[var(--accent-terracotta)]" />
          <span>{l("摘录至研究笔记", "Quote to Note")}</span>
        </button>
      )}

      {/* Left/Center Main Independent Scroll Stage */}
      <div className="flex-1 min-w-0 h-full overflow-y-auto">
        {/* Sticky Reading Toolbar */}
        <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/92 backdrop-blur-md px-5 sm:px-8 h-13 text-xs text-[var(--ink-secondary)]">
          <div className="flex items-center gap-4">
            <Link
              href="/papers"
              className="inline-flex items-center gap-1.5 hover:text-[var(--ink-primary)] transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {l("文献工作台", "Papers")}
            </Link>
            <span className="text-[var(--border-strong)]">·</span>
            <Link
              href={`/lineage?focus=${encodeURIComponent(artifact.canonical_key)}`}
              className="inline-flex items-center gap-1.5 hover:text-[var(--accent-terracotta)] transition-colors"
            >
              <GitFork className="h-3.5 w-3.5" />
              {l("演化族谱定位", "Lineage")}
            </Link>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleBookmark}
              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] transition-colors ${
                artifact.is_bookmarked
                  ? "border-[var(--accent-terracotta)]/40 bg-[var(--accent-terracotta)]/10 text-[var(--accent-terracotta)]"
                  : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-body)] hover:border-[var(--ink-primary)]"
              }`}
            >
              <Bookmark
                className="h-3 w-3"
                fill={artifact.is_bookmarked ? "currentColor" : "none"}
              />
              <span>{artifact.is_bookmarked ? l("已收藏", "Saved") : l("收藏", "Save")}</span>
            </button>

            <button
              type="button"
              onClick={copyId}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-[11px] text-[var(--ink-body)] hover:border-[var(--ink-primary)] transition-colors"
            >
              {copied ? (
                <Check className="h-3 w-3 text-[var(--accent-sage)]" />
              ) : (
                <Copy className="h-3 w-3 text-[var(--ink-muted)]" />
              )}
              <span>{copied ? l("已复制", "Copied") : artifact.canonical_key}</span>
            </button>

            <a
              href={artifact.primary_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-[11px] text-[var(--ink-body)] hover:border-[var(--ink-primary)] transition-colors"
            >
              {l("源链接", "Source")} <ExternalLink className="h-3 w-3" />
            </a>

            {artifact.github_repo && (
              <a
                href={`https://github.com/${artifact.github_repo}`}
                target="_blank"
                rel="noreferrer"
                className="hidden md:inline-flex items-center gap-1 rounded-md border border-[var(--accent-sage)]/35 bg-[var(--accent-sage)]/10 px-2.5 py-1 font-mono text-[11px] text-[var(--accent-sage)] hover:underline"
              >
                {artifact.github_repo} <ExternalLink className="h-3 w-3" />
              </a>
            )}

            <InspectorToggleButton
              open={inspectorOpen}
              onToggle={toggleInspector}
              label={
                inspectorOpen
                  ? l(`收起笔记 (${notes.length})`, `Hide Notes (${notes.length})`)
                  : l(`精读笔记 (${notes.length})`, `Notes (${notes.length})`)
              }
            />
          </div>
        </div>

        <div className="mx-auto max-w-[1140px] px-5 sm:px-8 py-7 space-y-7 animate-workbench-in">
          {/* Monograph Masthead */}
          <header className="mx-auto max-w-3xl space-y-4">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--ink-secondary)]">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: pm.hex }}
              />
              <span className="font-medium text-[var(--ink-primary)]">
                {locale === "zh" ? pm.nameZh : pm.nameEn}
              </span>
              <span>·</span>
              <span>{paperSubtopic(artifact)}</span>
              <span>·</span>
              <span className="font-mono">{artifact.published_ym}</span>
              {cites > 0 && (
                <>
                  <span>·</span>
                  <span className="font-mono">
                    {cites.toLocaleString()} {l("次引用", "citations")}
                  </span>
                </>
              )}
              {review && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-sage)]/12 px-2.5 py-0.5 font-medium text-[11px] text-[var(--accent-sage)]">
                  <Sparkles className="h-3 w-3" />
                  {l("AI 深度提炼手稿", "AI-Distilled Monograph")}
                </span>
              )}
            </div>

            <h1 className="font-serif-editorial text-2xl sm:text-[31px] font-semibold leading-[1.25] text-[var(--ink-primary)]">
              {paperTitle(artifact)}
            </h1>
            {secondaryTitle && (
              <div className="text-sm text-[var(--ink-secondary)]">{secondaryTitle}</div>
            )}

            {(labs.length > 0 || artifact.authors) && (
              <p className="text-[13.5px] leading-relaxed text-[var(--ink-secondary)]">
                {labs.length > 0 && (
                  <strong className="font-medium text-[var(--ink-body)]">
                    {labs.join(" · ")} —{" "}
                  </strong>
                )}
                {artifact.authors}
              </p>
            )}

            {/* Smooth Accordion AI Highlights Recap (Only shown as compact bar when full monograph exists) */}
            {review && (
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-panel)] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowHighlightsRecap((v) => !v)}
                  className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs text-[var(--ink-body)] hover:text-[var(--ink-primary)] transition-colors"
                >
                  <span className="min-w-0 pr-3">
                    <strong className="font-mono text-[10.5px] uppercase tracking-wider text-[var(--ink-muted)] mr-2">
                      {l("AI 核心提要", "AI Thesis")}
                    </strong>
                    <span>
                      <InlineMathText text={paperThesis(artifact)} />
                    </span>
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-[var(--ink-secondary)] transition-transform duration-300 ${
                      showHighlightsRecap ? "rotate-180" : ""
                    }`}
                  />
                </button>

                <SmoothCollapse open={showHighlightsRecap}>
                  <div className="grid grid-cols-1 gap-4 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-4 text-xs leading-relaxed md:grid-cols-3">
                    <div>
                      <div className="font-semibold text-[var(--ink-primary)] mb-1">
                        {l("01 · 针对局限", "01 · Bottleneck")}
                      </div>
                      <p className="text-[var(--ink-secondary)]">
                        <InlineMathText text={hl.bottleneck} />
                      </p>
                    </div>
                    <div>
                      <div className="font-semibold text-[var(--ink-primary)] mb-1">
                        {l("02 · 机制增量 Δ", "02 · Mechanism Delta")}
                      </div>
                      <p className="text-[var(--ink-body)]">
                        <InlineMathText text={hl.mechanism_delta} />
                      </p>
                    </div>
                    <div>
                      <div className="font-semibold text-[var(--ink-primary)] mb-1">
                        {l("03 · 实证结论与边界", "03 · Verdict & Limits")}
                      </div>
                      <p className="text-[var(--ink-secondary)]">
                        <InlineMathText text={hl.empirical_verdict} />
                      </p>
                    </div>
                  </div>
                </SmoothCollapse>
              </div>
            )}
          </header>

          {/* Main Reading Sanctuary: Sticky Outline + Pure AI Monograph (ZERO Raw Abstract / ZERO Raw Scraped Equations) */}
          <div className="flex flex-col xl:flex-row gap-8 items-start">
            {/* Left Sticky Outline & Lineage Context */}
            <aside className="hidden xl:block w-48 shrink-0 xl:sticky xl:top-20 space-y-6 text-xs">
              {review && (
                <div className="space-y-2">
                  <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--ink-muted)]">
                    {l("AI 精读结构", "Monograph Outline")}
                  </div>
                  <nav className="space-y-1.5 border-l border-[var(--border-hairline)] pl-3 text-[var(--ink-secondary)]">
                    <a
                      href="#sec-first-principles"
                      className="block hover:text-[var(--ink-primary)] transition-colors"
                    >
                      {l("§ 01 · 第一性原理与机制", "§ 01 · First Principles")}
                    </a>
                    <a
                      href="#sec-critique"
                      className="block hover:text-[var(--ink-primary)] transition-colors"
                    >
                      {l("§ 02 · 实证结论与边界", "§ 02 · Empirical Verdict")}
                    </a>
                    <a
                      href="#sec-synthesis"
                      className="block hover:text-[var(--ink-primary)] transition-colors"
                    >
                      {l("§ 03 · 谱系定位与启示", "§ 03 · Lineage & Takeaways")}
                    </a>
                  </nav>
                  <p className="pt-1 text-[11px] leading-relaxed text-[var(--ink-muted)]">
                    {l(
                      "提示：划选正文中任意句子可一键摘录至右侧笔记。",
                      "Tip: Highlight any sentence to quote it directly into your notes."
                    )}
                  </p>
                </div>
              )}

              {(lineage.predecessors.length > 0 || lineage.successors.length > 0) && (
                <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
                  <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--ink-muted)]">
                    {l("上下游文献对照", "Lineage Context")}
                  </div>

                  {lineage.predecessors.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] text-[var(--ink-muted)]">
                        {l("← 前驱文献", "← Predecessors")}
                      </div>
                      {lineage.predecessors.map((edge) => (
                        <Link
                          key={edge.id}
                          href={paperHref(edge.from_key)}
                          className="block rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 hover:border-[var(--accent-terracotta)] transition-colors"
                        >
                          <div className="font-medium text-[var(--ink-primary)]">
                            {edge.node?.short_moniker || edge.from_key}
                          </div>
                          <div className="mt-0.5 text-[10.5px] text-[var(--ink-secondary)] line-clamp-2">
                            Δ {edgeShortDelta(edge)}
                          </div>
                        </Link>
                      ))}
                    </div>
                  )}

                  {lineage.successors.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] text-[var(--ink-muted)]">
                        {l("后续衍生 →", "Successors →")}
                      </div>
                      {lineage.successors.map((edge) => {
                        const rel =
                          RELATION_META[edge.relation_type] || RELATION_META.extends;
                        return (
                          <Link
                            key={edge.id}
                            href={paperHref(edge.to_key)}
                            className="block rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 hover:border-[var(--accent-terracotta)] transition-colors"
                          >
                            <div className="font-medium text-[var(--ink-primary)]">
                              {edge.node?.short_moniker || edge.to_key}
                            </div>
                            <div className="mt-0.5 text-[10.5px] text-[var(--ink-secondary)] line-clamp-2">
                              {locale === "zh" ? rel.badgeZh : rel.badgeEn} ·{" "}
                              {edgeShortDelta(edge)}
                            </div>
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </aside>

            {/* Center Monograph Column */}
            <div
              onMouseUp={handleMonographMouseUp}
              className="flex-1 min-w-0 w-full max-w-3xl mx-auto space-y-7 pb-16"
            >
              {!review ? (
                /* Strict AI-Refined Gate: ZERO Raw Abstract Dump! Only AI-synthesized takeaways + AI Deep-Read Trigger */
                <div className="space-y-6">
                  <div className="card-elevated rounded-2xl p-6 sm:p-8 space-y-4">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-2 max-w-xl">
                        <div className="inline-flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-widest text-[var(--accent-terracotta)]">
                          <Sparkles className="h-3.5 w-3.5" />
                          {l("待 AI 全文深度精读", "Pending Full-Text AI Distillation")}
                        </div>
                        <h2 className="font-serif-editorial text-lg sm:text-xl font-semibold text-[var(--ink-primary)]">
                          {l(
                            "本篇尚未执行全文级 AI 精读提炼（精读室不展示未加工原文）",
                            "Full-Text AI Monograph Not Yet Distilled (Raw Text Suppressed)"
                          )}
                        </h2>
                        <p className="text-xs leading-relaxed text-[var(--ink-secondary)]">
                          {diveStep ||
                            l(
                              "下方已展示管线提炼的结构化重点速览。如需阅读完整三幕式 AI 深度精读手稿，请点击右侧按钮交由 AI 精读协议阅读全文并提炼核心机制与实证边界。",
                              "Structured AI takeaways are shown below. Click to run the Deep-Read Skill protocol on the full manuscript for a complete 3-act distilled monograph."
                            )}
                        </p>
                      </div>

                      <div className="flex flex-col items-stretch sm:items-end gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={runningDive}
                          onClick={triggerDeepDive}
                          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--ink-primary)] px-4 py-2.5 text-xs font-medium text-[var(--bg-canvas)] hover:opacity-90 transition-all disabled:opacity-50"
                        >
                          {runningDive ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="h-3.5 w-3.5 text-[var(--accent-terracotta)]" />
                          )}
                          <span>
                            {runningDive
                              ? l("AI 正在深度研读...", "Distilling with AI...")
                              : l("启动 AI 深度精读", "Distill with AI")}
                          </span>
                        </button>

                        {!vertex_ready && (
                          <Link
                            href="/settings"
                            className="inline-flex items-center gap-1 text-[11px] text-[var(--accent-terracotta)] hover:underline"
                          >
                            <Settings className="h-3 w-3" />
                            <span>
                              {l(
                                "需先在设置中填入 API Key / Skill →",
                                "Configure API Key / Skill in Settings →"
                              )}
                            </span>
                          </Link>
                        )}
                      </div>
                    </div>

                    {diveError && (
                      <div className="rounded-xl border border-[var(--accent-terracotta)]/40 bg-[var(--accent-terracotta)]/10 px-4 py-3 text-xs leading-relaxed text-[var(--ink-primary)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <span>{diveError.replace(/^AI_CREDENTIALS_REQUIRED:\s*/, "")}</span>
                        <Link
                          href="/settings"
                          className="shrink-0 inline-flex items-center gap-1 font-medium text-[var(--accent-terracotta)] underline underline-offset-4"
                        >
                          {l("前往设置配置 →", "Open Settings →")}
                        </Link>
                      </div>
                    )}
                  </div>

                  {/* AI-Distilled Structured Takeaways (100% AI-processed, zero raw English abstract dump) */}
                  <section className="card-elevated rounded-2xl p-6 sm:p-8 space-y-5">
                    <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
                      <span className="font-mono text-[10.5px] uppercase tracking-widest text-[var(--ink-muted)]">
                        {l("AI 结构化核心提炼", "AI-Distilled Executive Takeaways")}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handleQuoteSelection(hl.executive_summary, "highlights")
                        }
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors"
                      >
                        <NotebookPen className="h-3 w-3" />
                        <span>{l("记入笔记", "Add Note")}</span>
                      </button>
                    </div>

                    <p className="font-serif-editorial text-[16.5px] leading-[1.78] text-[var(--ink-primary)]">
                      <InlineMathText text={hl.executive_summary} />
                    </p>

                    <div className="grid grid-cols-1 gap-4 pt-1 md:grid-cols-3 text-[13px] leading-relaxed">
                      <div className="rounded-xl bg-[var(--bg-subtle)]/70 p-4 space-y-1.5">
                        <div className="font-mono text-[10.5px] uppercase tracking-wider text-[var(--ink-muted)]">
                          {l("01 · 针对局限", "01 · Bottleneck")}
                        </div>
                        <p className="text-[var(--ink-body)]">
                          <InlineMathText text={hl.bottleneck} />
                        </p>
                      </div>
                      <div className="rounded-xl bg-[var(--bg-subtle)]/70 p-4 space-y-1.5">
                        <div className="font-mono text-[10.5px] uppercase tracking-wider text-[var(--accent-terracotta)]">
                          {l("02 · 机制增量 Δ", "02 · Mechanism Delta")}
                        </div>
                        <p className="text-[var(--ink-primary)]">
                          <InlineMathText text={hl.mechanism_delta} />
                        </p>
                      </div>
                      <div className="rounded-xl bg-[var(--bg-subtle)]/70 p-4 space-y-1.5">
                        <div className="font-mono text-[10.5px] uppercase tracking-wider text-[var(--ink-muted)]">
                          {l("03 · 实证结论与边界", "03 · Verdict & Limits")}
                        </div>
                        <p className="text-[var(--ink-body)]">
                          <InlineMathText text={hl.empirical_verdict} />
                        </p>
                      </div>
                    </div>

                    {artifact.shackles.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 pt-2">
                        {artifact.shackles.map((sh) => {
                          const sm = SHACKLE_META[sh];
                          return (
                            <span
                              key={sh}
                              className="rounded-md bg-[var(--bg-subtle)] px-2.5 py-1 text-[11px] text-[var(--ink-secondary)]"
                            >
                              {sm ? (locale === "zh" ? sm.zh : sm.en) : sh}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </div>
              ) : (
                /* Pure 3-Act AI-Distilled Monograph */
                <div className="space-y-7">
                  <section
                    id="sec-first-principles"
                    className="card-elevated rounded-2xl p-6 sm:p-9 space-y-4 scroll-mt-20"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-mono text-[10.5px] uppercase tracking-widest text-[var(--accent-terracotta)]">
                        {l("§ 01 · 第一性原理与核心机制", "§ 01 · First Principles & Mechanism")}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          handleCreateNote({
                            section: "first_principles",
                            initialTitle: `${artifact.short_moniker} · ${l("核心机制笔记", "Mechanism Note")}`,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors"
                      >
                        <Plus className="h-3 w-3" />
                        <span>{l("本节批注", "Note")}</span>
                      </button>
                    </div>
                    <MarkdownMath content={deconMd} />
                  </section>

                  <section
                    id="sec-critique"
                    className="card-elevated rounded-2xl p-6 sm:p-9 space-y-4 scroll-mt-20"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-mono text-[10.5px] uppercase tracking-widest text-[var(--accent-terracotta)]">
                        {l("§ 02 · 关键实证与规模化边界", "§ 02 · Empirical Verdict & Boundaries")}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          handleCreateNote({
                            section: "critique",
                            initialTitle: `${artifact.short_moniker} · ${l("实证与边界审视", "Empirical Audit")}`,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors"
                      >
                        <Plus className="h-3 w-3" />
                        <span>{l("本节批注", "Note")}</span>
                      </button>
                    </div>
                    <MarkdownMath content={critMd} />
                  </section>

                  <section
                    id="sec-synthesis"
                    className="card-elevated rounded-2xl p-6 sm:p-9 space-y-4 scroll-mt-20"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-mono text-[10.5px] uppercase tracking-widest text-[var(--accent-terracotta)]">
                        {l("§ 03 · 演化谱系定位与研究启示", "§ 03 · Lineage Position & Takeaways")}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          handleCreateNote({
                            section: "synthesis",
                            initialTitle: `${artifact.short_moniker} · ${l("延伸思考", "Synthesis Idea")}`,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors"
                      >
                        <Plus className="h-3 w-3" />
                        <span>{l("本节批注", "Note")}</span>
                      </button>
                    </div>
                    <MarkdownMath content={synthMd} />
                  </section>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Right Full-Height (100vh) Integrated Note-Taking Sidepanel (Replaces Ask AI) */}
      <CollapsibleInspector
        open={inspectorOpen}
        onToggle={toggleInspector}
        widthPx={436}
        title={l(`精读研究笔记 (${notes.length})`, `Reading Notes (${notes.length})`)}
        headerActions={
          <div className="flex items-center gap-1">
            <Link
              href="/notes"
              className="rounded-md px-2 py-1 text-[11px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors"
            >
              {l("笔记总览", "All Notes")}
            </Link>
            <button
              type="button"
              onClick={() => handleCreateNote()}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--ink-primary)] px-2 py-1 text-[11px] font-medium text-[var(--bg-canvas)] hover:opacity-90 transition-opacity"
            >
              <Plus className="h-3 w-3" />
              <span>{l("新建", "New")}</span>
            </button>
          </div>
        }
      >
        <div className="flex flex-col h-full space-y-3">
          {/* Paper Note Selector Strip */}
          {notes.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {notes.map((n, idx) => {
                const active = n.id === activeNoteId;
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => syncDraftFromNote(n)}
                    className={`inline-flex max-w-[180px] shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-all ${
                      active
                        ? "border-[var(--accent-terracotta)] bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                        : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]/60 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                    }`}
                  >
                    {n.is_pinned && (
                      <Pin className="h-3 w-3 shrink-0 text-[var(--accent-terracotta)]" />
                    )}
                    <span className="truncate">
                      {n.title || l(`笔记 #${idx + 1}`, `Note #${idx + 1}`)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {activeNoteId === null ? (
            <div className="card-elevated rounded-2xl p-6 text-center space-y-3 my-auto">
              <NotebookPen className="h-6 w-6 mx-auto text-[var(--accent-terracotta)]" />
              <div className="space-y-1">
                <div className="font-serif-editorial text-base font-semibold text-[var(--ink-primary)]">
                  {l("随手记录你的精读洞察", "Capture Your Reading Insights")}
                </div>
                <p className="text-xs leading-relaxed text-[var(--ink-secondary)]">
                  {l(
                    "划选左侧 AI 精读正文即可一键引用段落，或直接新建支持 Markdown 与 LaTeX 公式的研究笔记，自动同步至「研究笔记」总览库。",
                    "Highlight any sentence in the AI monograph to quote it, or create a Markdown + LaTeX note synced to your Notes Overview."
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleCreateNote()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--ink-primary)] px-4 py-2 text-xs font-medium text-[var(--bg-canvas)] hover:opacity-90 transition-opacity"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{l("创建第一条精读笔记", "Start First Note")}</span>
              </button>
            </div>
          ) : (
            <div className="card-elevated rounded-2xl flex-1 flex flex-col overflow-hidden min-h-[460px]">
              {/* Editor Toolbar */}
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 px-3.5 py-2 text-[11px]">
                <div className="inline-flex rounded-md bg-[var(--bg-subtle)] p-0.5">
                  <button
                    type="button"
                    onClick={() => setEditorMode("write")}
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors ${
                      editorMode === "write"
                        ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                        : "text-[var(--ink-secondary)]"
                    }`}
                  >
                    <PenLine className="h-3 w-3" />
                    <span>{l("编辑", "Write")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditorMode("preview")}
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors ${
                      editorMode === "preview"
                        ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                        : "text-[var(--ink-secondary)]"
                    }`}
                  >
                    <Eye className="h-3 w-3" />
                    <span>{l("预览公式", "Preview")}</span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10px] text-[var(--ink-muted)]">
                    {saveStatus === "saving"
                      ? l("保存中…", "Saving…")
                      : saveStatus === "saved"
                      ? l("已自动保存", "Saved")
                      : ""}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      dirtyRef.current = true;
                      setDraftPinned((v) => !v);
                    }}
                    title={l("置顶笔记", "Pin note")}
                    className={`rounded p-1 transition-colors ${
                      draftPinned
                        ? "text-[var(--accent-terracotta)] bg-[var(--accent-terracotta)]/12"
                        : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                    }`}
                  >
                    <Pin className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteNote(activeNoteId)}
                    title={l("删除笔记", "Delete note")}
                    className="rounded p-1 text-[var(--ink-muted)] hover:text-red-500 transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Optional Quoted Snippet Anchor */}
              {draftQuote && (
                <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/40 px-3.5 py-2.5 flex items-start justify-between gap-2">
                  <div className="min-w-0 border-l-2 border-[var(--accent-terracotta)] pl-2.5 text-[11.5px] leading-relaxed text-[var(--ink-secondary)] line-clamp-3">
                    {draftQuote}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      dirtyRef.current = true;
                      setDraftQuote("");
                    }}
                    className="shrink-0 rounded p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}

              {/* Note Title */}
              <div className="border-b border-[var(--border-hairline)] px-3.5 py-2.5">
                <input
                  type="text"
                  value={draftTitle}
                  onChange={(e) => {
                    dirtyRef.current = true;
                    setDraftTitle(e.target.value);
                  }}
                  placeholder={l("笔记标题（如：机制增量与复现灵感）...", "Note title...")}
                  className="w-full bg-transparent font-serif-editorial text-[15px] font-semibold text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
                />
              </div>

              {/* Note Markdown Body or Rendered KaTeX Preview */}
              {editorMode === "write" ? (
                <textarea
                  ref={textareaRef}
                  value={draftContent}
                  onChange={(e) => {
                    dirtyRef.current = true;
                    setDraftContent(e.target.value);
                  }}
                  placeholder={l(
                    "记录你的推导批注、疑问或跨论文联结（支持 Markdown 与 $LaTeX$ 数学公式）...",
                    "Write your critique, derivation notes, or synthesis ideas (Markdown & $LaTeX$ supported)..."
                  )}
                  className="flex-1 w-full resize-none bg-transparent p-3.5 text-[13px] leading-[1.75] text-[var(--ink-body)] placeholder:text-[var(--ink-muted)] focus:outline-none"
                />
              ) : (
                <div className="flex-1 overflow-y-auto p-4">
                  {draftContent.trim() ? (
                    <MarkdownMath content={draftContent} />
                  ) : (
                    <p className="text-xs text-[var(--ink-muted)]">
                      {l("暂无正文内容。", "Nothing written yet.")}
                    </p>
                  )}
                </div>
              )}

              {/* Tags Footer */}
              <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]/35 px-3.5 py-2.5 flex flex-wrap items-center gap-1.5">
                {draftTags.map((tg) => (
                  <span
                    key={tg}
                    className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--ink-secondary)]"
                  >
                    #{tg}
                    <button
                      type="button"
                      onClick={() => {
                        dirtyRef.current = true;
                        setDraftTags(draftTags.filter((x) => x !== tg));
                      }}
                      className="hover:text-[var(--ink-primary)]"
                    >
                      ×
                    </button>
                  </span>
                ))}
                <input
                  type="text"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === ",") {
                      e.preventDefault();
                      addTag();
                    }
                  }}
                  onBlur={addTag}
                  placeholder={l("+ 标签", "+ tag")}
                  className="w-20 bg-transparent text-[11px] text-[var(--ink-body)] placeholder:text-[var(--ink-muted)] focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>
      </CollapsibleInspector>
    </div>
  );
}
