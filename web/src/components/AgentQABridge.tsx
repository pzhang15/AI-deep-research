"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { Locale, ThemeMode, useWorkbench } from "@/lib/i18n";
import { getPendingOutboxCount } from "@/lib/offlineCache";

export interface GraphQATelemetry {
  graphId: string;
  renderedNodes: number;
  renderedEdges: number;
  focusId: string | null;
  extra?: Record<string, unknown>;
  updatedAt: number;
}

interface QAErrorEntry {
  type: "error" | "unhandledrejection";
  message: string;
  ts: number;
}

interface PrincipiaQABridgeAPI {
  version: string;
  dumpState: () => Promise<Record<string, unknown>>;
  auditDOM: () => Record<string, unknown>;
  setTheme: (mode: ThemeMode) => void;
  setLocale: (loc: Locale) => void;
  registerGraph: (telemetry: Omit<GraphQATelemetry, "updatedAt">) => void;
}

declare global {
  interface Window {
    __PRINCIPIA_QA__?: PrincipiaQABridgeAPI;
  }
}

const graphRegistry: Record<string, GraphQATelemetry> = {};
const errorRingBuffer: QAErrorEntry[] = [];

export function reportGraphToQABridge(telemetry: Omit<GraphQATelemetry, "updatedAt">) {
  if (typeof window === "undefined") return;
  graphRegistry[telemetry.graphId] = {
    ...telemetry,
    updatedAt: Date.now(),
  };
}

function parseCssRgb(cssColor: string): [number, number, number, number] | null {
  const m = cssColor.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)/i);
  if (!m) return null;
  return [
    Number(m[1]) / 255,
    Number(m[2]) / 255,
    Number(m[3]) / 255,
    m[4] !== undefined ? Number(m[4]) : 1,
  ];
}

function luminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(fgCss: string, bgCss: string): number | null {
  const fg = parseCssRgb(fgCss);
  const bg = parseCssRgb(bgCss);
  if (!fg || !bg || bg[3] < 0.85) return null;
  const l1 = luminance([fg[0], fg[1], fg[2]]);
  const l2 = luminance([bg[0], bg[1], bg[2]]);
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

export function AgentQABridge() {
  const pathname = usePathname();
  const { locale, setLocale, theme, resolvedTheme, setTheme, inspectorOpen } = useWorkbench();

  useEffect(() => {
    const onError = (ev: ErrorEvent) => {
      errorRingBuffer.push({
        type: "error",
        message: ev.message || String(ev.error || "Unknown error"),
        ts: Date.now(),
      });
      if (errorRingBuffer.length > 30) errorRingBuffer.shift();
    };
    const onRejection = (ev: PromiseRejectionEvent) => {
      errorRingBuffer.push({
        type: "unhandledrejection",
        message: String(ev.reason || "Unhandled promise rejection"),
        ts: Date.now(),
      });
      if (errorRingBuffer.length > 30) errorRingBuffer.shift();
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  useEffect(() => {
    const auditDOM = () => {
      const issues: Array<Record<string, unknown>> = [];
      const rootStyle = window.getComputedStyle(document.body);
      const bodyText = document.body.innerText || "";

      if (/\\documentclass\b|\\begin\{document\}/i.test(bodyText)) {
        issues.push({
          code: "RAW_LATEX_LEAK",
          detail: "Detected unprocessed \\documentclass or \\begin{document} in visible DOM text.",
        });
      }

      const rightPanel = document.querySelector<HTMLElement>('[data-agent-id="right-sidepanel"]');
      let rightPanelFullHeight = true;
      if (rightPanel && rightPanel.getAttribute("data-agent-open") === "true") {
        const rect = rightPanel.getBoundingClientRect();
        if (rect.width > 0 && Math.abs(rect.height - window.innerHeight) > 4) {
          rightPanelFullHeight = false;
          issues.push({
            code: "SIDEPANEL_NOT_FULL_HEIGHT",
            measuredHeight: rect.height,
            viewportHeight: window.innerHeight,
          });
        }
      }

      const bodyRatio = contrastRatio(rootStyle.color, rootStyle.backgroundColor);
      if (bodyRatio !== null && bodyRatio < 7.0) {
        issues.push({
          code: "LOW_BODY_CONTRAST",
          ratio: bodyRatio,
          theme: resolvedTheme,
        });
      }

      const graphEls = Array.from(document.querySelectorAll<HTMLElement>("[data-rendered-nodes]"));
      const domGraphs = graphEls.map((el) => ({
        agentId: el.getAttribute("data-agent-id"),
        renderedNodes: Number(el.getAttribute("data-rendered-nodes") || 0),
        renderedEdges: Number(el.getAttribute("data-rendered-edges") || 0),
      }));

      return {
        passed: issues.length === 0,
        route: pathname,
        resolvedTheme,
        bodyContrastRatio: bodyRatio,
        rightPanelFullHeight,
        domGraphs,
        issues,
      };
    };

    const dumpState = async () => {
      const outboxPending = await getPendingOutboxCount().catch(() => 0);
      const leftFilter = document.querySelector<HTMLElement>('[data-agent-id="left-filter-sidebar"]');
      const rightPanel = document.querySelector<HTMLElement>('[data-agent-id="right-sidepanel"]');
      return {
        route: pathname,
        locale,
        theme,
        resolvedTheme,
        panels: {
          inspectorOpenState: inspectorOpen,
          leftFilterOpen: leftFilter?.getAttribute("data-agent-open") === "true",
          leftActiveFilters: Number(leftFilter?.getAttribute("data-active-filters") || 0),
          rightSidepanelOpen: rightPanel?.getAttribute("data-agent-open") === "true",
          rightSidepanelRect: rightPanel ? rightPanel.getBoundingClientRect().toJSON() : null,
        },
        graphs: { ...graphRegistry },
        offlineOutboxPending: outboxPending,
        recentErrors: [...errorRingBuffer],
      };
    };

    window.__PRINCIPIA_QA__ = {
      version: "0.9.0",
      dumpState,
      auditDOM,
      setTheme,
      setLocale,
      registerGraph: reportGraphToQABridge,
    };
  }, [pathname, locale, setLocale, theme, resolvedTheme, setTheme, inspectorOpen]);

  return null;
}
