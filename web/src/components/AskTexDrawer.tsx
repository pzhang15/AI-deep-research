"use client";

import { useState } from "react";
import { ArrowUp, Loader2 } from "lucide-react";
import { consumeSSE } from "@/lib/api";
import { MarkdownMath } from "./MarkdownMath";

interface Message {
  role: "user" | "assistant";
  content: string;
}

const SUGGESTED_PROMPTS = [
  "推导核心更新方程中的符号含义与梯度流向",
  "消融实验在哪些超参或规模边界上存在盲区？",
  "开源代码与论文公式之间是否有工程近似？",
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
    setMessages((prev) => [
      ...prev,
      { role: "user", content: trimmed },
      { role: "assistant", content: "" },
    ]);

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
    <aside className="flex h-[calc(100vh-6rem)] sticky top-20 flex-col rounded-xl border border-[#E5E2D9] bg-[#F3F1EA]/70">
      <div className="border-b border-[#E5E2D9] px-4 py-3.5">
        <div className="flex items-center justify-between">
          <h2 className="font-serif-editorial text-[15px] font-semibold text-[#141413]">
            追问 .tex 源码
          </h2>
          <span className="font-mono text-[10px] text-[#7A7870]">
            {vertexReady ? "● Gemini Live" : "○ Local Index"}
          </span>
        </div>
        <p className="mt-1 text-[11.5px] leading-relaxed text-[#6E6C66]">
          {hasEprintCache
            ? "已挂载原始 LaTeX 源码与训练代码"
            : "基于摘要上下文（拆解后挂载完整 .tex）"}
        </p>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
        {messages.length === 0 ? (
          <div className="space-y-2">
            {SUGGESTED_PROMPTS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => sendQuestion(p)}
                className="w-full rounded-lg border border-[#E2DFD5] bg-white px-3 py-2.5 text-left text-xs leading-relaxed text-[#3D3C38] hover:border-[#C96442] transition-colors"
              >
                {p}
              </button>
            ))}
          </div>
        ) : (
          messages.map((m, idx) => (
            <div
              key={idx}
              className={
                m.role === "user"
                  ? "ml-6 rounded-xl bg-[#141413] px-3.5 py-2.5 text-xs leading-relaxed text-[#FAF9F5]"
                  : "rounded-xl border border-[#E5E2D9] bg-white px-3.5 py-3 text-xs text-[#141413]"
              }
            >
              {m.role === "user" ? (
                <p>{m.content}</p>
              ) : m.content ? (
                <MarkdownMath content={m.content} />
              ) : (
                <div className="flex items-center gap-2 text-[#7A7870]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  正在研读 .tex 原文...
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
        className="p-3"
      >
        <div className="flex items-center gap-2 rounded-xl border border-[#DCD8CC] bg-white px-3 py-1.5 focus-within:border-[#C96442]">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="提问公式细节、符号或消融超参..."
            className="flex-1 bg-transparent py-1 text-xs text-[#141413] placeholder:text-[#9C9A92] focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[#C96442] text-white disabled:opacity-30 transition-opacity"
            aria-label="Send"
          >
            {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <ArrowUp className="h-3.5 w-3.5" />}
          </button>
        </div>
      </form>
    </aside>
  );
}
