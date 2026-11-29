import type { Metadata } from "next";
import { Navbar } from "@/components/Navbar";
import "./globals.css";

export const metadata: Metadata = {
  title: "AI Deep Research · ASI Research Triage",
  description:
    "High signal-to-noise ASI fundamental research observatory: LaTeX source deconstruction, lineage graph, and falsifiable hypotheses.",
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
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&family=Noto+Sans+SC:wght@400;500;600&family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,500;0,8..60,600;1,8..60,400&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-[#FAF9F5] text-[#141413] antialiased selection:bg-[#F3DFD7] selection:text-[#141413]">
        <Navbar />
        <main className="mx-auto max-w-5xl px-5 py-8 sm:px-8">{children}</main>
      </body>
    </html>
  );
}
