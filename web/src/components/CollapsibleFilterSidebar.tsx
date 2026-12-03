"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Filter,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { useWorkbench } from "@/lib/i18n";

export interface DynamicFilterOption<T extends string | number = string> {
  value: T;
  label: string;
  sublabel?: string;
  count?: number;
  dotColor?: string;
  badge?: string;
}

export function FilterSidebarToggleButton({
  open,
  onToggle,
  activeCount = 0,
  label,
  mobileOnly = false,
}: {
  open: boolean;
  onToggle: () => void;
  activeCount?: number;
  label?: string;
  mobileOnly?: boolean;
}) {
  const { l } = useWorkbench();
  return (
    <button
      type="button"
      onClick={onToggle}
      title={
        open
          ? l("收起左侧筛选栏 ([)", "Hide left filter panel ([)")
          : l("展开左侧筛选栏 ([)", "Show left filter panel ([)")
      }
      className={`${
        mobileOnly ? "inline-flex md:hidden" : "inline-flex"
      } items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs shadow-2xs transition-all duration-200 active:scale-[0.98] ${
        activeCount > 0
          ? "border-[var(--accent-terracotta)]/50 bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)] font-medium"
          : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-body)] hover:border-[var(--ink-primary)] hover:text-[var(--ink-primary)]"
      }`}
    >
      <SlidersHorizontal className="h-3.5 w-3.5" />
      <span>
        {label || (open ? l("收起筛选", "Hide Filters") : l("筛选", "Filters"))}
      </span>
      {activeCount > 0 && (
        <span className="rounded-full bg-[var(--accent-terracotta)] px-1.5 py-0.2 font-mono text-[10px] text-white dark:text-[#141412]">
          {activeCount}
        </span>
      )}
    </button>
  );
}

/**
 * Full-Viewport-Height (`100vh`) Docked Left Filter Rail & Panel matching the Left Nav Menu (`AppShell`).
 * Smoothly glides between `276px` (expanded) and `48px` (compact icon rail) via GPU-friendly
 * `cubic-bezier(0.22, 1, 0.36, 1)` transitions with zero inner text reflow and zero canvas clutter.
 */
