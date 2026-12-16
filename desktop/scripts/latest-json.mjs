// Writes latest.json for the in-app updater: the version, the signed installer's
// URL on the GitHub Release, and its signature (made by `tauri build`).
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const conf = JSON.parse(readFileSync(join(here, "..", "src-tauri", "tauri.conf.json"), "utf8"));
const dir = join(here, "..", "src-tauri", "target", "release", "bundle", "nsis");
const exe = readdirSync(dir).find((f) => f.endsWith("-setup.exe"));
if (!exe) throw new Error("No installer found in " + dir);
const signature = readFileSync(join(dir, exe + ".sig"), "utf8").trim();

const manifest = {
  version: conf.version,
  notes: "",
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64": {
      signature,
      url: `https://github.com/obr7/dhikr/releases/download/desktop-v${conf.version}/${encodeURIComponent(exe)}`,
    },
  },
};
writeFileSync(join(dir, "latest.json"), JSON.stringify(manifest, null, 2));
console.log("latest.json written for", exe);
