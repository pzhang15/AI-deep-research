"use client";

import React, { useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import rehypeHighlight from "rehype-highlight";
import katex from "katex";
import { Check, Code2, Copy, Eye } from "lucide-react";
import { useWorkbench } from "@/lib/i18n";

export const CUSTOM_MACROS: Record<string, string> = {
  "\\M": "\\mathcal{M}",
  "\\D": "\\mathcal{D}",
  "\\H": "\\mathcal{H}",
  "\\O": "\\mathcal{O}",
  "\\mb": "\\mathbf",
  "\\bm": "\\boldsymbol",
  "\\R": "\\mathbb{R}",
  "\\E": "\\mathbb{E}",
  "\\P": "\\mathbb{P}",
  "\\L": "\\mathcal{L}",
  "\\N": "\\mathbb{N}",
  "\\Z": "\\mathbb{Z}",
  "\\1": "\\mathbb{I}",
  "\\undermath": "\\underbrace",
  "\\norm": "\\left\\|#1\\right\\|",
  "\\abs": "\\left|#1\\right|",
  "\\ip": "\\langle #1, #2 \\rangle",
  "\\softmax": "\\operatorname{softmax}",
  "\\diag": "\\operatorname{diag}",
  "\\tr": "\\operatorname{tr}",
  "\\argmin": "\\operatorname*{arg\\,min}",
  "\\argmax": "\\operatorname*{arg\\,max}",
  "\\KL": "D_{\\mathrm{KL}}",
  "\\Var": "\\operatorname{Var}",
  "\\clip": "\\operatorname{clip}",
  "\\sgn": "\\operatorname{sgn}",
};

function cleanMathExpr(expr: string): string {
  return (expr || "")
    .replace(/\\vspace\{[^}]*\}/g, "")
    .replace(/\\hspace\{[^}]*\}/g, " ")
    .replace(/\\label\{[^}]*\}/g, "")
    .replace(/\\notag\b/g, "")
    .replace(/\\nonumber\b/g, "")
    .replace(/\\allowbreak\b/g, "")
    .trim();
}

/**
 * Normalize arXiv & LLM Markdown+LaTeX into canonical delimiters that `remark-math@6` + `rehype-katex`
 * parse with 100% reliability (while protecting fenced & inline code blocks).
 */
