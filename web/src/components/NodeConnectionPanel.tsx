"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Check,
  CloudDownload,
  GitBranch,
  HardDrive,
  Laptop,
  Link2,
  Loader2,
  RefreshCw,
  Server,
  ShieldCheck,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { apiFetch } from "@/lib/api";
import {
  BackendOtaCheckResponse,
  checkDesktopAppOta,
  DesktopUpdateMetadata,
  getRemoteNodeConfig,
  installDesktopAppOtaAndRelaunch,
  isTauriDesktop,
  NodeSystemStatusResponse,
  parsePairingUriOrInput,
  probeNodeEndpoint,
  saveRemoteNodeConfig,
} from "@/lib/connection";
import { useWorkbench } from "@/lib/i18n";

export function NodeConnectionPanel({
  onCloseModal,
}: {
  onCloseModal?: () => void;
}) {
  const { l } = useWorkbench();
  const [desktopMode, setDesktopMode] = useState(false);

  const [endpointInput, setEndpointInput] = useState("");
  const [tokenInput, setTokenInput] = useState("");
  const [pairingUri, setPairingUri] = useState("");

  const [probing, setProbing] = useState(false);
  const [probeInfo, setProbeInfo] = useState<{
    ok: boolean;
    latencyMs?: number;
    message: string;
  } | null>(null);

  const [nodeStatus, setNodeStatus] = useState<NodeSystemStatusResponse | null>(null);
  const [otaCheck, setOtaCheck] = useState<BackendOtaCheckResponse | null>(null);
  const [checkingBackendOta, setCheckingBackendOta] = useState(false);
  const [applyingBackendOta, setApplyingBackendOta] = useState(false);
  const [backendOtaBanner, setBackendOtaBanner] = useState<string | null>(null);

  const [desktopOta, setDesktopOta] = useState<DesktopUpdateMetadata | null>(null);
  const [checkingDesktopOta, setCheckingDesktopOta] = useState(false);
  const [installingDesktopOta, setInstallingDesktopOta] = useState(false);
  const [desktopOtaMsg, setDesktopOtaMsg] = useState<string | null>(null);

  const loadNodeTelemetry = useCallback(async () => {
    try {
      const st = await apiFetch<NodeSystemStatusResponse>("/api/system/status");
      setNodeStatus(st);
    } catch {
      setNodeStatus(null);
    }
  }, []);

  useEffect(() => {
    setDesktopMode(isTauriDesktop());
    const cfg = getRemoteNodeConfig();
    setEndpointInput(cfg.endpoint);
    setTokenInput(cfg.apiToken);
    loadNodeTelemetry();
  }, [loadNodeTelemetry]);

  const handleApplyPairingUri = () => {
    const parsed = parsePairingUriOrInput(pairingUri);
    if (!parsed) return;
    setEndpointInput(parsed.endpoint);
    if (parsed.apiToken) {
      setTokenInput(parsed.apiToken);
    }
    setPairingUri("");
  };

  const handleTestAndSaveConnection = async (e: React.FormEvent) => {
    e.preventDefault();
    setProbing(true);
    setProbeInfo(null);
    try {
      const res = await probeNodeEndpoint(endpointInput, tokenInput);
      if (res.ping.auth_required && !res.authValid) {
        setProbeInfo({
          ok: false,
          latencyMs: res.latencyMs,
          message: l(
            `节点可达 (${res.latencyMs}ms · ${res.ping.node_name})，但 PRINCIPIA_API_TOKEN 校验失败`,
            `Node reachable (${res.latencyMs}ms · ${res.ping.node_name}), but API Token rejected`
          ),
        });
        return;
      }
      saveRemoteNodeConfig({ endpoint: endpointInput, apiToken: tokenInput });
      await loadNodeTelemetry();
      setProbeInfo({
        ok: true,
        latencyMs: res.latencyMs,
        message: l(
          `已配对连接至 ${res.ping.node_name} (${res.latencyMs}ms · SHA ${res.ping.git_short_sha})`,
          `Connected to ${res.ping.node_name} (${res.latencyMs}ms · SHA ${res.ping.git_short_sha})`
        ),
      });
    } catch (err) {
      setProbeInfo({
        ok: false,
        message: l(
          `无法连接远端 Mac mini 节点：${err instanceof Error ? err.message : "Network error"}`,
          `Cannot reach Mac mini node: ${err instanceof Error ? err.message : "Network error"}`
        ),
      });
    } finally {
      setProbing(false);
    }
  };

  const handleCheckBackendOta = async () => {
    setCheckingBackendOta(true);
    setBackendOtaBanner(null);
    try {
      const res = await apiFetch<BackendOtaCheckResponse>("/api/system/ota/check");
      setOtaCheck(res);
      if (!res.checked) {
        setBackendOtaBanner(res.error || l("远端 Git 检查失败", "Git fetch check failed"));
      }
    } finally {
      setCheckingBackendOta(false);
    }
  };

  const handleApplyBackendOta = async () => {
    if (applyingBackendOta) return;
    setApplyingBackendOta(true);
    setBackendOtaBanner(
      l(
        "正在为 Mac mini 创建 SQLite 热备份、拉取最新提交并执行平滑重启...",
        "Creating SQLite hot backup on Mac mini, pulling commits & restarting daemon..."
      )
    );
    try {
      const res = await apiFetch<{
        ok: boolean;
        status: string;
        from_sha?: string;
        to_sha?: string;
        backup_file?: string | null;
        message?: string;
        restarting?: boolean;
      }>("/api/system/ota/apply", {
        method: "POST",
        body: JSON.stringify({ restart_daemon: true }),
      });

      if (!res.ok) {
        setBackendOtaBanner(res.message || l("OTA 更新回滚保护触发", "OTA update rolled back safely"));
        return;
      }
      if (!res.restarting) {
        setBackendOtaBanner(
          l(`后端已是最新版本 (${res.to_sha})`, `Backend already up to date (${res.to_sha})`)
        );
        await loadNodeTelemetry();
        return;
      }

      // Poll until launchd respawns uvicorn at the new SHA
      for (let attempt = 0; attempt < 12; attempt++) {
        await new Promise((r) => setTimeout(r, 1200));
        try {
          const st = await apiFetch<NodeSystemStatusResponse>("/api/system/status");
          setNodeStatus(st);
          setOtaCheck(null);
          setBackendOtaBanner(
            l(
              `✓ Mac mini 后端已完成 OTA 热更新并重启上线 (${res.from_sha} → ${st.git.short_sha})`,
              `✓ Mac mini backend updated & restarted online (${res.from_sha} → ${st.git.short_sha})`
            )
          );
          window.dispatchEvent(new CustomEvent("observatory:refresh"));
          return;
        } catch {
          // Daemon still restarting via launchd
        }
      }
      setBackendOtaBanner(
        l(
          "OTA 指令已发送，请稍候刷新确认节点上线状态。",
          "OTA restart dispatched; refresh shortly to verify node status."
        )
      );
    } finally {
      setApplyingBackendOta(false);
    }
  };

  const handleCheckDesktopOta = async () => {
    setCheckingDesktopOta(true);
    setDesktopOtaMsg(null);
    try {
      const meta = await checkDesktopAppOta();
      setDesktopOta(meta);
      if (!meta.available) {
        setDesktopOtaMsg(
          desktopMode
            ? l("当前桌面客户端已是最新签名版本。", "Desktop App is already on the latest signed release.")
            : l(
                "当前处于浏览器模式；在 Tauri macOS 桌面客户端中将通过 GitHub Releases 自动检查签名增量包。",
                "Browser mode active; inside the Tauri macOS Desktop App this checks signed GitHub Releases."
              )
        );
      }
    } catch {
      setDesktopOtaMsg(
        l("尚无已发布的 GitHub Release 签名清单 (latest.json)。", "No published GitHub Release manifest (latest.json) yet.")
      );
    } finally {
      setCheckingDesktopOta(false);
    }
  };

  const handleInstallDesktopOta = async () => {
    if (!desktopOta?.rid) return;
    setInstallingDesktopOta(true);
    try {
      await installDesktopAppOtaAndRelaunch(desktopOta.rid);
    } finally {
      setInstallingDesktopOta(false);
    }
  };

  return (
    <div className="card-elevated rounded-2xl p-5 sm:p-6 space-y-5 text-xs">
      <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] pb-3.5">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-wider text-[var(--accent-terracotta)]">
            <Server className="h-3.5 w-3.5" />
            {l("Mac mini 常驻守护 & 双端 OTA 部署中心", "Mac mini Always-On Daemon & Dual-OTA Hub")}
          </div>
          <h2 className="font-serif-editorial text-lg font-semibold text-[var(--ink-primary)]">
            {l(
              "Tailscale 远端算力节点配对与 Over-The-Air 热更新",
              "Tailscale Node Pairing & Over-The-Air Updates"
            )}
          </h2>
          <p className="text-[12px] text-[var(--ink-secondary)]">
            {l(
              "桌面端与网页端平行共享同一套长时运行在 Mac mini 上的采集与精读引擎，支持异地 Tailscale 私网直连及前后端独立 OTA 升级",
              "Connect Desktop & Web clients over Tailscale to your 24/7 Mac mini research daemon with transactional OTA updates"
            )}
          </p>
        </div>

        {onCloseModal && (
          <button
            type="button"
            onClick={onCloseModal}
            className="rounded-lg p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Live Node Telemetry Strip */}
      {nodeStatus && (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3">
          <div>
            <div className="text-[10.5px] text-[var(--ink-muted)] font-mono">
              {l("当前连接节点", "CONNECTED NODE")}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 font-mono font-semibold text-[var(--ink-primary)] truncate">
              <span className="h-2 w-2 rounded-full bg-[var(--accent-sage)] shrink-0" />
              <span className="truncate">{nodeStatus.host.node_name}</span>
            </div>
            <div className="text-[10.5px] text-[var(--ink-secondary)] font-mono">
              {nodeStatus.host.os} · {nodeStatus.host.arch}
            </div>
          </div>

          <div>
            <div className="text-[10.5px] text-[var(--ink-muted)] font-mono">
              {l("后端版本 / Git SHA", "BACKEND REVISION")}
            </div>
            <div className="mt-0.5 font-mono font-semibold text-[var(--ink-primary)]">
              v{nodeStatus.version} · {nodeStatus.git.short_sha}
            </div>
            <div className="text-[10.5px] text-[var(--ink-secondary)] truncate">
              {nodeStatus.git.branch} · {Math.max(1, Math.round(nodeStatus.host.uptime_sec / 60))}m up
            </div>
          </div>

          <div>
            <div className="text-[10.5px] text-[var(--ink-muted)] font-mono">
              {l("持久化文献库", "ACTIVE CORPUS DB")}
            </div>
            <div className="mt-0.5 font-mono font-semibold text-[var(--ink-primary)]">
              {nodeStatus.database.active_papers} papers
            </div>
            <div className="text-[10.5px] text-[var(--ink-secondary)] font-mono">
              {nodeStatus.database.backend} · {nodeStatus.database.size_mb} MB
            </div>
          </div>

          <div>
            <div className="text-[10.5px] text-[var(--ink-muted)] font-mono">
              {l("安全与自动守护", "DAEMON GUARD")}
            </div>
            <div className="mt-0.5 flex items-center gap-1 font-mono font-semibold text-[var(--ink-primary)]">
              <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent-sage)]" />
              <span>{nodeStatus.auth_enabled ? "Bearer Token" : "Local Dev"}</span>
            </div>
            <div className="text-[10.5px] text-[var(--ink-secondary)] font-mono">
              {nodeStatus.database.backups.length} WAL backups
            </div>
          </div>
        </div>
      )}

      {/* Tailscale Endpoint & Pairing Form */}
      <form onSubmit={handleTestAndSaveConnection} className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={pairingUri}
            onChange={(e) => setPairingUri(e.target.value)}
            placeholder={l(
              "快速配对：粘贴 install_mac_mini.sh 输出的 principia://connect?endpoint=...&token=...",
              "Quick Pair: paste principia://connect?endpoint=...&token=... from install_mac_mini.sh"
            )}
            className="flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-[11.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)]"
          />
          <button
            type="button"
            onClick={handleApplyPairingUri}
            disabled={!pairingUri.trim()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 font-medium text-[var(--ink-primary)] hover:border-[var(--accent-terracotta)] disabled:opacity-45"
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>{l("解析配对码", "Parse URI")}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1 block">
            <span className="text-[11px] font-medium text-[var(--ink-secondary)]">
              {l(
                "Mac mini Tailscale 地址（Web 同源模式可留空）",
                "Mac mini Tailscale Endpoint (blank = same-origin Web)"
              )}
            </span>
            <input
              type="text"
              value={endpointInput}
              onChange={(e) => setEndpointInput(e.target.value)}
              placeholder="http://mac-mini.tailnet.ts.net:8000"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--ink-primary)]"
            />
          </label>

          <label className="space-y-1 block">
            <span className="text-[11px] font-medium text-[var(--ink-secondary)]">
              {l("节点访问密钥 (PRINCIPIA_API_TOKEN)", "Node Bearer Token (PRINCIPIA_API_TOKEN)")}
            </span>
            <input
              type="password"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder={l("输入 ~/.principia/mac-mini.env 中的密钥", "Token from ~/.principia/mac-mini.env")}
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--ink-primary)]"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="submit"
            disabled={probing}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--ink-primary)] px-4 py-2 font-medium text-[var(--bg-canvas)] hover:opacity-90 disabled:opacity-50"
          >
            {probing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
            <span>{l("测速验证并保存节点配置", "Verify Latency & Save Node")}</span>
          </button>

          {probeInfo && (
            <span
              className={`font-mono text-[11.5px] ${
                probeInfo.ok ? "text-[var(--accent-sage)]" : "text-[var(--accent-terracotta)]"
              }`}
            >
              {probeInfo.message}
            </span>
          )}
        </div>
      </form>

      {/* Dual Over-The-Air Update Cards (Backend Daemon OTA + Desktop App OTA) */}
      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 border-t border-[var(--border-hairline)] pt-4">
        {/* Card A: Mac mini Backend OTA */}
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-medium text-[var(--ink-primary)]">
              <HardDrive className="h-4 w-4 text-[var(--accent-terracotta)]" />
              <span>{l("Mac mini 常驻后端 OTA 热部署", "Mac mini Backend Daemon OTA")}</span>
            </div>
            <button
              type="button"
              disabled={checkingBackendOta || applyingBackendOta}
              onClick={handleCheckBackendOta}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--ink-primary)] hover:border-[var(--accent-terracotta)]"
            >
              {checkingBackendOta ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <GitBranch className="h-3 w-3 text-[var(--accent-terracotta)]" />
              )}
              <span>{l("检查远端提交", "Check Git OTA")}</span>
            </button>
          </div>

          <p className="text-[11.5px] text-[var(--ink-secondary)]">
            {l(
              "自动执行 SQLite WAL 在线热备份 → git ff-only 拉取 → uv sync → 预检通过后由 launchd 无缝平滑重启，失败自动回滚",
              "Atomic SQLite WAL hot-backup → git pull → uv sync → import check → graceful launchd respawn with auto-rollback"
            )}
          </p>

          {otaCheck && (
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 space-y-2 font-mono text-[11px]">
              <div className="flex items-center justify-between">
                <span>
                  {otaCheck.current_short_sha} → {otaCheck.remote_short_sha}
                </span>
                <span
                  className={
                    otaCheck.update_available
                      ? "text-[var(--accent-terracotta)] font-semibold"
                      : "text-[var(--accent-sage)]"
                  }
                >
                  {otaCheck.update_available
                    ? l(`发现 ${otaCheck.behind_count} 个新提交`, `${otaCheck.behind_count} commits ready`)
                    : l("已是最新", "Up to date")}
                </span>
              </div>

              {otaCheck.changelog.length > 0 && (
                <ul className="max-h-24 overflow-y-auto space-y-1 text-[10.5px] text-[var(--ink-secondary)]">
                  {otaCheck.changelog.map((c) => (
                    <li key={c.sha} className="truncate">
                      <span className="text-[var(--ink-primary)]">{c.sha}</span> · {c.subject}
                    </li>
                  ))}
                </ul>
              )}

              {otaCheck.update_available && (
                <button
                  type="button"
                  disabled={applyingBackendOta}
                  onClick={handleApplyBackendOta}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--accent-terracotta)] px-3 py-1.5 text-xs font-semibold text-white dark:text-[#141412] hover:opacity-90"
                >
                  {applyingBackendOta ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CloudDownload className="h-3.5 w-3.5" />
                  )}
                  <span>{l("立即 OTA 升级并重启 Mac mini 后端", "Apply OTA & Restart Mac mini")}</span>
                </button>
              )}
            </div>
          )}

          {backendOtaBanner && (
            <div className="font-mono text-[11px] text-[var(--accent-sage)]">{backendOtaBanner}</div>
          )}
        </div>

        {/* Card B: Tauri v2 Desktop Client App OTA */}
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-medium text-[var(--ink-primary)]">
              <Laptop className="h-4 w-4 text-[var(--accent-slate)]" />
              <span>{l("Desktop 客户端签名 OTA 更新", "Desktop App Signed OTA")}</span>
            </div>
            <button
              type="button"
              disabled={checkingDesktopOta || installingDesktopOta}
              onClick={handleCheckDesktopOta}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--ink-primary)] hover:border-[var(--ink-primary)]"
            >
              {checkingDesktopOta ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="h-3 w-3" />
              )}
              <span>{l("检查客户端更新", "Check App Update")}</span>
            </button>
          </div>

          <p className="text-[11.5px] text-[var(--ink-secondary)]">
            {l(
              "基于 Tauri v2 原生 Updater 插件订阅 GitHub Releases 签名清单 (latest.json)，下载校验通过后自动热替换重启应用",
              "Powered by Tauri v2 native Updater subscribed to signed GitHub Releases (latest.json) with Ed25519 verification"
            )}
          </p>

          {desktopOta?.available && (
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 space-y-2 font-mono text-[11px]">
              <div className="flex items-center justify-between">
                <span>
                  v{desktopOta.currentVersion} → v{desktopOta.version}
                </span>
                <span className="text-[var(--accent-terracotta)] font-semibold">
                  {l("新版本就绪", "Ready")}
                </span>
              </div>
              {desktopOta.body && (
                <div className="text-[10.5px] text-[var(--ink-secondary)] line-clamp-2">
                  {desktopOta.body}
                </div>
              )}
              <button
                type="button"
                disabled={installingDesktopOta}
                onClick={handleInstallDesktopOta}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--ink-primary)] px-3 py-1.5 text-xs font-semibold text-[var(--bg-canvas)]"
              >
                {installingDesktopOta ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CloudDownload className="h-3.5 w-3.5" />
                )}
                <span>{l("下载安装并重启桌面端", "Install & Relaunch App")}</span>
              </button>
            </div>
          )}

          {desktopOtaMsg && (
            <div className="font-mono text-[11px] text-[var(--ink-secondary)]">{desktopOtaMsg}</div>
          )}
        </div>
      </div>
    </div>
  );
}

