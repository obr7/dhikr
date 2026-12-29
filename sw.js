// Service worker: caches the app so it opens and counts without internet.
// Change VERSION whenever a file changes, so phones download the new copy.
const VERSION = "dhikr-v10";
// The 604 mushaf page fonts (47 MB) never change, so they have their own cache that
// survives new versions. offline.js fills it; its name is written there too.
const FONT_CACHE = "dhikr-quran-fonts-v1";
const FILES = [
  "./", "index.html", "style.css", "quran.css", "khatma.css",
  "app.js", "sync.js", "quran-store.js", "quran.js", "khatma.js", "offline.js", "config.js", "vendor/supabase.js",
  "manifest.json", "data/adhkar.json", "data/quran.json",
  "fonts/Amiri-Regular.woff2", "fonts/Tajawal-Regular.woff2", "fonts/Tajawal-Bold.woff2",
  "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png"
];

self.addEventListener("install", (e) => {
  // cache: "reload" skips the browser's HTTP cache, so a new version never stores old files.
  e.waitUntil(
    caches.open(VERSION)
      .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== FONT_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Cache first, then network. Only a complete good answer (200) is kept, never an error page.
async function answer(e, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(e.request);
  if (hit) return hit;
  const res = await fetch(e.request);
  if (res.status === 200) e.waitUntil(cache.put(e.request, res.clone()).catch(() => {})); // storage full: ignore
  return res;
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // Only cache this site's own files; Supabase requests always go to the network.
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  // offline.js downloads fonts with "no-store" and saves them itself.
  if (e.request.cache === "no-store") return;
  const isPageFont = /\/fonts\/quran\/p\d+\.woff2$/.test(url.pathname);
  e.respondWith(answer(e, isPageFont ? FONT_CACHE : VERSION));
});