export function CollapsibleFilterSidebar({
  open,
  onToggle,
  onReset,
  activeFilterCount = 0,
  title,
  subtitle,
  widthPx = 276,
  railWidthPx = 48,
  headerAction,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  onReset?: () => void;
  activeFilterCount?: number;
  title?: string;
  subtitle?: string;
  widthPx?: number;
  railWidthPx?: number;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { l } = useWorkbench();

  return (
    <>
      {/* Desktop Full-Height Docked Left Filter Rail / Panel (Matches AppShell Nav Menu UX) */}
      <aside
        data-agent-id="left-filter-sidebar"
        data-agent-open={String(open)}
        data-active-filters={activeFilterCount}
        style={{ width: open ? `${widthPx}px` : `${railWidthPx}px` }}
        aria-label={title || l("左侧筛选栏", "Left Filter Panel")}
        className="relative hidden md:flex h-full shrink-0 overflow-hidden border-r border-[var(--border-hairline)] bg-[var(--bg-panel)] will-change-[width] transition-[width] duration-[320ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
      >
        {/* Collapsed Compact Vertical Icon Rail (Visible when !open, matching AppShell collapsed rail) */}
        <div
          style={{ width: `${railWidthPx}px` }}
          aria-hidden={open}
          className={`absolute inset-y-0 left-0 z-10 flex flex-col items-center py-2.5 transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            open
              ? "opacity-0 -translate-x-2 pointer-events-none"
              : "opacity-100 translate-x-0 delay-75"
          }`}
        >
          <div className="flex h-8 w-full items-center justify-center border-b border-[var(--border-hairline)]/60 pb-2.5">
            <button
              type="button"
              onClick={onToggle}
              title={l("展开筛选栏 ([)", "Expand filter panel ([)")}
              className="rounded-lg p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={onToggle}
              title={l("检索与条件过滤 ([)", "Search & Facet Filters ([)")}
              className={`relative flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                activeFilterCount > 0
                  ? "border-[var(--accent-terracotta)]/50 bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)]"
                  : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              {activeFilterCount > 0 && (
                <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent-terracotta)] px-1 font-mono text-[9.5px] font-semibold text-white dark:text-[#141412]">
                  {activeFilterCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onToggle}
              title={l("展开关键词检索", "Expand keyword search")}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors"
            >
              <Search className="h-3.5 w-3.5" />
            </button>

            {onReset && activeFilterCount > 0 && (
              <button
                type="button"
                onClick={onReset}
                title={l("一键重置筛选", "Reset all filters")}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--accent-terracotta)] hover:bg-[var(--accent-terracotta-soft)] transition-colors"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Expanded Full-Width Filter Body (Fixed pixel inner width prevents text squish during glide) */}
        <div
          style={{ width: `${widthPx}px` }}
          aria-hidden={!open}
          className={`flex h-full shrink-0 flex-col transition-[opacity,transform] duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
            open
              ? "opacity-100 translate-x-0"
              : "opacity-0 -translate-x-3 pointer-events-none"
          }`}
        >
          {/* Sticky Top Bar Matching AppShell h-13 */}
          <div className="flex h-13 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)]/80 px-3.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-primary)] truncate">
                <Filter className="h-3.5 w-3.5 text-[var(--accent-terracotta)] shrink-0" />
                <span className="truncate">{title || l("子图与检索过滤", "Filter & Prune")}</span>
                {activeFilterCount > 0 && (
                  <span className="rounded-full bg-[var(--accent-terracotta-soft)] px-1.5 py-0.2 text-[10px] text-[var(--accent-terracotta)] shrink-0">
                    {activeFilterCount}
                  </span>
                )}
              </div>
              {subtitle && (
                <div className="truncate text-[10.5px] text-[var(--ink-muted)]">
                  {subtitle}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {headerAction}
              {onReset && activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={onReset}
                  title={l("重置全部筛选条件", "Reset all filters")}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[10.5px] font-medium text-[var(--accent-terracotta)] hover:bg-[var(--accent-terracotta-soft)] transition-colors"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>{l("重置", "Reset")}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onToggle}
                title={l("收起筛选面板 ([)", "Collapse filter panel ([)")}
                className="rounded-md p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Independent Full-Height Scrollable Facet Sections */}
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3.5 py-3 space-y-3.5 text-xs">
            {children}
          </div>
        </div>
      </aside>

      {/* Mobile Drawer (< md) */}
      <div
        className={`fixed inset-0 z-50 md:hidden transition-[opacity,visibility] duration-300 ${
          open ? "visible opacity-100" : "invisible opacity-0 pointer-events-none"
        }`}
      >
        <div
          onClick={onToggle}
          className="absolute inset-0 bg-black/45 backdrop-blur-[1.5px]"
        />
        <aside
          className={`absolute left-0 top-0 bottom-0 flex w-[min(86vw,296px)] flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-panel)] shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            open ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          <div className="flex h-13 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] px-4">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-primary)]">
              {title || l("子图与检索过滤", "Filter & Prune")}
            </span>
            <button
              type="button"
              onClick={onToggle}
              className="rounded-md p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3.5 text-xs">
            {children}
          </div>
        </aside>
      </div>
    </>
  );
}

/**
 * Smoothly collapsible section container inside the Left Filter Panel.
 */
export function FilterSection({
  title,
  action,
  defaultOpen = true,
  collapsible = true,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  defaultOpen?: boolean;
  collapsible?: boolean;
  children: React.ReactNode;
}) {
  const [sectionOpen, setSectionOpen] = useState(defaultOpen);

  return (
    <div className="border-b border-[var(--border-hairline)]/80 pb-3 last:border-b-0">
      <div className="flex items-center justify-between gap-2 pb-1.5">
        {collapsible ? (
          <button
            type="button"
            onClick={() => setSectionOpen((v) => !v)}
            className="group inline-flex items-center gap-1 font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)] hover:text-[var(--ink-primary)] transition-colors"
          >
            <ChevronDown
              className={`h-3 w-3 transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                sectionOpen ? "rotate-0" : "-rotate-90"
              }`}
            />
            <span>{title}</span>
          </button>
        ) : (
          <span className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            {title}
          </span>
        )}
        {action}
      </div>

      <div
        className={`grid transition-[grid-template-rows,opacity] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          sectionOpen
            ? "grid-rows-[1fr] opacity-100"
            : "grid-rows-[0fr] opacity-0 pointer-events-none"
        }`}
      >
        <div className="overflow-hidden min-h-0 space-y-1.5">{children}</div>
      </div>
    </div>
  );
}

