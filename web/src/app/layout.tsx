import type { Metadata } from "next";
import { WorkbenchProvider } from "@/lib/i18n";
import { AppShell } from "@/components/AppShell";
import { AgentQABridge } from "@/components/AgentQABridge";
import "./globals.css";

export const metadata: Metadata = {
  title: "Principia · AI Research Workbench",
  description:
    "AI research workbench featuring weekly direction streamgraphs, interactive lineage canvas, multi-source intelligence, and source-grounded deep reading.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&family=Noto+Sans+SC:wght@400;500;600&family=Noto+Serif+SC:wght@500;600;700&family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,500;0,8..60,600;1,8..60,400&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="bg-[var(--bg-canvas)] text-[var(--ink-primary)] antialiased selection:bg-[var(--accent-terracotta-soft)] selection:text-[var(--ink-primary)]">
        <WorkbenchProvider>
          <AgentQABridge />
          <AppShell>{children}</AppShell>
        </WorkbenchProvider>
      </body>
    </html>
  );
}
