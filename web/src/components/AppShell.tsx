"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BarChart3,
  BookOpen,
  FlaskConical,
  GitFork,
  Library,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
} from "lucide-react";
import { apiFetch, consumeSSE, paperHref, RadarStats } from "@/lib/api";
import { useWorkbench } from "@/lib/i18n";
import { getPillarMeta } from "@/lib/pillars";
import { CommandPalette } from "./CommandPalette";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { locale, setLocale, l } = useWorkbench();
  const [collapsed, setCollapsed] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [stats, setStats] = useState<RadarStats | null>(null);

  const [agentRunning, setAgentRunning] = useState(false);
  const [agentStep, setAgentStep] = useState("");
  const [toastMsg, setToastMsg] = useState<{ text: string; href?: string } | null>(null);

  const refreshSidebar = useCallback(async () => {
    try {
      const s = await apiFetch<RadarStats>("/api/radar/stats");
      setStats(s);
    } catch {
      // ignore boot errors
    }
  }, []);

  useEffect(() => {
    refreshSidebar();
    const onRefresh = () => refreshSidebar();
    window.addEventListener("observatory:refresh", onRefresh);
    return () => window.removeEventListener("observatory:refresh", onRefresh);
  }, [refreshSidebar]);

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
      setAgentStep(l(`正在解析 ${target.trim()}...`, `Resolving ${target.trim()}...`));
      try {
        let finishedKey = "";
        await consumeSSE("/api/ops/deep-dive", { target: target.trim() }, (evt) => {
          if (evt.event === "progress") {
            setAgentStep(String(evt.step || l("正在研读...", "Analyzing...")));
          } else if (evt.event === "complete") {
            finishedKey = String(evt.canonical_key || "");
            setAgentStep(l("精读手稿已就绪", "Deep read ready"));
          } else if (evt.event === "error") {
            setAgentStep(`${l("异常", "Error")}: ${String(evt.message || "").slice(0, 26)}`);
          }
        });
        await refreshSidebar();
        window.dispatchEvent(new CustomEvent("observatory:refresh"));
        if (finishedKey) {
          setToastMsg({
            text: l(
              `《${finishedKey}》深度精读手稿已生成`,
              `Deep Reading monograph ready for ${finishedKey}`
            ),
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
    [agentRunning, l, refreshSidebar, router]
  );

  const handleSyncFeeds = useCallback(async () => {
    setAgentRunning(true);
    setAgentStep(l("正在采集多源学术情报...", "Syncing multi-source feeds..."));
    try {
      const res = await apiFetch<{ kept: number; sources_scanned: number }>(
        "/api/settings/sources/all/sync?max_arxiv=15",
        { method: "POST" }
      );
      await refreshSidebar();
      window.dispatchEvent(new CustomEvent("observatory:refresh"));
      setToastMsg({
        text: l(
          `已扫描 ${res.sources_scanned} 个信源 · 收录 ${res.kept} 篇文献`,
          `Scanned ${res.sources_scanned} sources · Kept ${res.kept} works`
        ),
      });
      setTimeout(() => setToastMsg(null), 4500);
    } finally {
      setAgentRunning(false);
      setAgentStep("");
    }
  }, [l, refreshSidebar]);

  const navItems = [
    { href: "/", label: l("周度态势", "Weekly Pulse"), icon: BarChart3 },
    { href: "/papers", label: l("文献工作台", "Papers"), icon: Library, badge: stats?.total_kept },
    { href: "/lineage", label: l("演化族谱", "Lineage"), icon: GitFork, badge: stats?.lineage_edge_count },
    { href: "/reads", label: l("深度精读", "Deep Reads"), icon: BookOpen, badge: stats?.reviewed_count },
    { href: "/hypotheses", label: l("研究假说", "Hypotheses"), icon: FlaskConical, badge: stats?.hypothesis_count },
  ];

  const dossiers = stats?.recent_dossiers || [];
  const settingsActive = pathname.startsWith("/settings") || pathname.startsWith("/ops");

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#FAF8F4] text-[#161614]">
      {/* Left Workbench Rail */}
      <aside
        className={`flex shrink-0 flex-col border-r border-[#E6E2D6] bg-[#F3EFE6]/80 transition-all duration-200 ${
          collapsed ? "w-14" : "w-58"
        }`}
      >
        {/* Masthead */}
        <div className="flex h-14 items-center justify-between px-3.5">
          {!collapsed && (
            <Link href="/" className="flex items-baseline gap-2 truncate">
              <span className="font-serif-editorial text-[17px] font-semibold tracking-tight text-[#161614]">
                Principia
              </span>
              <span className="text-[11px] text-[#7D7A71]">
                {l("研究台", "Workbench")}
              </span>
            </Link>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="rounded-md p-1.5 text-[#7D7A71] hover:bg-[#E7E3D8]/70 hover:text-[#161614] transition-colors"
            title={collapsed ? l("展开导航栏", "Expand sidebar") : l("收起导航栏", "Collapse sidebar")}
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        {/* Command Bar Trigger */}
        <div className="px-3 pb-3">
          {collapsed ? (
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="flex w-full items-center justify-center rounded-lg border border-[#DFDBD0] bg-white/90 p-2 text-[#6B6961] hover:text-[#161614]"
              title={l("全局搜索与指令 (⌘K)", "Search & Commands (⌘K)")}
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
                <span className="truncate">
                  {l("检索或派发 arXiv…", "Search or ingest arXiv…")}
                </span>
              </span>
              <kbd className="rounded border border-[#E6E2D6] bg-[#FAF8F4] px-1.5 py-0.5 font-mono text-[10px] text-[#8A877E]">
                ⌘K
              </kbd>
            </button>
          )}
        </div>

        {/* 5 Primary Workbench Destinations */}
        <div className="flex-1 overflow-y-auto px-2.5 py-1 space-y-6">
          <nav className="space-y-0.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isDeepReadDoc =
                pathname.startsWith("/papers/") || pathname.startsWith("/artifact/");
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : item.href === "/papers"
                  ? pathname === "/papers"
                  : item.href === "/reads"
                  ? pathname.startsWith("/reads") || isDeepReadDoc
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

          {/* Reading Desk */}
          {!collapsed && dossiers.length > 0 && (
            <div className="space-y-1 pt-1">
              <div className="flex items-center justify-between px-2.5 pb-1">
                <span className="font-mono text-[10px] uppercase tracking-wider text-[#8A877E]">
                  {l("精读案头", "Reading Desk")}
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
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        {/* Bottom-Left Anchored Dock: Live Task Banner + [中文 | EN Toggle] + Dedicated Settings Page */}
        <div className="border-t border-[#E6E2D6] p-2.5 space-y-2">
          {agentRunning && !collapsed && (
            <div className="flex items-center gap-2 rounded-lg bg-white/95 px-2.5 py-1.5 font-mono text-[10.5px] text-[#B85A3A] border border-[#E6E2D6]">
              <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
              <span className="truncate">{agentStep}</span>
            </div>
          )}

          {collapsed ? (
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => setLocale(locale === "zh" ? "en" : "zh")}
                title={l("切换为英文界面", "Switch to Chinese")}
                className="w-full rounded-lg border border-[#DFDBD0] bg-white py-1 font-mono text-[10px] font-semibold text-[#2E2D2A] hover:border-[#161614]"
              >
                {locale === "zh" ? "中" : "EN"}
              </button>
              <Link
                href="/settings"
                title={l("工作台设置", "Settings")}
                className={`flex w-full items-center justify-center rounded-lg p-1.5 transition-colors ${
                  settingsActive
                    ? "bg-white text-[#B85A3A] shadow-[0_1px_2px_rgba(22,22,20,0.04)]"
                    : "text-[#6B6961] hover:bg-[#EAE6DC]/70 hover:text-[#161614]"
                }`}
              >
                <Settings className="h-4 w-4" />
              </Link>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              {/* Dedicated Settings Page Link at Bottom-Left */}
              <Link
                href="/settings"
                id="sidebar-settings-link"
                className={`flex flex-1 items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] transition-colors ${
                  settingsActive
                    ? "bg-white font-medium text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.04)]"
                    : "text-[#5A5852] hover:bg-[#EAE6DC]/70 hover:text-[#161614]"
                }`}
              >
                <Settings
                  className={`h-3.5 w-3.5 shrink-0 ${
                    settingsActive ? "text-[#B85A3A]" : "text-[#7D7A71]"
                  }`}
                />
                <span className="truncate">{l("设置", "Settings")}</span>
              </Link>

              {/* Segmented ZH | EN Toggle */}
              <div
                role="group"
                aria-label={l("语言切换", "Language Toggle")}
                className="inline-flex shrink-0 rounded-lg border border-[#DFDBD0] bg-[#EAE6DC]/70 p-0.5 font-mono text-[10.5px]"
              >
                <button
                  type="button"
                  id="lang-toggle-zh"
                  onClick={() => setLocale("zh")}
                  className={`rounded-md px-2 py-0.5 transition-colors ${
                    locale === "zh"
                      ? "bg-white font-semibold text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.05)]"
                      : "text-[#6B6961] hover:text-[#161614]"
                  }`}
                >
                  中
                </button>
                <button
                  type="button"
                  id="lang-toggle-en"
                  onClick={() => setLocale("en")}
                  className={`rounded-md px-2 py-0.5 transition-colors ${
                    locale === "en"
                      ? "bg-white font-semibold text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.05)]"
                      : "text-[#6B6961] hover:text-[#161614]"
                  }`}
                >
                  EN
                </button>
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Main Elastic Workbench Stage */}
      <main className="relative flex-1 min-w-0 h-screen overflow-y-auto">
        {children}

        {toastMsg && (
          <div className="fixed bottom-5 right-6 z-40 flex items-center gap-3 rounded-xl border border-[#DFDBD0] bg-[#161614] px-4 py-2.5 text-xs text-[#FAF8F4] shadow-lg">
            <span>{toastMsg.text}</span>
            {toastMsg.href && (
              <Link
                href={toastMsg.href}
                onClick={() => setToastMsg(null)}
                className="font-medium text-[#E8A58D] underline underline-offset-4"
              >
                {l("打开精读 →", "Open Read →")}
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
