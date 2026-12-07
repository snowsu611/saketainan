const CACHE_VERSION = "saketainan-pwa-v4";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./verify.html",
  "./styles.css?v=4",
  "./config.js?v=4",
  "./app.js?v=4",
  "./manifest.webmanifest",
  "./lib/qrcode.min.js",
  "./assets/card-bg.webp",
  "./assets/card-bg-clean.webp",
  "./assets/logo.png",
  "./assets/sake-sample.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./data/fallback.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Static images, icons, lib & manifest: cache-first with background refresh
  if (
    url.pathname.includes("/icons/") ||
    url.pathname.includes("/assets/") ||
    url.pathname.includes("/lib/") ||
    url.pathname.endsWith("/manifest.webmanifest")
  ) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const net = fetch(req)
          .then((res) => {
            if (res && res.ok && res.type === "basic") {
              const copy = res.clone();
              caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
            }
            return res;
          })
          .catch(() => cached);
        return cached || net;
      })
    );
    return;
  }

  // HTML, CSS, JS, fallback data: network-first, fallback to cache offline
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then(
          (cached) => cached || (req.mode === "navigate" ? caches.match("./index.html") : undefined)
        )
      )
  );
});
