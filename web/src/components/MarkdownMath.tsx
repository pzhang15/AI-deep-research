"use client";

import React, { useMemo, useState } from "react";
import katex from "katex";
import { Check, Code2, Copy, Eye } from "lucide-react";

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

function renderKatexHtml(latex: string, displayMode: boolean): string {
  // Sanitize common arXiv-only macros that KaTeX ignores
  const cleaned = latex
    .replace(/\\vspace\{[^}]*\}/g, "")
    .replace(/\\hspace\{[^}]*\}/g, " ")
    .replace(/\\label\{[^}]*\}/g, "")
    .replace(/\\nonumber/g, "")
    .trim();
  try {
    return katex.renderToString(cleaned, {
      displayMode,
      throwOnError: false,
      strict: "ignore",
      trust: true,
      macros: { ...CUSTOM_MACROS },
    });
  } catch {
    return `<code class="text-xs text-rose-700">${cleaned}</code>`;
  }
}

export function DisplayEquationBlock({
  latex,
  label,
}: {
  latex: string;
  label?: string;
}) {
  const [showRaw, setShowRaw] = useState(false);
  const [copied, setCopied] = useState(false);

  const html = useMemo(() => renderKatexHtml(latex, true), [latex]);

  const handleCopy = () => {
    navigator.clipboard.writeText(latex);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="my-4 rounded-lg border border-stone-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
      <div className="flex items-center justify-between border-b border-stone-100 bg-stone-50/70 px-3 py-1.5 text-[11px] font-mono text-stone-500">
        <span>{label ? `LaTeX · ${label}` : "LaTeX Equation"}</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowRaw((v) => !v)}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-stone-200/70 hover:text-stone-900 transition-colors"
          >
            {showRaw ? <Eye className="h-3 w-3" /> : <Code2 className="h-3 w-3" />}
            {showRaw ? "渲染视图" : "原始源码"}
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-stone-200/70 hover:text-stone-900 transition-colors"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
            {copied ? "已复制" : "复制"}
          </button>
        </div>
      </div>
      {showRaw ? (
        <pre className="overflow-x-auto p-3.5 text-xs font-mono leading-relaxed text-stone-800 bg-stone-50">
          {latex}
        </pre>
      ) : (
        <div
          className="overflow-x-auto px-4 py-3 text-stone-900"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      )}
    </div>
  );
}

function renderInlineRichText(text: string): React.ReactNode[] {
  // Tokenize inline math ($...$), inline code (`...`), bold (**...**)
  const regex = /(\$[^$\n]+\$|`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
  const parts = text.split(regex);
  return parts.map((part, idx) => {
    if (part.startsWith("$") && part.endsWith("$") && part.length > 2) {
      const html = renderKatexHtml(part.slice(1, -1), false);
      return <span key={idx} dangerouslySetInnerHTML={{ __html: html }} />;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-stone-100 px-1.5 py-0.5 text-[0.84em] font-mono text-stone-800"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-stone-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

type Block =
  | { type: "code"; lang: string; content: string }
  | { type: "math"; content: string }
  | { type: "heading"; level: number; content: string }
  | { type: "quote"; content: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "paragraph"; content: string };

function parseMarkdownBlocks(md: string): Block[] {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim() || "text";
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        buf.push(lines[i]);
        i++;
      }
      i++;
      blocks.push({ type: "code", lang, content: buf.join("\n") });
      continue;
    }

    // Display math block $$ ... $$
    if (trimmed.startsWith("$$")) {
      if (trimmed.endsWith("$$") && trimmed.length > 4) {
        blocks.push({ type: "math", content: trimmed.slice(2, -2).trim() });
        i++;
        continue;
      }
      const buf: string[] = [];
      const firstRest = trimmed.slice(2).trim();
      if (firstRest) buf.push(firstRest);
      i++;
      while (i < lines.length && !lines[i].trim().endsWith("$$")) {
        buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) {
        const lastRest = lines[i].trim().slice(0, -2).trim();
        if (lastRest) buf.push(lastRest);
        i++;
      }
      blocks.push({ type: "math", content: buf.join("\n").trim() });
      continue;
    }

    // Headings
    const hMatch = trimmed.match(/^(#{1,3})\s+(.*)$/);
    if (hMatch) {
      blocks.push({ type: "heading", level: hMatch[1].length, content: hMatch[2] });
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const buf: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        buf.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({ type: "quote", content: buf.join(" ") });
      continue;
    }

    // Unordered or ordered list
    if (/^[-*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      const ordered = /^\d+\.\s+/.test(trimmed);
      const items: string[] = [];
      while (
        i < lines.length &&
        (ordered ? /^\d+\.\s+/.test(lines[i].trim()) : /^[-*]\s+/.test(lines[i].trim()))
      ) {
        items.push(lines[i].trim().replace(ordered ? /^\d+\.\s+/ : /^[-*]\s+/, ""));
        i++;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    // Paragraph
    const pBuf: string[] = [trimmed];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("#") &&
      !lines[i].trim().startsWith("```") &&
      !lines[i].trim().startsWith("$$") &&
      !lines[i].trim().startsWith(">") &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      pBuf.push(lines[i].trim());
      i++;
    }
    blocks.push({ type: "paragraph", content: pBuf.join(" ") });
  }

  return blocks;
}

export function MarkdownMath({ content }: { content: string }) {
  const blocks = useMemo(() => parseMarkdownBlocks(content || ""), [content]);

  return (
    <div className="academic-prose">
      {blocks.map((block, idx) => {
        if (block.type === "math") {
          return <DisplayEquationBlock key={idx} latex={block.content} />;
        }
        if (block.type === "code") {
          return (
            <div key={idx} className="my-4 overflow-hidden rounded-lg border border-stone-200 bg-stone-950">
              <div className="flex items-center justify-between border-b border-stone-800 px-3 py-1.5 text-[11px] font-mono text-stone-400">
                <span>{block.lang}</span>
              </div>
              <pre className="overflow-x-auto p-4 text-xs font-mono leading-relaxed text-stone-100">
                <code>{block.content}</code>
              </pre>
            </div>
          );
        }
        if (block.type === "heading") {
          if (block.level === 1) return <h1 key={idx}>{renderInlineRichText(block.content)}</h1>;
          if (block.level === 2) return <h2 key={idx}>{renderInlineRichText(block.content)}</h2>;
          return <h3 key={idx}>{renderInlineRichText(block.content)}</h3>;
        }
        if (block.type === "quote") {
          return <blockquote key={idx}>{renderInlineRichText(block.content)}</blockquote>;
        }
        if (block.type === "list") {
          const Tag = block.ordered ? "ol" : "ul";
          return (
            <Tag key={idx}>
              {block.items.map((it, j) => (
                <li key={j}>{renderInlineRichText(it)}</li>
              ))}
            </Tag>
          );
        }
        return <p key={idx}>{renderInlineRichText(block.content)}</p>;
      })}
    </div>
  );
}
