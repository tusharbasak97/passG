import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const distDir = path.join(process.cwd(), "dist");
const swPath = path.join(distDir, "sw.js");

if (!fs.existsSync(swPath)) {
  console.warn("[sync-sw] dist/sw.js not found, skipping precache injection.");
  process.exit(0);
}

const precacheSet = new Set([
  "/",
  "/index.html",
  "/site.webmanifest",
  "/favicon.ico",
]);

function walk(dir, prefix = "") {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      walk(full, rel);
    } else if (
      rel.startsWith("/assets/") &&
      !rel.includes("screenshot-") &&
      !rel.includes("og-image")
    ) {
      precacheSet.add(rel);
    }
  }
}

walk(distDir);
const urls = Array.from(precacheSet).sort();
const hash = crypto
  .createHash("sha256")
  .update(urls.join("|") + fs.readFileSync(path.join(distDir, "index.html"), "utf8"))
  .digest("hex")
  .slice(0, 10);

let swSource = fs.readFileSync(swPath, "utf8");
swSource = swSource.replace(
  /const CACHE_VERSION = "[^"]+";/,
  `const CACHE_VERSION = "passg-v2-${hash}";`
);
swSource = swSource.replace(
  /const PRECACHE_URLS = \[[\s\S]*?\];/,
  `const PRECACHE_URLS = ${JSON.stringify(urls, null, 2)};`
);

fs.writeFileSync(swPath, swSource, "utf8");
console.log(`[sync-sw] Injected ${urls.length} precache URLs into dist/sw.js (version=passg-v2-${hash})`);