export function normalizeArxivLatex(md: string): string {
  if (!md) return "";

  const codeVault: string[] = [];
  const stashCode = (chunk: string) => {
    const idx = codeVault.length;
    codeVault.push(chunk);
    return `@@PRINCIPIA_CODE_${idx}@@`;
  };

  // 1. Protect fenced code blocks and inline backtick spans
  let work = md
    .replace(/```[\s\S]*?```/g, stashCode)
    .replace(/`[^`\n]+`/g, stashCode);

  // 2. Strip layout-only LaTeX commands
  work = work
    .replace(/\\vspace\{[^}]*\}/g, "")
    .replace(/\\hspace\{[^}]*\}/g, " ")
    .replace(/\\label\{[^}]*\}/g, "")
    .replace(/\\notag\b/g, "")
    .replace(/\\nonumber\b/g, "")
    .replace(/\\allowbreak\b/g, "");

  // 3. Normalize \[ ... \] -> display $$ block, and \( ... \) -> inline $...$
  work = work.replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => {
    const cleaned = inner.trim();
    return cleaned ? `\n\n$$\n${cleaned}\n$$\n\n` : "";
  });
  work = work.replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner: string) => {
    const cleaned = inner.replace(/\s*\n\s*/g, " ").trim();
    return cleaned ? `$${cleaned}$` : "";
  });

  // 4. Stash existing $$ ... $$ blocks and promote single-line $$...$$ intoremark-math@6 multi-line blocks
  const mathVault: string[] = [];
  work = work.replace(/\$\$([\s\S]*?)\$\$/g, (_m, inner: string) => {
    const cleaned = inner.trim();
    if (!cleaned) return "";
    const idx = mathVault.length;
    mathVault.push(`\n\n$$\n${cleaned}\n$$\n\n`);
    return `@@PRINCIPIA_DISPLAY_MATH_${idx}@@`;
  });

  // 5. Wrap bare \begin{equation|align|gather|multline} environments that weren't inside $$...$$
  work = work.replace(
    /\\begin\{(equation|align|aligned|gather|multline)(\*?)\}([\s\S]*?)\\end\{\1\2\}/g,
    (full) => {
      const idx = mathVault.length;
      mathVault.push(`\n\n$$\n${full.trim()}\n$$\n\n`);
      return `@@PRINCIPIA_DISPLAY_MATH_${idx}@@`;
    }
  );

  // 6. Trim accidental inner spaces inside single-dollar inline math `$ expr $` -> `$expr$`
  //    (avoids currency false positives by requiring non-currency or math characters)
  work = work.replace(
    /\$(?!\$)([^\n$]+?)\$(?!\$)/g,
    (full, inner: string) => {
      const trimmed = inner.trim();
      if (!trimmed) return full;
      // Ignore plain currency spans like "$100 to $200" where inner starts with digits + spaces + words
      if (/^\d+(?:[.,]\d+)?\s+[A-Za-z\u4e00-\u9fff]/.test(trimmed)) {
        return full;
      }
      return `$${trimmed}$`;
    }
  );

  // 7. Restore stashed display math and code spans
  work = work.replace(
    /@@PRINCIPIA_DISPLAY_MATH_(\d+)@@/g,
    (_m, i: string) => mathVault[Number(i)] ?? ""
  );
  work = work.replace(/\n{3,}/g, "\n\n");
  work = work.replace(
    /@@PRINCIPIA_CODE_(\d+)@@/g,
    (_m, i: string) => codeVault[Number(i)] ?? ""
  );

  return work;
}

function renderKatexSafe(latex: string, displayMode: boolean): string {
  const cleaned = cleanMathExpr(latex);
  if (!cleaned) return "";
  try {
    return katex.renderToString(cleaned, {
      displayMode,
      throwOnError: false,
      strict: "ignore",
      trust: true,
      macros: { ...CUSTOM_MACROS },
    });
  } catch {
    return `<code>${cleaned
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")}</code>`;
  }
}

type InlineToken =
  | { kind: "text"; value: string }
  | { kind: "bold"; value: string }
  | { kind: "code"; value: string }
  | { kind: "math"; value: string; display: boolean };

