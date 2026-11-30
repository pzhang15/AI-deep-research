"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BookOpen,
  FlaskConical,
  GitFork,
  Loader2,
  Newspaper,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings2,
} from "lucide-react";
import { apiFetch, consumeSSE, paperHref, RadarStats } from "@/lib/api";
import { getPillarMeta } from "@/lib/pillars";
import { CommandPalette } from "./CommandPalette";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [stats, setStats] = useState<RadarStats | null>(null);

  // Ambient background research task state
  const [agentRunning, setAgentRunning] = useState(false);
  const [agentStep, setAgentStep] = useState("");
  const [toastMsg, setToastMsg] = useState<{ text: string; href?: string } | null>(null);

  const refreshSidebar = useCallback(async () => {
    try {
      const s = await apiFetch<RadarStats>("/api/radar/stats");
      setStats(s);
    } catch {
      // ignore transient boot state
    }
  }, []);

  useEffect(() => {
    refreshSidebar();
    const onRefresh = () => refreshSidebar();
    window.addEventListener("observatory:refresh", onRefresh);
    return () => window.removeEventListener("observatory:refresh", onRefresh);
  }, [refreshSidebar]);

  // Global ⌘K / Ctrl+K shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const dispatchAgentDeepDive = useCallback(
    async (target: string) => {
      if (!target.trim() || agentRunning) return;
      setAgentRunning(true);
      setAgentStep(`正在解析 ${target.trim()}...`);
      try {
        let finishedKey = "";
        await consumeSSE("/api/ops/deep-dive", { target: target.trim() }, (evt) => {
          if (evt.event === "progress") {
            setAgentStep(String(evt.step || "正在研读..."));
          } else if (evt.event === "complete") {
            finishedKey = String(evt.canonical_key || "");
            setAgentStep("精读手稿已生成");
          } else if (evt.event === "error") {
            setAgentStep(`异常: ${String(evt.message || "").slice(0, 26)}`);
          }
        });
        await refreshSidebar();
        window.dispatchEvent(new CustomEvent("observatory:refresh"));
        if (finishedKey) {
          setToastMsg({
            text: `《${finishedKey}》深度精读手稿已就绪`,
            href: paperHref(finishedKey),
          });
          setTimeout(() => setToastMsg(null), 6000);
          router.push(paperHref(finishedKey));
        }
      } finally {
        setTimeout(() => {
          setAgentRunning(false);
          setAgentStep("");
        }, 1200);
      }
    },
    [agentRunning, refreshSidebar, router]
  );

  const handleSyncFeeds = useCallback(async () => {
    setAgentRunning(true);
    setAgentStep("正在静默采集双语学术信源...");
    try {
      const res = await apiFetch<{ kept: number }>("/api/ops/radar?max_arxiv=12", {
        method: "POST",
      });
      await refreshSidebar();
      window.dispatchEvent(new CustomEvent("observatory:refresh"));
      setToastMsg({ text: `学术信源同步完成 · 收录 ${res.kept} 篇有效研究` });
      setTimeout(() => setToastMsg(null), 4500);
    } finally {
      setAgentRunning(false);
      setAgentStep("");
    }
  }, [refreshSidebar]);

  const navItems = [
    { href: "/", label: "研究简报", icon: Newspaper },
    { href: "/lineage", label: "演化族谱", icon: GitFork },
    { href: "/reads", label: "深度精读", icon: BookOpen, badge: stats?.reviewed_count },
    { href: "/hypotheses", label: "研究假说", icon: FlaskConical, badge: stats?.hypothesis_count },
  ];

  const dossiers = stats?.recent_dossiers || [];

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#FAF8F4] text-[#161614]">
      {/* Refined Editorial Sidebar */}
      <aside
        className={`flex shrink-0 flex-col border-r border-[#E6E2D6] bg-[#F3EFE6]/75 transition-all duration-200 ${
          collapsed ? "w-13" : "w-56"
        }`}
      >
        {/* Monograph Masthead */}
        <div className="flex h-14 items-center justify-between px-3.5">
          {!collapsed && (
            <Link href="/" className="flex items-baseline gap-2 truncate">
              <span className="font-serif-editorial text-[17px] font-semibold tracking-tight text-[#161614]">
                Principia
              </span>
              <span className="font-mono text-[10px] uppercase tracking-widest text-[#8A877E]">
                AI Folio
              </span>
            </Link>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="rounded-md p-1.5 text-[#7D7A71] hover:bg-[#E7E3D8]/70 hover:text-[#161614] transition-colors"
            title={collapsed ? "展开侧栏" : "收起侧栏"}
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        {/* Quiet Command & Search Trigger (⌘K) */}
        <div className="px-3 pb-3">
          {collapsed ? (
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="flex w-full items-center justify-center rounded-lg border border-[#DFDBD0] bg-white/90 p-2 text-[#6B6961] hover:text-[#161614]"
              title="检索或派发精读 (⌘K)"
            >
              <Search className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              id="open-command-palette-btn"
              onClick={() => setPaletteOpen(true)}
              className="flex w-full items-center justify-between rounded-lg border border-[#DFDBD0] bg-white/90 px-2.5 py-1.5 text-xs text-[#7D7A71] shadow-[0_1px_2px_rgba(22,22,20,0.02)] hover:border-[#C7C2B4] hover:text-[#161614] transition-colors"
            >
              <span className="flex items-center gap-2 truncate">
                <Search className="h-3.5 w-3.5 shrink-0 text-[#8A877E]" />
                <span className="truncate">检索或派发 arXiv…</span>
              </span>
              <kbd className="rounded border border-[#E6E2D6] bg-[#FAF8F4] px-1.5 py-0.5 font-mono text-[10px] text-[#8A877E]">
                ⌘K
              </kbd>
            </button>
          )}
        </div>

        {/* Pure Researcher Navigation */}
        <div className="flex-1 overflow-y-auto px-2.5 py-1 space-y-6">
          <nav className="space-y-0.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isPaperRoute =
                pathname.startsWith("/papers/") || pathname.startsWith("/artifact/");
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : item.href === "/reads"
                  ? pathname.startsWith("/reads") || isPaperRoute
                  : pathname.startsWith(item.href);

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={item.label}
                  className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] transition-colors ${
                    active
                      ? "bg-white font-medium text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.04)]"
                      : "text-[#5A5852] hover:bg-[#EAE6DC]/65 hover:text-[#161614]"
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon
                      className={`h-3.5 w-3.5 shrink-0 ${
                        active ? "text-[#B85A3A]" : "text-[#7D7A71]"
                      }`}
                    />
                    {!collapsed && <span>{item.label}</span>}
                  </span>
                  {!collapsed && item.badge !== undefined && item.badge > 0 && (
                    <span className="font-mono text-[10.5px] text-[#8A877E]">
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          {/* Deep Reading Desk (Curated Manuscripts — Zero Scores) */}
          {!collapsed && dossiers.length > 0 && (
            <div className="space-y-1 pt-1">
              <div className="flex items-center justify-between px-2.5 pb-1">
                <span className="font-mono text-[10px] uppercase tracking-wider text-[#8A877E]">
                  精读案头 · Reading Desk
                </span>
              </div>

              {dossiers.map((d) => {
                const href = paperHref(d.canonical_key);
                const active = pathname === href;
                const pm = getPillarMeta(d.primary_pillar);
                return (
                  <Link
                    key={d.canonical_key}
                    href={href}
                    className={`group flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 transition-colors ${
                      active
                        ? "bg-white font-medium text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.04)]"
                        : "text-[#4A4843] hover:bg-[#EAE6DC]/55"
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: pm.hex }}
                      />
                      <span className="truncate text-[12.5px] group-hover:text-[#161614]">
                        {d.short_title}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-[#96938A]">
                      {pm.short.slice(0, 2)}
                    </span>
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        {/* Ambient Background Engine Indicator */}
        <div className="border-t border-[#E6E2D6] px-3 py-2.5">
          {agentRunning ? (
            <div className="flex items-center gap-2 rounded-md bg-white/90 px-2.5 py-1.5 font-mono text-[10.5px] text-[#B85A3A] border border-[#E6E2D6]">
              <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
              <span className="truncate">{agentStep}</span>
            </div>
          ) : !collapsed ? (
            <div className="flex items-center justify-between text-[11px] text-[#8A877E]">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="flex items-center gap-1.5 hover:text-[#161614] transition-colors truncate"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-[#366857]/80" />
                <span className="truncate">自动研究员在线</span>
              </button>
              <Link
                href="/ops"
                title="底层信源与同步设置"
                className="rounded p-1 text-[#96938A] hover:bg-[#E7E3D8]/70 hover:text-[#161614]"
              >
                <Settings2 className="h-3.5 w-3.5" />
              </Link>
            </div>
          ) : (
            <div className="flex justify-center">
              <span className="h-1.5 w-1.5 rounded-full bg-[#366857]/80" />
            </div>
          )}
        </div>
      </aside>

      {/* Main Research Workspace Canvas */}
      <main className="relative flex-1 min-w-0 h-screen overflow-y-auto">
        {children}

        {/* Subtle Non-Intrusive Toast Notification */}
        {toastMsg && (
          <div className="fixed bottom-5 right-6 z-40 flex items-center gap-3 rounded-xl border border-[#DFDBD0] bg-[#161614] px-4 py-2.5 text-xs text-[#FAF8F4] shadow-lg">
            <span>{toastMsg.text}</span>
            {toastMsg.href && (
              <Link
                href={toastMsg.href}
                onClick={() => setToastMsg(null)}
                className="font-medium text-[#E8A58D] underline underline-offset-4"
              >
                打开精读 →
              </Link>
            )}
          </div>
        )}
      </main>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onDispatchDeepDive={dispatchAgentDeepDive}
        onSyncFeeds={handleSyncFeeds}
      />
    </div>
  );
}
