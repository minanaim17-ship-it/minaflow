// MinaFlow Service Worker — v12
//
// Caching strategy:
//   _next/static/*        → cache-first (content-hashed, immutable)
//   Images / fonts        → stale-while-revalidate
//   HTML navigation       → network-first, 8 s timeout, fallback to cached shell
//   Everything else       → network-only  (Supabase API, auth, etc.)
//
// Chrome's PWA installability checker requires ALL of:
//   1. A registered service worker with a fetch event handler
//   2. The fetch handler calls event.respondWith() for navigation requests
//      (not just returning without responding)
//   3. The manifest, start_url, and icons are reachable without auth redirect

const SHELL_CACHE  = "mf-shell-v12";
const STATIC_CACHE = "mf-static-v12";
const IMAGE_CACHE  = "mf-images-v12";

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
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        // addAll fails silently per-entry if a request errors — use individual
        // adds so one missing asset never blocks the whole install
        Promise.allSettled(SHELL_URLS.map((url) => cache.add(url)))
      )
      .then(() => self.skipWaiting())
  );
});

// ─── Activate ─────────────────────────────────────────────────────────────────
self.addEventListener("activate", (event) => {
  const current = new Set([SHELL_CACHE, STATIC_CACHE, IMAGE_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => !current.has(k)).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

// ─── Fetch ────────────────────────────────────────────────────────────────────
self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Only handle GET — let POST/PUT/DELETE pass through untouched
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Never cache cross-origin requests (Supabase, CDNs, auth endpoints)
  if (url.origin !== self.location.origin) return;

  // ── _next/static: content-hashed assets — cache-first forever ─────────────
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }

  // ── Static assets (icons, fonts, images) — stale-while-revalidate ─────────
  if (/\.(?:png|svg|ico|woff2|webp|jpg|jpeg|gif)$/.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(request, IMAGE_CACHE));
    return;
  }

  // ── HTML navigation — network-first, offline fallback ─────────────────────
  // This branch MUST call event.respondWith() — Chrome's installability checker
  // verifies that navigation requests receive a response from the SW.
  if (request.mode === "navigate") {
    event.respondWith(networkFirstNav(request));
    return;
  }

  // All other same-origin GETs (API routes, _next/data, etc.) — network-only.
  // We intentionally do NOT call event.respondWith() here so the browser
  // handles them normally.
});

// ─── Web Push ─────────────────────────────────────────────────────────────────
self.addEventListener("push", (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      payload = { body: event.data.text() };
    }
  }

  const title =
    typeof payload.title === "string" && payload.title.trim()
      ? payload.title
      : "MinaFlow";
  const body =
    typeof payload.body === "string" && payload.body.trim()
      ? payload.body
      : "You have a new study nudge.";
  const url =
    typeof payload.url === "string" && payload.url.trim()
      ? payload.url
      : "/pomodoro";
  const tag =
    typeof payload.tag === "string" && payload.tag.trim()
      ? payload.tag
      : "minaflow-nudge";

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      vibrate: [200, 100, 200],
      requireInteraction: false,
      tag,
      data: { url: url || "/pomodoro" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const path =
    typeof data.url === "string" && data.url.startsWith("/")
      ? data.url
      : "/pomodoro";
  const targetUrl = new URL(path, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        const sameOriginClients = clientList.filter((client) => {
          try {
            return new URL(client.url).origin === self.location.origin;
          } catch {
            return false;
          }
        });

        const exactMatch = sameOriginClients.find(
          (client) => client.url === targetUrl && "focus" in client
        );
        if (exactMatch) return exactMatch.focus();

        const existingClient = sameOriginClients.find((client) => "focus" in client);
        if (existingClient) {
          if ("navigate" in existingClient) {
            return existingClient
              .navigate(targetUrl)
              .then((navigated) => (navigated || existingClient).focus())
              .catch(() => existingClient.focus());
          }
          return existingClient.focus();
        }

        if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
        return undefined;
      })
  );
});

// ─── Strategy helpers ─────────────────────────────────────────────────────────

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
  // Kick off a background refresh regardless
  const networkPromise = fetch(request)
    .then((res) => {
      if (res.ok) cache.put(request, res.clone());
      return res;
    })
    .catch(() => null);
  // Return cached immediately if available, otherwise await network
  return cached ?? (await networkPromise);
}

async function networkFirstNav(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    // 8-second timeout — avoids hanging on slow connections
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const response = await fetch(request, { signal: controller.signal });
    clearTimeout(timer);
    if (response.ok) {
      // Cache the fresh shell for offline use
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    // Network failed or timed out — serve the cached shell
    const cached = await cache.match(request);
    if (cached) return cached;

    // Fall back to the root shell for any navigation URL we don't have cached
    const root = await cache.match("/");
    if (root) return root;

    // Absolute last resort — a minimal offline page
    return new Response(
      `<!doctype html><html><head><meta charset="utf-8">
       <meta name="viewport" content="width=device-width,initial-scale=1">
       <title>MinaFlow — Offline</title>
       <style>body{background:#0B0F19;color:#F1F5F9;font-family:system-ui,sans-serif;
       display:grid;place-items:center;min-height:100vh;margin:0;text-align:center}
       h1{font-size:1.5rem;margin-bottom:.5rem}p{color:#94A3B8;font-size:.875rem}</style>
       </head><body><h1>MinaFlow</h1><p>You're offline. Open the app when connected.</p>
       </body></html>`,
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }
}
