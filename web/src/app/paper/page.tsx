"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { DeepReadingStudio } from "@/components/DeepReadingStudio";

function PaperQueryReader() {
  const searchParams = useSearchParams();
  const key = searchParams.get("key") || "";
  return <DeepReadingStudio canonicalKey={key} />;
}

export default function StaticPaperDeepReadPage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-[var(--ink-muted)]">Loading Deep Read...</div>}>
      <PaperQueryReader />
    </Suspense>
  );
}
