"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  apiFetch,
  ArtifactItem,
  HypothesisItem,
  LineageEdgeItem,
  PaperHighlights,
  WorkbenchSettingsResponse,
} from "./api";

export type Locale = "zh" | "en";
export type ThemeMode = "light" | "dark" | "system";
export type TitleDisplay = "original" | "bilingual";

interface WorkbenchContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  theme: ThemeMode;
  resolvedTheme: "light" | "dark";
  setTheme: (next: ThemeMode) => void;
  toggleTheme: () => void;
  titleDisplay: TitleDisplay;
  setTitleDisplay: (next: TitleDisplay) => void;
  inspectorOpen: boolean;
  setInspectorOpen: (open: boolean) => void;
  toggleInspector: () => void;
  l: (zh: string, en: string) => string;
  paperTitle: (p: { title: string; title_zh?: string; headline_en?: string }) => string;
  paperSecondaryTitle: (p: { title: string; title_zh?: string; headline_en?: string }) => string | null;
  paperSubtopic: (p: { subtopic?: string; subtopic_en?: string }) => string;
  paperThesis: (p: { tldr_zh: string; tldr_en?: string; summary_text?: string }) => string;
  paperHighlights: (p: ArtifactItem) => PaperHighlights;
  edgeShortDelta: (e: LineageEdgeItem) => string;
  edgeFullDelta: (e: LineageEdgeItem) => string;
  hypText: (h: HypothesisItem) => {
    title: string;
    claim: string;
    experiment: string;
    falsification: string;
  };
}

const WorkbenchContext = createContext<WorkbenchContextValue | null>(null);

const STORAGE_LOCALE_KEY = "principia:locale";
const STORAGE_THEME_KEY = "principia:theme";
const STORAGE_TITLE_KEY = "principia:title_display_v5";
const STORAGE_INSPECTOR_KEY = "principia:inspector_open";

function applyDomTheme(mode: ThemeMode, animate = false): "light" | "dark" {
  if (typeof window === "undefined") return "light";
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const resolved: "light" | "dark" =
    mode === "system" ? (prefersDark ? "dark" : "light") : mode;

  const root = document.documentElement;
  if (animate) {
    root.classList.add("theme-transition");
    window.setTimeout(() => root.classList.remove("theme-transition"), 280);
  }
  root.setAttribute("data-theme", resolved);
  return resolved;
}