const INLINE_TOKEN_RE =
  /(`[^`\n]+`)|(\$\$[\s\S]+?\$\$)|(\\\[[\s\S]+?\\\])|(\\\([\s\S]+?\\\))|(\$(?!\$)(?:\\.|[^$\n])+?\$(?!\$))|(\*\*[^*\n]+?\*\*)/g;

function tokenizeInlineMathAndStyle(input: string): InlineToken[] {
  if (!input) return [];
  const tokens: InlineToken[] = [];
  let lastIndex = 0;
  INLINE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = INLINE_TOKEN_RE.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: "text", value: input.slice(lastIndex, match.index) });
    }
    const full = match[0];
    if (match[1]) {
      tokens.push({ kind: "code", value: full.slice(1, -1) });
    } else if (match[2]) {
      tokens.push({ kind: "math", value: full.slice(2, -2), display: false });
    } else if (match[3]) {
      tokens.push({ kind: "math", value: full.slice(2, -2), display: false });
    } else if (match[4]) {
      tokens.push({ kind: "math", value: full.slice(2, -2), display: false });
    } else if (match[5]) {
      const inner = full.slice(1, -1);
      // Guard against currency strings like "$100 ... $200"
      if (/^\s*\d+(?:[.,]\d+)?\s+[A-Za-z\u4e00-\u9fff]/.test(inner)) {
        tokens.push({ kind: "text", value: full });
      } else {
        tokens.push({ kind: "math", value: inner, display: false });
      }
    } else if (match[6]) {
      tokens.push({ kind: "bold", value: full.slice(2, -2) });
    }
    lastIndex = match.index + full.length;
  }

  if (lastIndex < input.length) {
    tokens.push({ kind: "text", value: input.slice(lastIndex) });
  }
  return tokens;
}

/**
 * Lightweight inline LaTeX + inline `**bold**` / `` `code` `` renderer for cards, callouts,
 * table cells, ontology dossiers, highlights, edge deltas, and hover previews.
 * Never wraps in block `<p>` or `<div>`, so it composes cleanly inside any `<p>`, `<span>`, or `<td>`.
 */
export function InlineMathText({
  text,
  className = "",
}: {
  text?: string | null;
  className?: string;
}) {
  const rendered = useMemo(() => {
    if (!text) return null;
    // Fast path when there are no math or inline-markdown sigils at all
    if (
      !text.includes("$") &&
      !text.includes("\\(") &&
      !text.includes("\\[") &&
      !text.includes("**") &&
      !text.includes("`")
    ) {
      return text;
    }
    const tokens = tokenizeInlineMathAndStyle(text);
    return tokens.map((tok, idx) => {
      if (tok.kind === "text") {
        return <React.Fragment key={idx}>{tok.value}</React.Fragment>;
      }
      if (tok.kind === "code") {
        return (
          <code
            key={idx}
            className="rounded bg-[var(--bg-subtle)] px-1 py-0.2 font-mono text-[0.88em] text-[var(--ink-primary)]"
          >
            {tok.value}
          </code>
        );
      }
      if (tok.kind === "bold") {
        return (
          <strong key={idx} className="font-semibold text-[var(--ink-primary)]">
            <InlineMathText text={tok.value} />
          </strong>
        );
      }
      const html = renderKatexSafe(tok.value, tok.display);
      return (
        <span
          key={idx}
          className="inline-math align-baseline"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    });
  }, [text]);

  if (!text) return null;
  return className ? <span className={className}>{rendered}</span> : <>{rendered}</>;
}

export function DisplayEquationBlock({
  latex,
  label,
}: {
  latex: string;
  label?: string;
}) {
  const { l } = useWorkbench();
  const [showRaw, setShowRaw] = useState(false);
  const [copied, setCopied] = useState(false);

  const html = useMemo(() => {
    const unwrapped = (latex || "")
      .trim()
      .replace(/^\$\$([\s\S]*)\$\$$/, "$1")
      .replace(/^\\\[([\s\S]*)\\\]$/, "$1");
    return renderKatexSafe(unwrapped, true);
  }, [latex]);

  const handleCopy = () => {
    navigator.clipboard.writeText(latex);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="my-3.5 overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
      <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] px-3 py-1.5 text-[11px] font-mono text-[var(--ink-secondary)]">
        <span>{label || l("数学方程", "Equation")}</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowRaw((v) => !v)}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors"
          >
            {showRaw ? <Eye className="h-3 w-3" /> : <Code2 className="h-3 w-3" />}
            {showRaw ? l("渲染视图", "Rendered") : l("LaTeX 源码", "LaTeX")}
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors"
          >
            {copied ? <Check className="h-3 w-3 text-[#366857]" /> : <Copy className="h-3 w-3" />}
            {copied ? l("已复制", "Copied") : l("复制", "Copy")}
          </button>
        </div>
      </div>
      {showRaw ? (
        <pre className="m-0 overflow-x-auto bg-[#1B1B19] p-3.5 text-xs font-mono leading-relaxed text-[#EAE8E1]">
          {latex}
        </pre>
      ) : (
        <div
          className="overflow-x-auto px-4 py-3 text-[var(--ink-primary)]"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      )}
    </div>
  );
}

export function MarkdownMath({ content }: { content: string }) {
  const normalized = useMemo(() => normalizeArxivLatex(content), [content]);

  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[
          [
            rehypeKatex,
            {
              throwOnError: false,
              strict: "ignore",
              trust: true,
              macros: { ...CUSTOM_MACROS },
            },
          ],
          rehypeHighlight,
        ]}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  );
}
