#!/usr/bin/env node
/**
 * Builds the shared Next.js frontend (`../web`) in pure static export mode (`output: "export"`)
 * into `desktop/dist/` for Tauri v2, while preserving SSR-only routes (`api/`, `[...key]`)
 * so the parallel Web deployment (`npm --prefix web run build`) continues working untouched.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(desktopDir, "..");
const webDir = path.join(repoRoot, "web");
const stashDir = path.join(desktopDir, ".tmp-ssr-stash");
const distDir = path.join(desktopDir, "dist");

const ssrOnlyRelativePaths = [
  "src/app/api",
  "src/app/papers/[...key]",
  "src/app/artifact",
];

function stashSsrRoutes() {
  fs.rmSync(stashDir, { recursive: true, force: true });
  fs.mkdirSync(stashDir, { recursive: true });
  for (const rel of ssrOnlyRelativePaths) {
    const src = path.join(webDir, rel);
    if (fs.existsSync(src)) {
      const dst = path.join(stashDir, rel.replace(/\//g, "__"));
      fs.renameSync(src, dst);
    }
  }
}

function restoreSsrRoutes() {
  for (const rel of ssrOnlyRelativePaths) {
    const stashed = path.join(stashDir, rel.replace(/\//g, "__"));
    const target = path.join(webDir, rel);
    if (fs.existsSync(stashed) && !fs.existsSync(target)) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.renameSync(stashed, target);
    }
  }
  fs.rmSync(stashDir, { recursive: true, force: true });
}

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    restoreSsrRoutes();
    process.exit(1);
  });
}

console.log("==> [Principia Desktop] Exporting static UI bundle from ../web ...");
stashSsrRoutes();
try {
  // Clear cached .next types referencing stashed dynamic routes
  fs.rmSync(path.join(webDir, ".next"), { recursive: true, force: true });
  fs.rmSync(path.join(webDir, "out"), { recursive: true, force: true });

  execSync("npm run build", {
    cwd: webDir,
    stdio: "inherit",
    env: {
      ...process.env,
      NEXT_BUILD_TARGET: "desktop",
      NEXT_PUBLIC_DESKTOP_SHELL: "1",
    },
  });

  const outDir = path.join(webDir, "out");
  if (!fs.existsSync(outDir)) {
    throw new Error("Expected static export output at web/out was not created.");
  }

  fs.rmSync(distDir, { recursive: true, force: true });
  fs.cpSync(outDir, distDir, { recursive: true });
  fs.rmSync(outDir, { recursive: true, force: true });
  console.log(`==> [Principia Desktop] Static bundle ready at ${distDir}`);
} finally {
  restoreSsrRoutes();
}
