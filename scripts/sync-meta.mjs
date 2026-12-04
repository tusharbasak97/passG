import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const now = new Date();
const isoDate = now.toISOString().slice(0, 10);

// Ensure security.txt Expires stays >= 2027 and always at least 1 year ahead of build time
const expiresDate = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
if (expiresDate.getUTCFullYear() < 2027) {
  expiresDate.setUTCFullYear(2027);
}
const expiresIso = expiresDate.toISOString().replace(/\.\d{3}Z$/, "Z");

function replaceLine(filePath, pattern, replacement) {
  const fullPath = path.join(root, filePath);
  if (!fs.existsSync(fullPath)) return;
  const original = fs.readFileSync(fullPath, "utf8");
  const updated = original.replace(pattern, replacement);
  if (updated !== original) {
    fs.writeFileSync(fullPath, updated, "utf8");
  }
}

replaceLine(
  "public/sitemap.xml",
  /<lastmod>[^<]+<\/lastmod>/,
  `<lastmod>${isoDate}</lastmod>`
);
replaceLine(
  "public/humans.txt",
  /^Last update:\s*.+$/m,
  `Last update: ${isoDate}`
);
replaceLine(
  "public/.well-known/security.txt",
  /^Expires:\s*.+$/m,
  `Expires: ${expiresIso}`
);

console.log(`[sync-meta] Synced discovery metadata dates (date=${isoDate}, expires=${expiresIso})`);
