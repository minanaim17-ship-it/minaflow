// MinaFlow Service Worker — v3
// Strategy:
//   • Shell / navigation:  network-first, 10s timeout, fallback to cache
//   • _next/static assets: cache-first (they are content-hashed, never change)
//   • Images / fonts:      stale-while-revalidate
//   • API / supabase:      network-only (never cache)

const SHELL_CACHE  = "mf-shell-v3";
const STATIC_CACHE = "mf-static-v3";
const IMAGE_CACHE  = "mf-images-v3";

const SHELL_URLS = [
  "/",
  "/tasks",
  "/habits",
  "/study",
  "/manifest.json",
  "/icon-192.png",
  "/icon-512.png",
  "/icon.svg",
];

// ─── Install ──────────────────────────────────────────────────────────────────
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_URLS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

// ─── Activate ─────────────────────────────────────────────────────────────────
self.addEventListener("activate", (event) => {
  const current = new Set([SHELL_CACHE, STATIC_CACHE, IMAGE_CACHE]);
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !current.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// ─── Fetch ────────────────────────────────────────────────────────────────────
self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Never intercept supabase or external API calls
  if (url.origin !== self.location.origin) return;

  // _next/static — content-hashed, cache-first forever
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }

  // Static assets — stale-while-revalidate
  if (/\.(?:png|svg|ico|woff2|webp|jpg|jpeg)$/.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(request, IMAGE_CACHE));
    return;
  }

  // HTML navigation — network-first, 8s timeout, fallback to cached shell
  if (request.mode === "navigate" || request.headers.get("accept")?.includes("text/html")) {
    event.respondWith(networkFirstWithFallback(request));
    return;
  }
});

// ─── Strategies ───────────────────────────────────────────────────────────────

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const networkPromise = fetch(request).then((res) => {
    if (res.ok) cache.put(request, res.clone());
    return res;
  }).catch(() => null);
  return cached ?? (await networkPromise);
}

async function networkFirstWithFallback(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const response = await fetch(request, { signal: controller.signal });
    clearTimeout(timer);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    // Last resort: serve root shell
    const root = await cache.match("/");
    return root ?? new Response("MinaFlow — offline", {
      status: 503,
      headers: { "Content-Type": "text/plain" },
    });
  }
}