/**
 * Dynamically Rendered Single-Select Categorical Dropdown for Filter Sidebars.
 */
export function DynamicSelectDropdown<T extends string | number>({
  label,
  value,
  options,
  onChange,
  placeholder,
  searchable,
  accentIcon,
}: {
  label?: string;
  value: T;
  options: DynamicFilterOption<T>[];
  onChange: (next: T) => void;
  placeholder?: string;
  searchable?: boolean;
  accentIcon?: "sparkles";
}) {
  const { l } = useWorkbench();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const activeOpt = useMemo(
    () => options.find((o) => o.value === value) || null,
    [options, value]
  );

  const showSearch = searchable ?? options.length > 6;
  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) =>
      `${o.label} ${o.sublabel || ""} ${String(o.value)}`.toLowerCase().includes(q)
    );
  }, [options, query]);

  const isNonDefault =
    options.length > 0 && value !== options[0]?.value && value !== ("" as T);

  return (
    <div ref={containerRef} className="space-y-1">
      {label && (
        <div className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
          {label}
        </div>
      )}

      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[12px] transition-all duration-200 ${
          open
            ? "border-[var(--accent-terracotta)] bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
            : isNonDefault
            ? "border-[var(--accent-terracotta)]/45 bg-[var(--accent-terracotta-soft)]/60 font-medium text-[var(--ink-primary)]"
            : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-body)] hover:border-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
        }`}
      >
        <span className="flex items-center gap-2 min-w-0">
          {accentIcon === "sparkles" && (
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent-terracotta)]" />
          )}
          {activeOpt?.dotColor && (
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: activeOpt.dotColor }}
            />
          )}
          <span className="truncate">
            {activeOpt ? activeOpt.label : placeholder || l("请选择…", "Select…")}
          </span>
        </span>

        <span className="flex items-center gap-1.5 shrink-0">
          {activeOpt?.count !== undefined && (
            <span className="font-mono text-[10px] text-[var(--ink-muted)]">
              {activeOpt.count}
            </span>
          )}
          <ChevronDown
            className={`h-3.5 w-3.5 text-[var(--ink-muted)] transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              open ? "rotate-180 text-[var(--accent-terracotta)]" : ""
            }`}
          />
        </span>
      </button>

      {/* Smoothly Animated Inline Dropdown Menu */}
      <div
        className={`grid transition-[grid-template-rows,opacity] duration-220 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          open
            ? "grid-rows-[1fr] opacity-100"
            : "grid-rows-[0fr] opacity-0 pointer-events-none"
        }`}
      >
        <div className="overflow-hidden min-h-0">
          <div className="mt-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5 shadow-lg space-y-1">
            {showSearch && (
              <div className="relative px-0.5 pb-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-[var(--ink-muted)]" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={l("过滤选项…", "Filter options…")}
                  className="w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-panel)] py-1 pl-7 pr-6 text-[11px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-terracotta)] focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}

            <div role="listbox" className="max-h-52 overflow-y-auto space-y-0.5 pr-0.5">
              {filteredOptions.length === 0 ? (
                <div className="px-2.5 py-2 text-center text-[11px] text-[var(--ink-muted)]">
                  {l("无匹配项", "No matching options")}
                </div>
              ) : (
                filteredOptions.map((opt) => {
                  const selected = opt.value === value;
                  return (
                    <button
                      key={String(opt.value)}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        onChange(opt.value);
                        setOpen(false);
                        setQuery("");
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] transition-colors ${
                        selected
                          ? "bg-[var(--accent-terracotta-soft)] font-medium text-[var(--accent-terracotta)]"
                          : "text-[var(--ink-body)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        {opt.dotColor && (
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: opt.dotColor }}
                          />
                        )}
                        <span className="min-w-0">
                          <span className="block truncate">{opt.label}</span>
                          {opt.sublabel && (
                            <span className="block truncate font-mono text-[10px] text-[var(--ink-muted)]">
                              {opt.sublabel}
                            </span>
                          )}
                        </span>
                      </span>

                      <span className="flex items-center gap-1.5 shrink-0">
                        {opt.badge && (
                          <span className="rounded bg-[var(--bg-subtle)] px-1 py-0.2 font-mono text-[9.5px] text-[var(--ink-secondary)]">
                            {opt.badge}
                          </span>
                        )}
                        {opt.count !== undefined && (
                          <span className="font-mono text-[10px] text-[var(--ink-muted)]">
                            {opt.count}
                          </span>
                        )}
                        {selected && <Check className="h-3 w-3 shrink-0" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Dynamically Rendered Multi-Select Categorical Dropdown for Filter Sidebars.
 * Populates options + counts dynamically from live data, supports instant option search,
 * select-all / clear actions, and renders compact removable active chips below the trigger.
 */
export function DynamicMultiSelectDropdown<T extends string | number>({
  label,
  selected,
  options,
  onToggleValue,
  onSetValues,
  placeholder,
  searchable,
}: {
  label?: string;
  selected: T[];
  options: DynamicFilterOption<T>[];
  onToggleValue: (val: T) => void;
  onSetValues?: (next: T[]) => void;
  placeholder?: string;
  searchable?: boolean;
}) {
  const { l } = useWorkbench();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const selectedOptions = useMemo(
    () => options.filter((o) => selected.includes(o.value)),
    [options, selected]
  );

  const showSearch = searchable ?? options.length > 5;
  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) =>
      `${o.label} ${o.sublabel || ""} ${String(o.value)}`.toLowerCase().includes(q)
    );
  }, [options, query]);

  const summaryLabel = useMemo(() => {
    if (selectedOptions.length === 0) {
      return (
        placeholder ||
        l(`全部（共 ${options.length} 类）`, `All (${options.length})`)
      );
    }
    if (selectedOptions.length === 1) {
      return selectedOptions[0].label;
    }
    return l(
      `${selectedOptions[0].label} 等 ${selectedOptions.length} 项`,
      `${selectedOptions[0].label} +${selectedOptions.length - 1}`
    );
  }, [selectedOptions, placeholder, options.length, l]);

  return (
    <div ref={containerRef} className="space-y-1.5">
      {label && (
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            {label}
          </span>
          {selected.length > 0 && onSetValues && (
            <button
              type="button"
              onClick={() => onSetValues([])}
              className="text-[10px] font-medium text-[var(--accent-terracotta)] hover:underline"
            >
              {l("清空", "Clear")}
            </button>
          )}
        </div>
      )}

      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[12px] transition-all duration-200 ${
          open
            ? "border-[var(--accent-terracotta)] bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
            : selected.length > 0
            ? "border-[var(--accent-terracotta)]/45 bg-[var(--accent-terracotta-soft)]/60 font-medium text-[var(--ink-primary)]"
            : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-body)] hover:border-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
        }`}
      >
        <span className="flex items-center gap-1.5 min-w-0">
          {selectedOptions.length > 0 ? (
            <span className="flex items-center -space-x-0.5 shrink-0">
              {selectedOptions.slice(0, 3).map(
                (so) =>
                  so.dotColor && (
                    <span
                      key={String(so.value)}
                      className="h-2 w-2 rounded-full ring-1 ring-[var(--bg-surface)]"
                      style={{ backgroundColor: so.dotColor }}
                    />
                  )
              )}
            </span>
          ) : null}
          <span className="truncate">{summaryLabel}</span>
        </span>

        <span className="flex items-center gap-1.5 shrink-0">
          {selected.length > 0 && (
            <span className="rounded-full bg-[var(--accent-terracotta)] px-1.5 py-0.2 font-mono text-[10px] font-semibold text-white dark:text-[#141412]">
              {selected.length}
            </span>
          )}
          <ChevronDown
            className={`h-3.5 w-3.5 text-[var(--ink-muted)] transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              open ? "rotate-180 text-[var(--accent-terracotta)]" : ""
            }`}
          />
        </span>
      </button>

      {/* Compact Active Selection Chips when closed */}
      {!open && selectedOptions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 pt-0.5">
          {selectedOptions.map((so) => (
            <button
              key={String(so.value)}
              type="button"
              onClick={() => onToggleValue(so.value)}
              className="inline-flex max-w-full items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--ink-primary)] hover:border-[var(--accent-terracotta)] transition-colors"
            >
              {so.dotColor && (
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: so.dotColor }}
                />
              )}
              <span className="truncate max-w-[165px]">{so.label}</span>
              <X className="h-2.5 w-2.5 shrink-0 text-[var(--ink-muted)]" />
            </button>
          ))}
        </div>
      )}

      {/* Smoothly Animated Multi-Select Dropdown List */}
      <div
        className={`grid transition-[grid-template-rows,opacity] duration-220 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          open
            ? "grid-rows-[1fr] opacity-100"
            : "grid-rows-[0fr] opacity-0 pointer-events-none"
        }`}
      >
        <div className="overflow-hidden min-h-0">
          <div className="mt-0.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5 shadow-lg space-y-1">
            {showSearch && (
              <div className="relative px-0.5 pb-0.5">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-[var(--ink-muted)]" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={l("搜索筛选项…", "Filter choices…")}
                  className="w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-panel)] py-1 pl-7 pr-6 text-[11px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-terracotta)] focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}

            {onSetValues && options.length > 1 && (
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-1.5 pb-1 text-[10.5px] text-[var(--ink-secondary)]">
                <button
                  type="button"
                  onClick={() => onSetValues(options.map((o) => o.value))}
                  className="hover:text-[var(--ink-primary)]"
                >
                  {l("全选", "Select all")}
                </button>
                <button
                  type="button"
                  onClick={() => onSetValues([])}
                  className="hover:text-[var(--accent-terracotta)]"
                >
                  {l("不限（重置）", "All / Reset")}
                </button>
              </div>
            )}

            <div
              role="listbox"
              aria-multiselectable="true"
              className="max-h-52 overflow-y-auto space-y-0.5 pr-0.5"
            >
              {filteredOptions.length === 0 ? (
                <div className="px-2.5 py-2 text-center text-[11px] text-[var(--ink-muted)]">
                  {l("无匹配分类", "No matching categories")}
                </div>
              ) : (
                filteredOptions.map((opt) => {
                  const checked = selected.includes(opt.value);
                  return (
                    <button
                      key={String(opt.value)}
                      type="button"
                      role="option"
                      aria-selected={checked}
                      onClick={() => onToggleValue(opt.value)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] transition-colors ${
                        checked
                          ? "bg-[var(--bg-elevated)] font-medium text-[var(--ink-primary)]"
                          : "text-[var(--ink-body)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border transition-colors ${
                            checked
                              ? "border-[var(--accent-terracotta)] bg-[var(--accent-terracotta)] text-white dark:text-[#141412]"
                              : "border-[var(--border-strong)] bg-[var(--bg-surface)]"
                          }`}
                        >
                          {checked && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                        </span>
                        {opt.dotColor && (
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: opt.dotColor }}
                          />
                        )}
                        <span className="truncate">{opt.label}</span>
                      </span>
                      {opt.count !== undefined && (
                        <span className="font-mono text-[10px] text-[var(--ink-muted)] shrink-0">
                          {opt.count}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function FilterCheckItem({
  checked,
  onToggle,
  label,
  count,
  dotColor,
}: {
  checked: boolean;
  onToggle: () => void;
  label: string;
  count?: number;
  dotColor?: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] transition-colors ${
        checked
          ? "bg-[var(--bg-surface)] font-medium text-[var(--ink-primary)] shadow-2xs border border-[var(--border-strong)]"
          : "text-[var(--ink-body)] hover:bg-[var(--bg-hover)] border border-transparent"
      }`}
    >
      <span className="flex items-center gap-2 min-w-0">
        <span
          className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border transition-colors ${
            checked
              ? "border-[var(--accent-terracotta)] bg-[var(--accent-terracotta)] text-white dark:text-[#141412]"
              : "border-[var(--border-strong)] bg-[var(--bg-surface)]"
          }`}
        >
          {checked && <Check className="h-2.5 w-2.5 stroke-[3]" />}
        </span>
        {dotColor && (
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: dotColor }}
          />
        )}
        <span className="truncate">{label}</span>
      </span>
      {count !== undefined && (
        <span className="font-mono text-[10.5px] text-[var(--ink-muted)] shrink-0">
          {count}
        </span>
      )}
    </button>
  );
}
