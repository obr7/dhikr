// Copies the website files into desktop/dist so the Tauri app shows the same interface.
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dist = join(root, "desktop", "dist");
const files = ["index.html", "style.css", "app.js", "sync.js", "config.js", "manifest.json", "data", "fonts", "icons", "vendor"];

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
for (const f of files) cpSync(join(root, f), join(dist, f), { recursive: true });
console.log("Web files copied to desktop/dist");
