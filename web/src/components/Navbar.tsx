"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, FlaskConical, GitFork, Radar, Terminal } from "lucide-react";

const NAV_ITEMS = [
  { href: "/", label: "ASI Radar", zh: "双语雷达", icon: Radar },
  { href: "/lineage", label: "Lineage", zh: "演进谱系", icon: GitFork },
  { href: "/hypotheses", label: "Hypotheses", zh: "假说实验室", icon: FlaskConical },
  { href: "/ops", label: "Ops", zh: "流水线控制台", icon: Terminal },
];

export function Navbar() {
  const pathname = usePathname();

  return (
    <header className="sticky top-0 z-40 border-b border-stone-200 bg-white/92 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2.5 group">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-stone-900 text-white text-xs font-mono font-semibold tracking-tight group-hover:bg-indigo-600 transition-colors">
              AI
            </div>
            <div className="flex flex-col leading-none">
              <span className="text-sm font-semibold tracking-tight text-stone-900">
                AI-Deep-Research
              </span>
              <span className="text-[10px] font-mono uppercase tracking-wider text-stone-500">
                ASI Observatory · GCP Native
              </span>
            </div>
          </Link>

          <nav className="hidden md:flex items-center gap-1">
            {NAV_ITEMS.map((item) => {
              const active =
                item.href === "/"
                  ? pathname === "/" || pathname.startsWith("/artifact")
                  : pathname.startsWith(item.href);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? "bg-stone-900 text-white"
                      : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.zh}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2 text-[11px] font-mono text-stone-500">
          <Activity className="h-3.5 w-3.5 text-emerald-600" />
          <span className="hidden sm:inline">5-Pillar · Vertex AI / SQLite</span>
        </div>
      </div>
    </header>
  );
}
