"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  FileText,
  FlaskConical,
  GitFork,
  Inbox,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { PILLARS } from "@/lib/pillars";

const WORKSPACE_NAV = [
  { href: "/", label: "信号工作台", en: "Signal Workspace", icon: Inbox },
  { href: "/lineage", label: "技术谱系图", en: "Lineage DAG", icon: GitFork },
  { href: "/hypotheses", label: "假说实验室", en: "Hypotheses", icon: FlaskConical },
  { href: "/ops", label: "管线控制台", en: "Pipeline Ops", icon: Activity },
];

const PINNED_DOSSIERS = [
  { key: "arxiv:2502.16982", short: "Muon Optimizer", pillar: "P2" },
  { key: "arxiv:2501.00663", short: "Titans Memory", pillar: "P1" },
  { key: "arxiv:2306.13812", short: "Continual Backprop", pillar: "P4" },
  { key: "arxiv:2301.04104", short: "DreamerV3", pillar: "P3" },
  { key: "arxiv:2505.22954", short: "Darwin Gödel Machine", pillar: "P5" },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#FAF9F5] text-[#141413]">
      {/* Left Persistent Enterprise Sidebar */}
      <aside
        className={`flex shrink-0 flex-col border-r border-[#E6E3D8] bg-[#F3F1EA] transition-all duration-200 ${
          collapsed ? "w-14" : "w-60"
        }`}
      >
        {/* Brand Row */}
        <div className="flex h-12 items-center justify-between border-b border-[#E6E3D8] px-3.5">
          {!collapsed && (
            <Link href="/" className="flex items-center gap-2 truncate">
              <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-[#141413] font-mono text-[10px] font-semibold text-[#FAF9F5]">
                R
              </span>
              <span className="font-serif-editorial text-[15px] font-semibold tracking-tight text-[#141413]">
                AI Deep Research
              </span>
            </Link>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="rounded p-1 text-[#7A7870] hover:bg-[#E8E5DC] hover:text-[#141413] transition-colors"
            title={collapsed ? "展开侧栏" : "收起侧栏"}
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        {/* Navigation Sections */}
        <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-6">
          <div className="space-y-0.5">
            {!collapsed && (
              <div className="px-2 pb-1.5 font-mono text-[10px] uppercase tracking-wider text-[#8A8880]">
                Workspace
              </div>
            )}
            {WORKSPACE_NAV.map((item) => {
              const Icon = item.icon;
              const active =
                item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] transition-colors ${
                    active
                      ? "bg-[#E6E3D8]/90 font-medium text-[#141413]"
                      : "text-[#575652] hover:bg-[#EAE7DD] hover:text-[#141413]"
                  }`}
                  title={item.label}
                >
                  <Icon className="h-4 w-4 shrink-0 text-[#6E6C66]" />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </Link>
              );
            })}
          </div>

          {!collapsed && (
            <div className="space-y-1">
              <div className="px-2 pb-1 font-mono text-[10px] uppercase tracking-wider text-[#8A8880]">
                .tex 已拆解档案
              </div>
              {PINNED_DOSSIERS.map((d) => {
                const href = `/artifact/${encodeURIComponent(d.key)}`;
                const active = pathname === href;
                return (
                  <Link
                    key={d.key}
                    href={href}
                    className={`flex items-center justify-between rounded-md px-2.5 py-1.5 text-xs transition-colors ${
                      active
                        ? "bg-[#E6E3D8]/90 font-medium text-[#141413]"
                        : "text-[#575652] hover:bg-[#EAE7DD] hover:text-[#141413]"
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <FileText className="h-3.5 w-3.5 shrink-0 text-[#8A8880]" />
                      <span className="truncate">{d.short}</span>
                    </span>
                    <span className="font-mono text-[10px] text-[#8A8880]">{d.pillar}</span>
                  </Link>
                );
              })}
            </div>
          )}

          {!collapsed && (
            <div className="space-y-1">
              <div className="px-2 pb-1 font-mono text-[10px] uppercase tracking-wider text-[#8A8880]">
                五大追踪支柱
              </div>
              {PILLARS.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center gap-2 px-2.5 py-1 text-xs text-[#6E6C66]"
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: p.hex }}
                  />
                  <span className="font-mono text-[10.5px] text-[#8A8880]">{p.short}</span>
                  <span className="truncate">{p.nameZh}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer Status */}
        {!collapsed && (
          <div className="border-t border-[#E6E3D8] px-3.5 py-2.5 font-mono text-[10.5px] text-[#7A7870] flex items-center justify-between">
            <span>Pure-GCP · MCP</span>
            <span className="text-[#3B6E5C]">● Ready</span>
          </div>
        )}
      </aside>

      {/* Main Scrollable / Split Enterprise Workspace */}
      <main className="flex-1 min-w-0 h-screen overflow-y-auto">{children}</main>
    </div>
  );
}