export function SidebarNodeStatusPill({ collapsed }: { collapsed: boolean }) {
  const { l } = useWorkbench();
  const [modalOpen, setModalOpen] = useState(false);
  const [nodeInfo, setNodeInfo] = useState<{
    online: boolean;
    name: string;
    sha: string;
    authError?: boolean;
  }>({ online: true, name: "Local", sha: "" });

  const checkHealth = useCallback(async () => {
    try {
      const st = await apiFetch<NodeSystemStatusResponse>("/api/system/status");
      setNodeInfo({
        online: true,
        name: st.host.node_name,
        sha: st.git.short_sha,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      const isAuth = msg.includes("UNAUTHORIZED") || msg.includes("401");
      setNodeInfo({
        online: false,
        name: isTauriDesktop() ? "Mac mini" : "Offline",
        sha: "",
        authError: isAuth,
      });
    }
  }, []);

  useEffect(() => {
    checkHealth();
    const onNodeChanged = () => checkHealth();
    const onAuthErr = () => {
      setNodeInfo((prev) => ({ ...prev, online: false, authError: true }));
      setModalOpen(true);
    };
    window.addEventListener("principia:node-changed", onNodeChanged);
    window.addEventListener("principia:auth-error", onAuthErr);
    return () => {
      window.removeEventListener("principia:node-changed", onNodeChanged);
      window.removeEventListener("principia:auth-error", onAuthErr);
    };
  }, [checkHealth]);

  return (
    <>
      <button
        type="button"
        onClick={() => setModalOpen(true)}
        title={
          nodeInfo.online
            ? `${nodeInfo.name} · SHA ${nodeInfo.sha}`
            : l("点击配对连接 Mac mini 远端节点", "Click to pair Mac mini Tailscale node")
        }
        className={`flex w-full items-center justify-between rounded-lg border px-2 py-1 font-mono text-[10.5px] transition-colors ${
          nodeInfo.online
            ? "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]"
            : "border-[var(--accent-terracotta)] bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)]"
        }`}
      >
        <span className="flex items-center gap-1.5 min-w-0 truncate">
          {nodeInfo.online ? (
            <Wifi className="h-3 w-3 shrink-0 text-[var(--accent-sage)]" />
          ) : (
            <WifiOff className="h-3 w-3 shrink-0 text-[var(--accent-terracotta)]" />
          )}
          {!collapsed && (
            <span className="truncate">
              {nodeInfo.online
                ? nodeInfo.name
                : nodeInfo.authError
                ? l("需要节点密钥", "Token Required")
                : l("连接 Mac mini", "Pair Mac mini")}
            </span>
          )}
        </span>
        {!collapsed && nodeInfo.online && nodeInfo.sha && (
          <span className="text-[9.5px] text-[var(--ink-muted)] shrink-0">{nodeInfo.sha}</span>
        )}
      </button>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs animate-workbench-in"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <NodeConnectionPanel onCloseModal={() => setModalOpen(false)} />
          </div>
        </div>
      )}
    </>
  );
}
