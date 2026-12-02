export interface RemoteNodeConfig {
  endpoint: string; // e.g. "http://mac-mini.tailnet.ts.net:8000" ("" = same-origin web proxy)
  apiToken: string;
}

export interface NodePingResponse {
  ok: boolean;
  service: string;
  version: string;
  node_name: string;
  os: string;
  arch: string;
  git_short_sha: string;
  git_branch: string;
  auth_required: boolean;
  uptime_sec: number;
  server_time: string;
}

export interface NodeSystemStatusResponse {
  version: string;
  host: {
    node_name: string;
    hostname: string;
    os: string;
    os_release: string;
    arch: string;
    python_version: string;
    pid: number;
    boot_utc: string;
    uptime_sec: number;
  };
  git: {
    branch: string;
    sha: string;
    short_sha: string;
    subject: string;
    commit_time: string;
    author: string;
    dirty: boolean;
  };
  tailscale: {
    installed: boolean;
    connected: boolean;
    dns_name?: string;
    ipv4?: string;
    recommended_endpoint?: string;
  };
  auth_enabled: boolean;
  auto_ota_enabled: boolean;
  auto_sync_enabled: boolean;
  auto_sync_interval_hours: number;
  database: {
    backend: string;
    size_mb: number;
    active_papers: number;
    backups: Array<{ filename: string; size_mb: number; created_at: string }>;
  };
}

export interface BackendOtaCheckResponse {
  checked: boolean;
  error?: string;
  branch?: string;
  update_available: boolean;
  current_sha: string;
  current_short_sha: string;
  remote_sha: string;
  remote_short_sha: string;
  behind_count: number;
  ahead_count: number;
  dirty?: boolean;
  changelog: Array<{ sha: string; subject: string; author: string; date: string }>;
}

const STORAGE_ENDPOINT_KEY = "principia.remote.endpoint";
const STORAGE_TOKEN_KEY = "principia.remote.apiToken";

export function isTauriDesktop(): boolean {
  if (typeof window === "undefined") {
    return process.env.NEXT_PUBLIC_DESKTOP_SHELL === "1";
  }
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.__TAURI_INTERNALS__ || w.__TAURI__ || process.env.NEXT_PUBLIC_DESKTOP_SHELL === "1");
}

export function normalizeEndpointUrl(raw: string): string {
  const trimmed = (raw || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

export function getRemoteNodeConfig(): RemoteNodeConfig {
  if (typeof window === "undefined") {
    return {
      endpoint: process.env.NEXT_PUBLIC_DEFAULT_BACKEND_URL || "",
      apiToken: "",
    };
  }
  const savedEndpoint = localStorage.getItem(STORAGE_ENDPOINT_KEY);
  const savedToken = localStorage.getItem(STORAGE_TOKEN_KEY) || "";
  if (savedEndpoint !== null) {
    return {
      endpoint: normalizeEndpointUrl(savedEndpoint),
      apiToken: savedToken.trim(),
    };
  }
  return {
    endpoint: isTauriDesktop()
      ? normalizeEndpointUrl(process.env.NEXT_PUBLIC_DEFAULT_BACKEND_URL || "http://127.0.0.1:8000")
      : "",
    apiToken: savedToken.trim(),
  };
}

export function saveRemoteNodeConfig(cfg: RemoteNodeConfig): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(STORAGE_ENDPOINT_KEY, normalizeEndpointUrl(cfg.endpoint));
  localStorage.setItem(STORAGE_TOKEN_KEY, (cfg.apiToken || "").trim());
  window.dispatchEvent(new CustomEvent("principia:node-changed"));
  window.dispatchEvent(new CustomEvent("observatory:refresh"));
}

export function parsePairingUriOrInput(input: string): RemoteNodeConfig | null {
  const s = (input || "").trim();
  if (!s) return null;
  if (s.startsWith("principia://")) {
    try {
      const url = new URL(s.replace(/^principia:\/\//i, "http://principia.local/"));
      const ep = url.searchParams.get("endpoint") || url.searchParams.get("url") || "";
      const tok = url.searchParams.get("token") || "";
      if (ep) {
        return { endpoint: normalizeEndpointUrl(ep), apiToken: tok.trim() };
      }
    } catch {
      return null;
    }
  }
  return { endpoint: normalizeEndpointUrl(s), apiToken: "" };
}

export function resolveBackendApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  const { endpoint } = getRemoteNodeConfig();
  if (!endpoint) return cleanPath;
  return `${endpoint}${cleanPath}`;
}

export function getBackendAuthHeaders(): Record<string, string> {
  const { apiToken } = getRemoteNodeConfig();
  if (!apiToken) return {};
  return {
    Authorization: `Bearer ${apiToken}`,
  };
}

export async function probeNodeEndpoint(
  endpoint: string,
  apiToken: string
): Promise<{ latencyMs: number; ping: NodePingResponse; authValid: boolean }> {
  const base = normalizeEndpointUrl(endpoint);
  const pingUrl = base ? `${base}/api/system/ping` : "/api/system/ping";
  const t0 = performance.now();
  const res = await fetch(pingUrl, { cache: "no-store" });
  const latencyMs = Math.max(1, Math.round(performance.now() - t0));
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const ping = (await res.json()) as NodePingResponse;

  let authValid = true;
  if (ping.auth_required) {
    const statusUrl = base ? `${base}/api/system/status` : "/api/system/status";
    const sRes = await fetch(statusUrl, {
      cache: "no-store",
      headers: apiToken ? { Authorization: `Bearer ${apiToken}` } : {},
    });
    authValid = sRes.ok;
  }
  return { latencyMs, ping, authValid };
}

// ---------------------------------------------------------------------------
// Tauri v2 Native Desktop Client Over-The-Air (OTA) Updater Bridge
// Uses window.__TAURI_INTERNALS__.invoke directly so Next.js Web builds need zero native deps
// ---------------------------------------------------------------------------

export interface DesktopUpdateMetadata {
  available: boolean;
  currentVersion?: string;
  version?: string;
  body?: string;
  date?: string;
  rid?: number;
}

async function tauriInvoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const w = window as unknown as {
    __TAURI_INTERNALS__?: { invoke: (c: string, a?: Record<string, unknown>) => Promise<T> };
  };
  if (!w.__TAURI_INTERNALS__?.invoke) {
    throw new Error("NOT_TAURI_RUNTIME");
  }
  return w.__TAURI_INTERNALS__.invoke(cmd, args);
}

export async function checkDesktopAppOta(): Promise<DesktopUpdateMetadata> {
  if (!isTauriDesktop()) {
    return { available: false };
  }
  const meta = await tauriInvoke<{
    rid: number;
    currentVersion: string;
    version: string;
    date?: string;
    body?: string;
  } | null>("plugin:updater|check");

  if (!meta) {
    return { available: false };
  }
  return {
    available: true,
    rid: meta.rid,
    currentVersion: meta.currentVersion,
    version: meta.version,
    body: meta.body,
    date: meta.date,
  };
}

export async function installDesktopAppOtaAndRelaunch(rid: number): Promise<void> {
  await tauriInvoke("plugin:updater|download_and_install", {
    rid,
    onEvent: undefined,
  });
  await tauriInvoke("plugin:process|restart");
}
