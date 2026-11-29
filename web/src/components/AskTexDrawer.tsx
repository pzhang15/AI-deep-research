"use client";

import { useState } from "react";
import { Cpu, FileCode2, Loader2, Send, Sparkles } from "lucide-react";
import { consumeSSE } from "@/lib/api";
import { MarkdownMath } from "./MarkdownMath";

interface Message {
  role: "user" | "assistant";
  content: string;
}

const SUGGESTED_PROMPTS = [
  "推导核心更新公式中的每一项符号含义与梯度流向",
  "论文的消融实验在哪些超参或 Scale 上存在盲区？",
  "训练代码实现与论文公式之间是否有工程近似差异？",
];

export function AskTexDrawer({
  canonicalKey,
  hasEprintCache,
  vertexReady,
}: {
  canonicalKey: string;
  hasEprintCache: boolean;
  vertexReady: boolean;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);

  const sendQuestion = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || loading) return;
    setInput("");
    setLoading(true);
    setMessages((prev) => [...prev, { role: "user", content: trimmed }, { role: "assistant", content: "" }]);

    try {
      await consumeSSE(
        `/api/artifacts/${encodeURIComponent(canonicalKey)}/ask`,
        { question: trimmed },
        (evt) => {
          if (typeof evt.delta === "string") {
            setMessages((prev) => {
              const next = [...prev];
              const last = next[next.length - 1];
              if (last && last.role === "assistant") {
                next[next.length - 1] = { ...last, content: last.content + evt.delta };
              }
              return next;
            });
          }
        }
      );
    } catch (err) {
      setMessages((prev) => {
        const next = [...prev];
        next[next.length - 1] = {
          role: "assistant",
          content: `请求失败：${err instanceof Error ? err.message : String(err)}`,
        };
        return next;
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <aside className="flex h-[calc(100vh-5.5rem)] sticky top-20 flex-col rounded-xl border border-stone-200 bg-white shadow-xs">
      <div className="border-b border-stone-200 px-4 py-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileCode2 className="h-4 w-4 text-indigo-600" />
            <h2 className="text-sm font-semibold text-stone-900">Ask the .tex &amp; Code</h2>
          </div>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-mono ${
              vertexReady
                ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                : "bg-stone-100 text-stone-600 border border-stone-200"
            }`}
          >
            <Cpu className="h-3 w-3" />
            {vertexReady ? "Vertex AI ADC" : "Local .tex QA"}
          </span>
        </div>
        <p className="mt-1 text-[11px] text-stone-500">
          {hasEprintCache
            ? "已挂载本地解压的 arXiv .tex 原文与训练源码，支持公式级 SSE 流式追问。"
            : "当前基于摘要与审阅上下文回答；点击上方触发深潜可挂载完整 .tex 源码。"}
        </p>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
        {messages.length === 0 ? (
          <div className="space-y-2.5 pt-2">
            <p className="text-xs font-medium text-stone-500 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-amber-500" />
              快捷追问（直接针对公式与源码）：
            </p>
            {SUGGESTED_PROMPTS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => sendQuestion(p)}
                className="w-full rounded-lg border border-stone-200 bg-stone-50/70 px-3 py-2 text-left text-xs text-stone-700 hover:border-indigo-300 hover:bg-indigo-50/40 transition-colors"
              >
                {p}
              </button>
            ))}
          </div>
        ) : (
          messages.map((m, idx) => (
            <div
              key={idx}
              className={`rounded-lg px-3.5 py-2.5 text-xs ${
                m.role === "user"
                  ? "bg-stone-900 text-white ml-6"
                  : "bg-stone-50 border border-stone-200 text-stone-800"
              }`}
            >
              {m.role === "user" ? (
                <p className="leading-relaxed">{m.content}</p>
              ) : m.content ? (
                <div className="text-[12.5px]">
                  <MarkdownMath content={m.content} />
                </div>
              ) : (
                <div className="flex items-center gap-2 text-stone-500">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  正在检索 .tex 源码并推导...
                </div>
              )}
            </div>
          ))
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendQuestion(input);
        }}
        className="border-t border-stone-200 p-3 flex items-center gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="追问任意公式、符号或附录超参..."
          className="flex-1 rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 text-xs text-stone-900 placeholder:text-stone-400 focus:border-indigo-500 focus:bg-white focus:outline-none"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-stone-900 text-white hover:bg-indigo-600 disabled:opacity-40 transition-colors"
          aria-label="Send question"
        >
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
        </button>
      </form>
    </aside>
  );
}
