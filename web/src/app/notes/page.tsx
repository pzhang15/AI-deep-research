"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  BookOpen,
  Eye,
  Loader2,
  NotebookPen,
  PenLine,
  Pin,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  apiFetch,
  NotesListResponse,
  paperHref,
  ResearchNoteItem,
} from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { getPillarMeta, pillarColor, PILLARS } from "@/lib/pillars";
import {
  CollapsibleFilterSidebar,
  DynamicFilterOption,
  DynamicMultiSelectDropdown,
  DynamicSelectDropdown,
  FilterSection,
  FilterSidebarToggleButton,
} from "@/components/CollapsibleFilterSidebar";
import {
  CollapsibleInspector,
  InspectorToggleButton,
} from "@/components/CollapsibleInspector";
import { InlineMathText, MarkdownMath } from "@/components/MarkdownMath";

export default function ResearchNotesOverviewPage() {
  const {
    locale,
    resolvedTheme,
    inspectorOpen,
    setInspectorOpen,
    toggleInspector,
    l,
  } = useWorkbench();
  const isDark = resolvedTheme === "dark";

  const [notes, setNotes] = useState<ResearchNoteItem[]>([]);
  const [allTags, setAllTags] = useState<Array<{ tag: string; count: number }>>([]);
  const [loading, setLoading] = useState(true);

  const [filterOpen, setFilterOpen] = useState(true);
  const [filterScope, setFilterScope] = useState<string>("all"); // all | pinned | standalone | P1..P5
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);

  // Right-sidepanel editor state
  const [editorMode, setEditorMode] = useState<"write" | "preview">("preview");
  const [draftTitle, setDraftTitle] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [draftQuote, setDraftQuote] = useState("");
  const [draftTags, setDraftTags] = useState<string[]>([]);
  const [draftPinned, setDraftPinned] = useState(false);
  const [tagInput, setTagInput] = useState("");
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">("idle");

  const dirtyRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const syncDraft = useCallback((n: ResearchNoteItem | null) => {
    dirtyRef.current = false;
    if (!n) {
      setSelectedId(null);
      setDraftTitle("");
      setDraftContent("");
      setDraftQuote("");
      setDraftTags([]);
      setDraftPinned(false);
      return;
    }
    setSelectedId(n.id);
    setDraftTitle(n.title);
    setDraftContent(n.content_md);
    setDraftQuote(n.anchor_quote);
    setDraftTags(n.tags || []);
    setDraftPinned(n.is_pinned);
  }, []);

  const loadNotes = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<NotesListResponse>("/api/notes");
      setNotes(res.items);
      setAllTags(res.all_tags);
      setSelectedId((prev) => {
        const target =
          (prev ? res.items.find((x) => x.id === prev) : null) ||
          res.items[0] ||
          null;
        syncDraft(target);
        return target ? target.id : null;
      });
    } finally {
      setLoading(false);
    }
  }, [syncDraft]);

  useEffect(() => {
    loadNotes();
  }, [loadNotes]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "[") {
        e.preventDefault();
        setFilterOpen((v) => !v);
      } else if (e.key === "]") {
        e.preventDefault();
        toggleInspector();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleInspector]);

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notes.filter((n) => {
      if (filterScope === "pinned" && !n.is_pinned) return false;
      if (filterScope === "standalone" && n.canonical_key !== null) return false;
      if (
        filterScope.startsWith("P") &&
        n.paper?.primary_pillar !== filterScope
      ) {
        return false;
      }
      if (selectedTags.length > 0 && !selectedTags.every((tg) => n.tags.includes(tg))) {
        return false;
      }
      if (q) {
        const hay = `${n.title} ${n.content_md} ${n.anchor_quote} ${n.tags.join(" ")} ${n.paper?.title || ""} ${n.paper?.short_moniker || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [notes, filterScope, selectedTags, search]);

  const selectedNote = useMemo(
    () => notes.find((n) => n.id === selectedId) || null,
    [notes, selectedId]
  );

  // Debounced auto-save
  useEffect(() => {
    if (!dirtyRef.current || selectedId === null) return;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);

    setSaveStatus("saving");
    saveTimerRef.current = window.setTimeout(async () => {
      try {
        const updated = await apiFetch<ResearchNoteItem>(
          `/api/notes/${selectedId}`,
          {
            method: "PATCH",
            body: JSON.stringify({
              title: draftTitle,
              content_md: draftContent,
              anchor_quote: draftQuote,
              tags: draftTags,
              is_pinned: draftPinned,
            }),
          }
        );
        dirtyRef.current = false;
        setNotes((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
        setSaveStatus("saved");
        window.dispatchEvent(new CustomEvent("observatory:refresh"));
      } catch {
        setSaveStatus("idle");
      }
    }, 600);

    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [selectedId, draftTitle, draftContent, draftQuote, draftTags, draftPinned]);

  const handleCreateStandaloneNote = async () => {
    const created = await apiFetch<ResearchNoteItem>("/api/notes", {
      method: "POST",
      body: JSON.stringify({
        canonical_key: null,
        section_key: "general",
        title: l("未命名研究随笔", "Untitled Research Note"),
        content_md: "",
        tags: [],
        is_pinned: false,
      }),
    });
    setNotes((prev) => [created, ...prev]);
    syncDraft(created);
    setEditorMode("write");
    setInspectorOpen(true);
    window.dispatchEvent(new CustomEvent("observatory:refresh"));
    window.setTimeout(() => textareaRef.current?.focus(), 120);
  };

  const handleDeleteNote = async (id: number) => {
    await apiFetch(`/api/notes/${id}`, { method: "DELETE" });
    const nextList = notes.filter((n) => n.id !== id);
    setNotes(nextList);
    syncDraft(nextList[0] || null);
    window.dispatchEvent(new CustomEvent("observatory:refresh"));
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

  const activeFilterCount =
    (search.trim() ? 1 : 0) +
    (filterScope !== "all" ? 1 : 0) +
    selectedTags.length;

  const resetNoteFilters = () => {
    setSearch("");
    setFilterScope("all");
    setSelectedTags([]);
  };

  const scopeOptions = useMemo<DynamicFilterOption<string>[]>(
    () => [
      { value: "all", label: l("全部研究笔记", "All Notes"), count: notes.length },
      {
        value: "pinned",
        label: l("置顶重点笔记", "Pinned Notes"),
        count: notes.filter((n) => n.is_pinned).length,
      },
      {
        value: "standalone",
        label: l("独立综述随笔", "Standalone Notes"),
        count: notes.filter((n) => n.canonical_key === null).length,
      },
      ...PILLARS.map((p) => ({
        value: p.id,
        label: locale === "zh" ? p.shortZh : p.shortEn,
        count: notes.filter((n) => n.paper?.primary_pillar === p.id).length,
        dotColor: pillarColor(p, isDark),
      })),
    ],
    [notes, locale, isDark, l]
  );

  const noteTagOptions = useMemo<DynamicFilterOption<string>[]>(
    () =>
      allTags.map((t) => ({
        value: t.tag,
        label: `#${t.tag}`,
        count: t.count,
      })),
    [allTags]
  );

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* 100vh Left Collapsible Filter Rail & Dynamic Dropdowns */}
      <CollapsibleFilterSidebar
        open={filterOpen}
        onToggle={() => setFilterOpen((v) => !v)}
        onReset={resetNoteFilters}
        activeFilterCount={activeFilterCount}
        title={l("笔记检索过滤栏", "Notes Filter")}
        subtitle={l(
          `匹配 ${filteredNotes.length} / 总计 ${notes.length} 条`,
          `Matched ${filteredNotes.length} / ${notes.length} notes`
        )}
      >
        <FilterSection
          title={l("正文与引文检索", "Keyword Search")}
          collapsible={false}
        >
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={l("检索笔记、公式、关联论文...", "Search notes, formulas...")}
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-7 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-terracotta)] focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </FilterSection>

        <FilterSection title={l("多维分类筛选", "Categorical Facets")}>
          <div className="space-y-2.5">
            <DynamicSelectDropdown
              label={l("归属范围与脉络", "Scope & Stream")}
              value={filterScope}
              options={scopeOptions}
              onChange={setFilterScope}
            />

            {noteTagOptions.length > 0 && (
              <DynamicMultiSelectDropdown
                label={l("笔记主题标签", "Note Tags")}
                selected={selectedTags}
                options={noteTagOptions}
                onToggleValue={(tg) =>
                  setSelectedTags((prev) =>
                    prev.includes(tg) ? prev.filter((x) => x !== tg) : [...prev, tg]
                  )
                }
                onSetValues={setSelectedTags}
                searchable
                placeholder={l(
                  `全部标签 (${noteTagOptions.length})`,
                  `All Tags (${noteTagOptions.length})`
                )}
              />
            )}
          </div>
        </FilterSection>
      </CollapsibleFilterSidebar>

      {/* Center Notes Overview Scrollable Stage */}
      <div className="flex-1 min-w-0 h-full overflow-y-auto">
        <div className="mx-auto max-w-[1200px] px-5 sm:px-8 py-5 space-y-5 animate-workbench-in">
          {/* Header */}
          <header className="flex flex-col gap-3 border-b border-[var(--border-hairline)] pb-3.5 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h1 className="font-serif-editorial text-2xl sm:text-[25px] font-semibold text-[var(--ink-primary)]">
                {l("研究笔记总览", "Research Notes Overview")}
              </h1>
              <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                {l(
                  "汇总你在深度精读与方法论本体中摘录的公式批注、批判审视与跨论文综述随笔",
                  "All reading annotations, mathematical critiques, and cross-paper synthesis notes"
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <FilterSidebarToggleButton
                mobileOnly
                open={filterOpen}
                onToggle={() => setFilterOpen((v) => !v)}
                activeCount={activeFilterCount}
              />

              <button
                type="button"
                onClick={handleCreateStandaloneNote}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--ink-primary)] px-3 py-1.5 font-medium text-[var(--bg-canvas)] hover:opacity-90 transition-opacity"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{l("新建研究随笔", "New Note")}</span>
              </button>

              <InspectorToggleButton
                open={inspectorOpen}
                onToggle={toggleInspector}
              />
            </div>
          </header>

          {/* Notes Masonry / Cards Grid */}
          {loading ? (
            <div className="card-elevated rounded-2xl py-20 flex items-center justify-center gap-2 text-sm text-[var(--ink-secondary)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              {l("正在加载研究笔记库...", "Loading research notes...")}
            </div>
          ) : filteredNotes.length === 0 ? (
            <div className="card-elevated rounded-2xl py-16 px-6 text-center space-y-3">
              <NotebookPen className="h-6 w-6 mx-auto text-[var(--ink-muted)]" />
              <p className="text-xs text-[var(--ink-secondary)]">
                {l(
                  "当前筛选下暂无研究笔记。你可以在任意论文的深度精读界面划选批注，或点击右上角新建随笔。",
                  "No notes match your filters. Highlight passages in any Deep Read or create a standalone note."
                )}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 pb-12">
              {filteredNotes.map((n) => {
                const isSelected = n.id === selectedId;
                const pm = n.paper ? getPillarMeta(n.paper.primary_pillar) : null;
                const previewSnippet = (n.content_md || "")
                  .replace(/^#{1,4}\s+/gm, "")
                  .replace(/^>\s*/gm, "")
                  .trim();
                return (
                  <article
                    key={n.id}
                    onClick={() => {
                      syncDraft(n);
                      setInspectorOpen(true);
                    }}
                    className={`card-elevated rounded-2xl p-5 flex flex-col justify-between gap-4 cursor-pointer transition-all ${
                      isSelected
                        ? "border-[var(--accent-terracotta)] ring-1 ring-[var(--accent-terracotta)]/25"
                        : "hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ink-secondary)]">
                        {n.paper && pm ? (
                          <Link
                            href={paperHref(n.paper.canonical_key)}
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1.5 font-medium text-[var(--ink-primary)] hover:text-[var(--accent-terracotta)] transition-colors truncate"
                          >
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: pm.hex }}
                            />
                            <span className="truncate">{n.paper.short_moniker}</span>
                            <span className="font-mono text-[10.5px] text-[var(--ink-muted)]">
                              ({n.paper.published_ym})
                            </span>
                            <ArrowUpRight className="h-3 w-3 shrink-0 text-[var(--ink-muted)]" />
                          </Link>
                        ) : (
                          <span className="font-mono text-[10.5px] uppercase tracking-wider text-[var(--ink-muted)]">
                            {l("独立研究随笔", "Standalone Note")}
                          </span>
                        )}

                        {n.is_pinned && (
                          <Pin className="h-3.5 w-3.5 shrink-0 text-[var(--accent-terracotta)]" />
                        )}
                      </div>

                      <h2 className="font-serif-editorial text-[16.5px] font-semibold leading-snug text-[var(--ink-primary)]">
                        {n.title || l("未命名笔记", "Untitled Note")}
                      </h2>

                      {n.anchor_quote && (
                        <blockquote className="border-l-2 border-[var(--accent-terracotta)] bg-[var(--bg-subtle)]/65 px-3 py-1.5 rounded-r text-[11.5px] leading-relaxed text-[var(--ink-secondary)] line-clamp-2">
                          <InlineMathText text={n.anchor_quote} />
                        </blockquote>
                      )}

                      <p className="text-[13px] leading-[1.72] text-[var(--ink-body)] line-clamp-4 whitespace-pre-line">
                        {previewSnippet ? (
                          <InlineMathText text={previewSnippet} />
                        ) : (
                          l("点击右侧编辑器补充笔记正文…", "Click to write note content…")
                        )}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5 text-[11px]">
                      <div className="flex flex-wrap items-center gap-1">
                        {n.tags.slice(0, 3).map((tg) => (
                          <span
                            key={tg}
                            className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10.5px] text-[var(--ink-secondary)]"
                          >
                            #{tg}
                          </span>
                        ))}
                      </div>
                      <span className="font-mono text-[10.5px] text-[var(--ink-muted)] shrink-0">
                        {n.updated_at ? n.updated_at.slice(0, 10) : ""}
                      </span>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right Full-Height (100vh) Note Reader & Live Editor Sidepanel */}
      <CollapsibleInspector
        open={inspectorOpen}
        onToggle={toggleInspector}
        widthPx={456}
        title={l("笔记阅读与编辑栏", "Note Reader & Editor")}
      >
        {!selectedNote ? (
          <div className="card-elevated rounded-2xl p-6 text-center text-xs text-[var(--ink-secondary)]">
            {l("点击左侧任意笔记卡片进行阅读或编辑。", "Select a note card on the left to read or edit.")}
          </div>
        ) : (
          <div className="card-elevated rounded-2xl flex flex-col overflow-hidden min-h-[calc(100vh-7.5rem)]">
            {/* Top Toolbar */}
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 px-4 py-2.5 text-xs">
              <div className="inline-flex rounded-md bg-[var(--bg-subtle)] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setEditorMode("preview")}
                  className={`inline-flex items-center gap-1 rounded px-2.5 py-0.5 transition-colors ${
                    editorMode === "preview"
                      ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                      : "text-[var(--ink-secondary)]"
                  }`}
                >
                  <Eye className="h-3 w-3" />
                  <span>{l("阅读排版", "Read")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditorMode("write");
                    window.setTimeout(() => textareaRef.current?.focus(), 60);
                  }}
                  className={`inline-flex items-center gap-1 rounded px-2.5 py-0.5 transition-colors ${
                    editorMode === "write"
                      ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs"
                      : "text-[var(--ink-secondary)]"
                  }`}
                >
                  <PenLine className="h-3 w-3" />
                  <span>{l("编辑源码", "Edit")}</span>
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
                  className={`rounded p-1 transition-colors ${
                    draftPinned
                      ? "text-[var(--accent-terracotta)] bg-[var(--accent-terracotta)]/12"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                  }`}
                  title={l("置顶", "Pin")}
                >
                  <Pin className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteNote(selectedNote.id)}
                  className="rounded p-1 text-[var(--ink-muted)] hover:text-red-500 transition-colors"
                  title={l("删除", "Delete")}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Linked Paper Jump Banner */}
            {selectedNote.paper && (
              <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] px-4 py-2 text-xs">
                <span className="truncate text-[var(--ink-secondary)]">
                  {l("关联精读：", "Linked Paper: ")}
                  <strong className="font-medium text-[var(--ink-primary)]">
                    {selectedNote.paper.short_moniker}
                  </strong>
                </span>
                <Link
                  href={paperHref(selectedNote.paper.canonical_key)}
                  className="shrink-0 inline-flex items-center gap-1 font-medium text-[var(--accent-terracotta)] hover:underline"
                >
                  <BookOpen className="h-3 w-3" />
                  <span>{l("打开精读室 →", "Open Studio →")}</span>
                </Link>
              </div>
            )}

            {/* Quoted Passage */}
            {draftQuote && (
              <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/40 px-4 py-2.5 flex items-start justify-between gap-2">
                <div className="border-l-2 border-[var(--accent-terracotta)] pl-3 text-xs leading-relaxed text-[var(--ink-secondary)]">
                  {draftQuote}
                </div>
                {editorMode === "write" && (
                  <button
                    type="button"
                    onClick={() => {
                      dirtyRef.current = true;
                      setDraftQuote("");
                    }}
                    className="rounded p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}

            {/* Title */}
            <div className="border-b border-[var(--border-hairline)] px-4 py-3">
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setDraftTitle(e.target.value);
                }}
                placeholder={l("输入笔记标题...", "Note title...")}
                className="w-full bg-transparent font-serif-editorial text-lg font-semibold text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
              />
            </div>

            {/* Body */}
            {editorMode === "write" ? (
              <textarea
                ref={textareaRef}
                value={draftContent}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setDraftContent(e.target.value);
                }}
                placeholder={l(
                  "输入研究笔记（支持 Markdown 与 $LaTeX$ 公式）...",
                  "Write Markdown & $LaTeX$ notes..."
                )}
                className="flex-1 min-h-[340px] w-full resize-none bg-transparent p-4 text-[13.5px] leading-[1.78] text-[var(--ink-body)] placeholder:text-[var(--ink-muted)] focus:outline-none"
              />
            ) : (
              <div
                onDoubleClick={() => setEditorMode("write")}
                className="flex-1 p-5 overflow-y-auto"
              >
                {draftContent.trim() ? (
                  <MarkdownMath content={draftContent} />
                ) : (
                  <p className="text-xs text-[var(--ink-muted)]">
                    {l("双击或切换至「编辑源码」撰写内容…", "Switch to Edit mode to write content…")}
                  </p>
                )}
              </div>
            )}

            {/* Tags Footer */}
            <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]/35 px-4 py-2.5 flex flex-wrap items-center gap-1.5">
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
                placeholder={l("+ 添加标签", "+ add tag")}
                className="w-24 bg-transparent text-[11px] text-[var(--ink-body)] placeholder:text-[var(--ink-muted)] focus:outline-none"
              />
            </div>
          </div>
        )}
      </CollapsibleInspector>
    </div>
  );
}
