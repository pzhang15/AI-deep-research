"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  ArrowRight,
  Compass,
  FlaskConical,
  GitFork,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
} from "lucide-react";
import { apiFetch, consumeSSE, RadarStats } from "@/lib/api";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [stats, setStats] = useState<RadarStats | null>(null);

  // Live Agentic Dispatch state
  const [agentInput, setAgentInput] = useState("");
  const [agentRunning, setAgentRunning] = useState(false);
  const [agentStep, setAgentStep] = useState("");

  const refreshSidebar = useCallback(async () => {
    try {
      const s = await apiFetch<RadarStats>("/api/radar/stats");
      setStats(s);
    } catch {
      // ignore transient error during boot
    }
  }, []);

  useEffect(() => {
    refreshSidebar();
    const onRefresh = () => refreshSidebar();
    window.addEventListener("observatory:refresh", onRefresh);
    return () => window.removeEventListener("observatory:refresh", onRefresh);
  }, [refreshSidebar]);

  const dispatchAgentDeepDive = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = agentInput.trim();
    if (!target || agentRunning) return;
    setAgentInput("");
    setAgentRunning(true);
    setAgentStep("Dispatching agent...");

    try {
      let finishedKey = "";
      await consumeSSE("/api/ops/deep-dive", { target }, (evt) => {
        if (evt.event === "progress") {
          setAgentStep(String(evt.step || "Working..."));
        } else if (evt.event === "complete") {
          finishedKey = String(evt.canonical_key || "");
          setAgentStep("Completed");
        } else if (evt.event === "error") {
          setAgentStep(`Error: ${String(evt.message || "").slice(0, 28)}`);
        }
      });
      await refreshSidebar();
      window.dispatchEvent(new CustomEvent("observatory:refresh"));
      if (finishedKey) {
        router.push(`/artifact/${encodeURIComponent(finishedKey)}`);
      }
    } finally {
      setTimeout(() => {
        setAgentRunning(false);
        setAgentStep("");
      }, 1200);
    }
  };

  const navItems = [
    { href: "/", label: "Overview", zh: "信号总览", count: stats?.total_kept },
    { href: "/lineage", label: "Lineage", zh: "演化谱系", count: stats?.lineage_edge_count },
    { href: "/hypotheses", label: "Hypotheses", zh: "假说池", count: stats?.hypothesis_count },
    { href: "/ops", label: "Pipeline", zh: "管线监控", dot: true },
  ];

  const dossiers = stats?.recent_dossiers || [];

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#FAF9F5] text-[#141413]">
      {/* Dynamic Agentic Sidebar */}
      <aside
        className={`flex shrink-0 flex-col border-r border-[#E6E3D8] bg-[#F3F1EA]/85 transition-all duration-200 ${
          collapsed ? "w-13" : "w-58"
        }`}
      >
        {/* Brand */}
        <div className="flex h-13 items-center justify-between px-3.5">
          {!collapsed && (
            <Link href="/" className="flex items-center gap-2 truncate">
              <span className="h-2 w-2 rounded-full bg-[#C96442]" />
              <span className="font-serif-editorial text-[15px] font-semibold tracking-tight text-[#141413]">
                Observatory
              </span>
            </Link>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="rounded-md p-1 text-[#7A7870] hover:bg-[#E6E3D8]/70 hover:text-[#141413] transition-colors"
            title={collapsed ? "展开导航" : "收起导航"}
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        {/* Agentic Quick-Dispatch Input */}
        {!collapsed && (
          <div className="px-3 pb-3">
            <form onSubmit={dispatchAgentDeepDive} className="relative">
              <Plus className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8A8880]" />
              <input
                type="text"
                value={agentInput}
                disabled={agentRunning}
                onChange={(e) => setAgentInput(e.target.value)}
                placeholder="输入 arXiv ID 派发拆解..."
                className="w-full rounded-lg border border-[#DFDCD2] bg-white py-1.5 pl-7 pr-7 font-mono text-[11.5px] text-[#141413] placeholder:font-sans placeholder:text-[#9C9A92] focus:border-[#C96442] focus:outline-none disabled:opacity-60"
              />
              {agentInput.trim() && !agentRunning && (
                <button
                  type="submit"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded bg-[#141413] p-1 text-[#FAF9F5] hover:bg-[#C96442]"
                  title="派发深潜任务"
                >
                  <ArrowRight className="h-2.5 w-2.5" />
                </button>
              )}
            </form>

            {agentRunning && (
              <div className="mt-2 flex items-center gap-2 rounded-md bg-white/80 border border-[#E6E3D8] px-2.5 py-1.5 font-mono text-[10.5px] text-[#C96442]">
                <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                <span className="truncate">{agentStep}</span>
              </div>
            )}
          </div>
        )}

        {/* Navigation + Live Agent Feed */}
        <div className="flex-1 overflow-y-auto px-2.5 py-1 space-y-6">
          <nav className="space-y-0.5">
            {navItems.map((item, idx) => {
              const Icons = [Compass, GitFork, FlaskConical, Activity];
              const Icon = Icons[idx];
              const active =
                item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={item.zh}
                  className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] transition-colors ${
                    active
                      ? "bg-[#E6E3D8]/90 font-medium text-[#141413]"
                      : "text-[#575652] hover:bg-[#EAE7DD]/70 hover:text-[#141413]"
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon className="h-3.5 w-3.5 shrink-0 text-[#7A7870]" />
                    {!collapsed && <span>{item.zh}</span>}
                  </span>
                  {!collapsed && (
                    <>
                      {item.dot ? (
                        <span className="h-1.5 w-1.5 rounded-full bg-[#3B6E5C]" />
                      ) : item.count !== undefined ? (
                        <span className="font-mono text-[10.5px] text-[#8A8880]">
                          {item.count}
                        </span>
                      ) : null}
                    </>
                  )}
                </Link>
              );
            })}
          </nav>

          {/* Dynamic Agent-Deconstructed Dossiers (100% DB-driven) */}
          {!collapsed && (
            <div className="space-y-1">
              <div className="flex items-center justify-between px-2.5 pb-1">
                <span className="font-mono text-[10px] uppercase tracking-wider text-[#8A8880]">
                  Agent Deconstructed
                </span>
                <span className="font-mono text-[10px] text-[#8A8880]">
                  {dossiers.length}
                </span>
              </div>

              {dossiers.length === 0 ? (
                <p className="px-2.5 py-2 text-[11px] leading-relaxed text-[#9C9A92]">
                  暂无已拆解档案。在上方输入 arXiv ID 自动拉取 `.tex` 与代码。
                </p>
              ) : (
                dossiers.map((d) => {
                  const href = `/artifact/${encodeURIComponent(d.canonical_key)}`;
                  const active = pathname === href;
                  return (
                    <Link
                      key={d.canonical_key}
                      href={href}
                      className={`group flex flex-col rounded-lg px-2.5 py-1.5 transition-colors ${
                        active
                          ? "bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                          : "hover:bg-[#EAE7DD]/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate text-xs font-medium text-[#222220] group-hover:text-[#141413]">
                          {d.short_title}
                        </span>
                        <span className="font-mono text-[10px] text-[#C96442]">
                          {d.total_score.toFixed(0)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-[#8A8880]">
                        <span>{d.primary_pillar.split("_")[0]}</span>
                        {d.equation_count > 0 && <span>· {d.equation_count} eq</span>}
                        {d.code_count > 0 && <span>· {d.code_count} py</span>}
                      </div>
                    </Link>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Minimalist MCP Footer Hint */}
        {!collapsed && (
          <div className="border-t border-[#E6E3D8] px-3.5 py-2.5 font-mono text-[10px] text-[#8A8880] flex items-center justify-between">
            <span>MCP Ready for agy</span>
            <span>{stats?.sources_scanned ?? 4} feeds</span>
          </div>
        )}
      </aside>

      {/* Spacious Main Canvas */}
      <main className="flex-1 min-w-0 h-screen overflow-y-auto">{children}</main>
    </div>
  );
}
