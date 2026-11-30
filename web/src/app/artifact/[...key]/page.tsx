"use client";

import { useParams } from "next/navigation";
import { DeepReadingStudio } from "@/components/DeepReadingStudio";

export default function LegacyArtifactReaderRoute() {
  const params = useParams<{ key: string[] }>();
  const rawSegments = Array.isArray(params.key) ? params.key : [params.key || ""];
  const canonicalKey = decodeURIComponent(rawSegments.join("/"));
  return <DeepReadingStudio canonicalKey={canonicalKey} />;
}
