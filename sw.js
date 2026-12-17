// Service worker: caches the app so it opens and counts without internet.
// Change VERSION whenever a file changes, so phones download the new copy.
const VERSION = "dhikr-v9";
const FILES = [
  "./", "index.html", "style.css", "app.js", "sync.js", "config.js", "vendor/supabase.js", "manifest.json", "data/adhkar.json",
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
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Cache first, then network (and keep a copy of anything new).
self.addEventListener("fetch", (e) => {
  // Only cache this site's own files; Supabase requests always go to the network.
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    caches.match(e.request).then((hit) =>
      hit || fetch(e.request).then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(e.request, copy));
        return res;
      })
    )
  );
});
