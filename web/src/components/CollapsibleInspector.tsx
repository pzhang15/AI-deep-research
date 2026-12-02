"use client";

import React from "react";
import { PanelRightClose, PanelRightOpen, X } from "lucide-react";
import { useWorkbench } from "@/lib/i18n";

export function InspectorToggleButton({
  open,
  onToggle,
  label,
}: {
  open: boolean;
  onToggle: () => void;
  label?: string;
}) {
  const { l } = useWorkbench();
  return (
    <button
      type="button"
      onClick={onToggle}
      title={
        open
          ? l("收起右侧边栏 (])", "Collapse right sidepanel (])")
          : l("展开右侧边栏 (])", "Expand right sidepanel (])")
      }
      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--ink-body)] shadow-2xs hover:border-[var(--ink-primary)] hover:text-[var(--ink-primary)] transition-all duration-200 active:scale-[0.98]"
    >
      {open ? (
        <PanelRightClose className="h-3.5 w-3.5 text-[var(--ink-secondary)] transition-transform duration-200" />
      ) : (
        <PanelRightOpen className="h-3.5 w-3.5 text-[var(--accent-terracotta)] transition-transform duration-200" />
      )}
      <span>
        {label || (open ? l("收起侧栏", "Hide Panel") : l("展开侧栏", "Show Panel"))}
      </span>
    </button>
  );
}

/**
 * Smooth CSS-grid height accordion (zero abrupt mount/unmount snap).
 */
export function SmoothCollapse({
  open,
  children,
  className = "",
}: {
  open: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0 pointer-events-none"
      } ${className}`}
    >
      <div className="overflow-hidden min-h-0">{children}</div>
    </div>
  );
}

/**
 * Full-Viewport-Height (`100vh`) Docked Right Sidepanel with silky cubic-bezier width & opacity glide.
 * Content inside has a fixed pixel width so text never reflows or squishes during animation.
 */
export function CollapsibleInspector({
  open,
  onToggle,
  title,
  headerActions,
  widthPx = 428,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  title?: string;
  headerActions?: React.ReactNode;
  widthPx?: number;
  children: React.ReactNode;
}) {
  const { l } = useWorkbench();

  return (
    <>
      {/* Desktop Full-Height Docked Right Sidepanel */}
      <aside
        data-agent-id="right-sidepanel"
        data-agent-open={String(open)}
        style={{ width: open ? `${widthPx}px` : "0px" }}
        aria-hidden={!open}
        aria-label={title || l("右侧全高详情栏", "Right Sidepanel")}
        className={`hidden lg:flex h-full shrink-0 overflow-hidden bg-[var(--bg-panel)] transition-[width,border-color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          open
            ? "border-l border-[var(--border-hairline)]"
            : "border-l border-transparent"
        }`}
      >
        <div
          style={{ width: `${widthPx}px` }}
          className={`flex h-full shrink-0 flex-col transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            open
              ? "opacity-100 translate-x-0"
              : "opacity-0 translate-x-4 pointer-events-none"
          }`}
        >
          {/* Full-Height Sidepanel Sticky Top Header */}
          <div className="flex h-13 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] px-4">
            <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-[var(--ink-secondary)] truncate">
              {title || l("详情检视栏", "Inspector")}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              {headerActions}
              <button
                type="button"
                onClick={onToggle}
                title={l("收起右侧边栏 (快捷键 ])", "Collapse sidepanel (Shortcut ])")}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors"
              >
                <span>{l("收起", "Hide")}</span>
                <PanelRightClose className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Independent Full-Height Scrollable Body */}
          <div className="flex-1 min-h-0 overflow-y-auto p-4">{children}</div>
        </div>
      </aside>

      {/* Mobile / Tablet Smooth Slide-Over Drawer (< lg) */}
      <div
        className={`fixed inset-0 z-50 lg:hidden transition-[opacity,visibility] duration-300 ${
          open ? "visible opacity-100" : "invisible opacity-0 pointer-events-none"
        }`}
      >
        <div
          onClick={onToggle}
          className="absolute inset-0 bg-black/35 backdrop-blur-[1.5px]"
        />
        <aside
          className={`absolute right-0 top-0 bottom-0 flex w-[min(92vw,420px)] flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-panel)] shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            open ? "translate-x-0" : "translate-x-full"
          }`}
        >
          <div className="flex h-13 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] px-4">
            <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-[var(--ink-secondary)]">
              {title || l("详情检视栏", "Inspector")}
            </span>
            <div className="flex items-center gap-1.5">
              {headerActions}
              <button
                type="button"
                onClick={onToggle}
                className="rounded-md p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto p-4">{children}</div>
        </aside>
      </div>
    </>
  );
}
