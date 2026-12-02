"use client";

import React from "react";
import { Check, Filter, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { useWorkbench } from "@/lib/i18n";

export function FilterSidebarToggleButton({
  open,
  onToggle,
  activeCount = 0,
  label,
}: {
  open: boolean;
  onToggle: () => void;
  activeCount?: number;
  label?: string;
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
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs shadow-2xs transition-all duration-200 active:scale-[0.98] ${
        activeCount > 0
          ? "border-[var(--accent-terracotta)]/50 bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)] font-medium"
          : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-body)] hover:border-[var(--ink-primary)] hover:text-[var(--ink-primary)]"
      }`}
    >
      <SlidersHorizontal className="h-3.5 w-3.5" />
      <span>
        {label || (open ? l("收起筛选", "Hide Filters") : l("展开筛选", "Filters"))}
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
 * Full-Viewport-Height (`100vh`) Docked Left Filter Sidebar matching the Left Nav Menu height.
 * Smooth cubic-bezier glide (`260px` <-> `0px`) with zero inner reflow.
 */
export function CollapsibleFilterSidebar({
  open,
  onToggle,
  onReset,
  activeFilterCount = 0,
  title,
  subtitle,
  widthPx = 264,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  onReset?: () => void;
  activeFilterCount?: number;
  title?: string;
  subtitle?: string;
  widthPx?: number;
  children: React.ReactNode;
}) {
  const { l } = useWorkbench();

  return (
    <>
      {/* Desktop Full-Height Docked Left Filter Panel */}
      <aside
        data-agent-id="left-filter-sidebar"
        data-agent-open={String(open)}
        data-active-filters={activeFilterCount}
        style={{ width: open ? `${widthPx}px` : "0px" }}
        aria-hidden={!open}
        aria-label={title || l("左侧筛选栏", "Left Filter Panel")}
        className={`hidden md:flex h-full shrink-0 overflow-hidden bg-[var(--bg-panel)] transition-[width,border-color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          open
            ? "border-r border-[var(--border-hairline)]"
            : "border-r border-transparent"
        }`}
      >
        <div
          style={{ width: `${widthPx}px` }}
          className={`flex h-full shrink-0 flex-col transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            open
              ? "opacity-100 translate-x-0"
              : "opacity-0 -translate-x-3 pointer-events-none"
          }`}
        >
          {/* Sticky Top Bar Matching AppShell h-13 */}
          <div className="flex h-13 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-3.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-primary)] truncate">
                <Filter className="h-3.5 w-3.5 text-[var(--accent-terracotta)] shrink-0" />
                <span>{title || l("子图与检索过滤", "Filter & Prune")}</span>
                {activeFilterCount > 0 && (
                  <span className="rounded-full bg-[var(--accent-terracotta-soft)] px-1.5 py-0.2 text-[10px] text-[var(--accent-terracotta)]">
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
                className="rounded-md p-1 text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Independent Full-Height Scrollable Facet Sections */}
          <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3.5 space-y-4 text-xs">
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
          className={`absolute left-0 top-0 bottom-0 flex w-[min(86vw,290px)] flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-panel)] shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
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
          <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 text-xs">
            {children}
          </div>
        </aside>
      </div>
    </>
  );
}

export function FilterSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5 border-b border-[var(--border-hairline)] pb-3.5 last:border-b-0">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
          {title}
        </span>
        {action}
      </div>
      <div className="space-y-1">{children}</div>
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
