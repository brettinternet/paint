import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { defineConfig, type Plugin } from "vite";

/** Files the service worker leaves to the network: preview cards and agent docs aren't needed offline. */
const SKIP_PRECACHE = new Set(["sw.js", "og.png", "llms.txt"]);
/**
 * The lazy emoji table: a board without emoji never fetches it, so neither does install. The
 * worker's hashed-asset handler caches it on first use.
 */
const LAZY = /^assets\/table-[^/]+\.js$/;

/** Writes dist/sw.js from src/sw.js with this build's version and shell file list. */
function serviceWorker(): Plugin {
  let base = "/";
  let outDir = "dist";
  return {
    name: "paint:service-worker",
    apply: "build",
    configResolved(config) {
      base = config.base;
      outDir = config.build.outDir;
    },
    closeBundle() {
      const files = readdirSync(outDir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => relative(outDir, join(entry.parentPath, entry.name)).split(sep).join("/"))
        .filter((file) => !SKIP_PRECACHE.has(file) && !LAZY.test(file))
        .sort();
      const worker = readFileSync("src/sw.js", "utf8");
      const hash = createHash("sha256").update(worker);
      for (const file of files) hash.update(file).update(readFileSync(join(outDir, file)));
      const precache = files.map((file) => base + (file === "index.html" ? "" : file));
      const header =
        `const VERSION = ${JSON.stringify(hash.digest("hex").slice(0, 16))};\n` +
        `const PRECACHE = ${JSON.stringify(precache)};\n`;
      writeFileSync(join(outDir, "sw.js"), header + worker);
    },
  };
}

function gitShortSha(): string {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return process.env.GITHUB_SHA?.slice(0, 7) ?? "dev";
  }
}

export default defineConfig({
  base: "/paint/",
  define: {
    "import.meta.env.VITE_APP_VERSION": JSON.stringify(gitShortSha()),
  },
  plugins: [serviceWorker()],
  // Module workers, so the fill worker loads the emoji table as a lazy chunk too.
  worker: { format: "es" },
});
