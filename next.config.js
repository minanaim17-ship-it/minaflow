/** @type {import('next').NextConfig} */
module.exports = {
  async headers() {
    return [
      {
        // Service worker must never be cached so Chrome re-registers the latest
        // version on every page load and the fetch handler stays current.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type",  value: "application/javascript; charset=utf-8" },
          // Allows the SW to control the entire origin scope
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        // Manifest must be served without caching so Chrome always reads the
        // latest icon paths / display mode and re-evaluates installability.
        source: "/manifest.json",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type",  value: "application/manifest+json; charset=utf-8" },
        ],
      },
      {
        // Icons are content-stable — allow moderate caching.
        source: "/:icon(icon-192\\.png|icon-512\\.png|icon\\.svg)",
        headers: [
          { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
        ],
      },
    ];
  },
};