export function WorkbenchProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>("zh");
  const [theme, setThemeState] = useState<ThemeMode>("light");
  const [resolvedTheme, setResolvedTheme] = useState<"light" | "dark">("light");
  const [titleDisplay, setTitleDisplayState] = useState<TitleDisplay>("bilingual");
  const [inspectorOpen, setInspectorOpenState] = useState<boolean>(true);

  useEffect(() => {
    let initialTheme: ThemeMode = "light";
    try {
      const savedL = window.localStorage.getItem(STORAGE_LOCALE_KEY);
      if (savedL === "zh" || savedL === "en") setLocaleState(savedL);

      const savedTheme = window.localStorage.getItem(STORAGE_THEME_KEY);
      if (savedTheme === "light" || savedTheme === "dark" || savedTheme === "system") {
        initialTheme = savedTheme;
        setThemeState(savedTheme);
      }

      const savedT = window.localStorage.getItem(STORAGE_TITLE_KEY);
      if (savedT === "original" || savedT === "bilingual") setTitleDisplayState(savedT);

      const savedI = window.localStorage.getItem(STORAGE_INSPECTOR_KEY);
      if (savedI === "true" || savedI === "false") setInspectorOpenState(savedI === "true");
    } catch {}

    setResolvedTheme(applyDomTheme(initialTheme, false));

    apiFetch<WorkbenchSettingsResponse>("/api/settings")
      .then((res) => {
        if (!window.localStorage.getItem(STORAGE_LOCALE_KEY)) {
          setLocaleState(res.preferences.locale || "zh");
        }
        if (!window.localStorage.getItem(STORAGE_THEME_KEY) && res.preferences.theme) {
          setThemeState(res.preferences.theme);
          setResolvedTheme(applyDomTheme(res.preferences.theme, false));
        }
        if (!window.localStorage.getItem(STORAGE_TITLE_KEY) && res.preferences.title_display) {
          setTitleDisplayState(res.preferences.title_display);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (theme !== "system") return;
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setResolvedTheme(applyDomTheme("system", true));
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [theme]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      window.localStorage.setItem(STORAGE_LOCALE_KEY, next);
      document.documentElement.lang = next === "zh" ? "zh-CN" : "en";
    } catch {}
    apiFetch("/api/settings", {
      method: "PUT",
      body: JSON.stringify({ locale: next }),
    }).catch(() => {});
  }, []);

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next);
    setResolvedTheme(applyDomTheme(next, true));
    try {
      window.localStorage.setItem(STORAGE_THEME_KEY, next);
    } catch {}
    apiFetch("/api/settings", {
      method: "PUT",
      body: JSON.stringify({ theme: next }),
    }).catch(() => {});
  }, []);

  const toggleTheme = useCallback(() => {
    const next: ThemeMode = resolvedTheme === "dark" ? "light" : "dark";
    setTheme(next);
  }, [resolvedTheme, setTheme]);

  const setTitleDisplay = useCallback((next: TitleDisplay) => {
    setTitleDisplayState(next);
    try {
      window.localStorage.setItem(STORAGE_TITLE_KEY, next);
    } catch {}
    apiFetch("/api/settings", {
      method: "PUT",
      body: JSON.stringify({ title_display: next }),
    }).catch(() => {});
  }, []);

  const setInspectorOpen = useCallback((open: boolean) => {
    setInspectorOpenState(open);
    try {
      window.localStorage.setItem(STORAGE_INSPECTOR_KEY, String(open));
    } catch {}
  }, []);

  const toggleInspector = useCallback(() => {
    setInspectorOpenState((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_INSPECTOR_KEY, String(next));
      } catch {}
      return next;
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        toggleInspector();
      } else if (!inInput && !e.metaKey && !e.ctrlKey && !e.altKey && e.key === "]") {
        e.preventDefault();
        toggleInspector();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleInspector]);

  const l = useCallback(
    (zh: string, en: string) => (locale === "zh" ? zh : en),
    [locale]
  );

  const paperTitle = useCallback(
    (p: { title: string; title_zh?: string; headline_en?: string }) => {
      if (titleDisplay === "original") {
        return p.title;
      }
      if (locale === "zh") {
        return p.title_zh || p.title;
      }
      return p.headline_en || p.title;
    },
    [locale, titleDisplay]
  );

  const paperSecondaryTitle = useCallback(
    (p: { title: string; title_zh?: string; headline_en?: string }) => {
      if (titleDisplay === "original") {
        return null;
      }
      const primary = locale === "zh" ? p.title_zh || p.title : p.headline_en || p.title;
      if (primary && primary !== p.title) {
        return p.title;
      }
      return null;
    },
    [locale, titleDisplay]
  );

  const paperSubtopic = useCallback(
    (p: { subtopic?: string; subtopic_en?: string }) =>
      locale === "zh" ? p.subtopic || "" : p.subtopic_en || p.subtopic || "",
    [locale]
  );

  const paperThesis = useCallback(
    (p: { tldr_zh: string; tldr_en?: string; summary_text?: string }) =>
      locale === "zh"
        ? p.tldr_zh || p.summary_text || ""
        : p.tldr_en || p.summary_text || p.tldr_zh,
    [locale]
  );

  const paperHighlights = useCallback(
    (p: ArtifactItem): PaperHighlights =>
      locale === "zh" ? p.highlights : p.highlights_en || p.highlights,
    [locale]
  );

  const edgeShortDelta = useCallback(
    (e: LineageEdgeItem) =>
      locale === "zh"
        ? e.mechanism_delta_short
        : e.mechanism_delta_short_en || e.mechanism_delta_short,
    [locale]
  );

  const edgeFullDelta = useCallback(
    (e: LineageEdgeItem) =>
      locale === "zh" ? e.delta_summary : e.delta_summary_en || e.delta_summary,
    [locale]
  );

  const hypText = useCallback(
    (h: HypothesisItem) => ({
      title: locale === "zh" ? h.title : h.title_en || h.title,
      claim: locale === "zh" ? h.core_claim : h.core_claim_en || h.core_claim,
      experiment:
        locale === "zh"
          ? h.toy_experiment_design
          : h.toy_experiment_design_en || h.toy_experiment_design,
      falsification:
        locale === "zh"
          ? h.falsification_criterion
          : h.falsification_criterion_en || h.falsification_criterion,
    }),
    [locale]
  );

  return (
    <WorkbenchContext.Provider
      value={{
        locale,
        setLocale,
        theme,
        resolvedTheme,
        setTheme,
        toggleTheme,
        titleDisplay,
        setTitleDisplay,
        inspectorOpen,
        setInspectorOpen,
        toggleInspector,
        l,
        paperTitle,
        paperSecondaryTitle,
        paperSubtopic,
        paperThesis,
        paperHighlights,
        edgeShortDelta,
        edgeFullDelta,
        hypText,
      }}
    >
      {children}
    </WorkbenchContext.Provider>
  );
}

export function useWorkbench(): WorkbenchContextValue {
  const ctx = useContext(WorkbenchContext);
  if (!ctx) {
    throw new Error("useWorkbench must be used inside WorkbenchProvider");
  }
  return ctx;
}
