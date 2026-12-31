const CACHE_NAME = "english-learning-system-v75-balanced-distractors";
const BASE = self.location.pathname.replace(/\/sw\.js$/, "").replace(/\/$/, "") || "";
const STATIC_ASSETS = [`${BASE}/manifest.webmanifest`, `${BASE}/icon.svg`];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)))
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") {
    return;
  }

  const url = new URL(event.request.url);
  // Never intercept cross-origin API calls, Cloudflare Pages Functions (/api/), or audio files (avoids Android/OPPO Range 206 stalls)
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    url.pathname.endsWith(".mp3") ||
    url.pathname.endsWith(".wav")
  ) {
    return;
  }

  // Keep HTML shell network-first so new ?v= script versions always arrive promptly
  const isHtmlShell = url.pathname.endsWith(".html") || url.pathname.endsWith("/");
  if (isHtmlShell) {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(event.request, copy));
          }
          return res;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  // Stale-While-Revalidate for JS, CSS, fonts, _next/static chunks (incl. 11MB dictionary), and JSON data:
  // Instant return from local cache + silent background refresh!
  const isCacheableStatic =
    url.pathname.includes("/_next/static/") ||
    url.pathname.includes("/sail-articles/") ||
    (url.pathname.includes("/sail-listening/") && url.pathname.endsWith(".json")) ||
    url.pathname.endsWith(".js") ||
    url.pathname.endsWith(".css") ||
    url.pathname.endsWith(".woff2") ||
    url.pathname.endsWith(".json");

  if (isCacheableStatic) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(event.request).then((cached) => {
          const networkPromise = fetch(event.request)
            .then((res) => {
              if (res && res.ok) {
                cache.put(event.request, res.clone());
              }
              return res;
            })
            .catch(() => cached);
          return cached || networkPromise;
        })
      )
    );
    return;
  }

  event.respondWith(fetch(event.request).catch(() => caches.match(event.request)));
});
