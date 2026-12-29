// Copies the website files into desktop/dist so the Tauri app shows the same interface.
import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dist = join(root, "desktop", "dist");
// sw.js is only for the website. offline.js is there because index.html loads it; it does nothing in the app.
const files = [
  "index.html", "style.css", "quran.css", "khatma.css",
  "app.js", "sync.js", "quran-store.js", "quran.js", "khatma.js", "offline.js", "config.js",
  "manifest.json", "data", "fonts", "icons", "vendor",
];

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
for (const f of files) cpSync(join(root, f), join(dist, f), { recursive: true });
// The app has no internet fallback for the mushaf: stop the build if a page font is missing.
const pageFonts = readdirSync(join(dist, "fonts", "quran")).filter((f) => /^p\d+\.woff2$/.test(f)).length;
if (pageFonts !== 604) throw new Error(`Expected 604 mushaf page fonts, found ${pageFonts}`);
console.log("Web files copied to desktop/dist");
