"use client";

import React from "react";
import { PanelRightClose, PanelRightOpen } from "lucide-react";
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
      title={open ? l("收起右侧面板 (])", "Collapse right panel (])") : l("展开右侧面板 (])", "Expand right panel (])")}
      className="inline-flex items-center gap-1.5 rounded-lg border border-[#DFDBD0] bg-white px-2.5 py-1.5 text-xs text-[#4A4843] shadow-[0_1px_2px_rgba(22,22,20,0.03)] hover:border-[#161614] hover:text-[#161614] transition-colors"
    >
      {open ? (
        <PanelRightClose className="h-3.5 w-3.5 text-[#7D7A71]" />
      ) : (
        <PanelRightOpen className="h-3.5 w-3.5 text-[#B85A3A]" />
      )}
      <span>
        {label || (open ? l("收起侧栏", "Hide Panel") : l("展开侧栏", "Show Panel"))}
      </span>
    </button>
  );
}

export function CollapsibleInspector({
  open,
  onToggle,
  title,
  widthClass = "lg:w-[390px] xl:w-[426px]",
  children,
}: {
  open: boolean;
  onToggle: () => void;
  title?: string;
  widthClass?: string;
  children: React.ReactNode;
}) {
  const { l } = useWorkbench();

  if (!open) {
    return null;
  }

  return (
    <aside
      className={`w-full ${widthClass} shrink-0 transition-all duration-200`}
      aria-label={title || l("右侧详情面板", "Inspector Panel")}
    >
      <div className="lg:sticky lg:top-5 space-y-2">
        <div className="flex items-center justify-between px-1">
          <span className="font-mono text-[10.5px] uppercase tracking-wider text-[#7D7A71]">
            {title || l("详情检视栏", "Inspector")}
          </span>
          <button
            type="button"
            onClick={onToggle}
            title={l("收起右侧面板 (快捷键 ])", "Collapse panel (Shortcut ])")}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[#6B6961] hover:bg-[#EFECE3] hover:text-[#161614] transition-colors"
          >
            <span>{l("收起", "Collapse")}</span>
            <PanelRightClose className="h-3.5 w-3.5" />
          </button>
        </div>
        {children}
      </div>
    </aside>
  );
}
