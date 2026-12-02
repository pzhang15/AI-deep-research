import path from "node:path";
import type { NextConfig } from "next";

const isDesktopExport = process.env.NEXT_BUILD_TARGET === "desktop";
const backendUrl = process.env.BACKEND_URL || "http://127.0.0.1:8000";

const nextConfig: NextConfig = isDesktopExport
  ? {
      output: "export",
      images: { unoptimized: true },
      trailingSlash: true,
    }
  : {
      output: "standalone",
      outputFileTracingRoot: path.resolve(__dirname),
      async rewrites() {
        return [
          {
            source: "/healthz",
            destination: `${backendUrl}/healthz`,
          },
        ];
      },
    };

export default nextConfig;
