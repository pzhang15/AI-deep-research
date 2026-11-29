"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV_ITEMS = [
  { href: "/", label: "信号流 Triage" },
  { href: "/lineage", label: "演进谱系" },
  { href: "/hypotheses", label: "假说验证" },
  { href: "/ops", label: "管线状态" },
];

export function Navbar() {
  const pathname = usePathname();

  return (
    <header className="sticky top-0 z-40 border-b border-[#E8E5DC] bg-[#FAF9F5]/90 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-5 sm:px-8">
        <Link href="/" className="flex items-baseline gap-2.5">
          <span className="font-serif-editorial text-[17px] font-semibold tracking-tight text-[#141413]">
            AI Deep Research
          </span>
          <span className="hidden sm:inline text-[11px] font-mono text-[#8A8880]">
            ASI Signal Observatory
          </span>
        </Link>

        <nav className="flex items-center gap-1">
          {NAV_ITEMS.map((item) => {
            const active =
              item.href === "/"
                ? pathname === "/" || pathname.startsWith("/artifact")
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`rounded-md px-3 py-1.5 text-[13px] transition-colors ${
                  active
                    ? "bg-[#EFECE4] font-medium text-[#141413]"
                    : "text-[#6E6C66] hover:text-[#141413]"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
