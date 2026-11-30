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

const CUSTOM_MACROS: Record<string, string> = {
  "\\M": "\\mathcal{M}",
  "\\mb": "\\mathbf",
  "\\bm": "\\boldsymbol",
  "\\R": "\\mathbb{R}",
  "\\E": "\\mathbb{E}",
  "\\L": "\\mathcal{L}",
  "\\N": "\\mathbb{N}",
  "\\undermath": "\\underbrace",
  "\\norm": "\\left\\|#1\\right\\|",
  "\\abs": "\\left|#1\\right|",
  "\\ip": "\\langle #1, #2 \\rangle",
  "\\softmax": "\\operatorname{softmax}",
  "\\diag": "\\operatorname{diag}",
  "\\tr": "\\operatorname{tr}",
};

function normalizeArxivLatex(md: string): string {
  return (md || "")
    .replace(/\\vspace\{[^}]*\}/g, "")
    .replace(/\\hspace\{[^}]*\}/g, " ")
    .replace(/\\label\{[^}]*\}/g, "")
    .replace(/\\notag/g, "")
    .replace(/\\nonumber/g, "");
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
    const cleaned = normalizeArxivLatex(latex).trim();
    try {
      return katex.renderToString(cleaned, {
        displayMode: true,
        throwOnError: false,
        strict: "ignore",
        trust: true,
        macros: { ...CUSTOM_MACROS },
      });
    } catch {
      return `<code class="text-xs">${cleaned}</code>`;
    }
  }, [latex]);

  const handleCopy = () => {
    navigator.clipboard.writeText(latex);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="my-3.5 overflow-hidden rounded-lg border border-[#E6E2D6] bg-white">
      <div className="flex items-center justify-between border-b border-[#F0EDE4] bg-[#FAF8F4] px-3 py-1.5 text-[11px] font-mono text-[#7D7A71]">
        <span>{label || l("数学方程", "Equation")}</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowRaw((v) => !v)}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[#EFECE3] hover:text-[#161614] transition-colors"
          >
            {showRaw ? <Eye className="h-3 w-3" /> : <Code2 className="h-3 w-3" />}
            {showRaw ? l("渲染视图", "Rendered") : l("LaTeX 源码", "LaTeX")}
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[#EFECE3] hover:text-[#161614] transition-colors"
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
          className="overflow-x-auto px-4 py-3 text-[#161614]"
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
