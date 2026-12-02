import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  // ── Identity ────────────────────────────────────────────────────────────────
  appId: "com.mina.minaflow",
  appName: "MinaFlow",

  // ── Live-URL mode ───────────────────────────────────────────────────────────
  // The Android WebView loads the production Vercel deployment directly.
  // This keeps all Next.js server routes, Supabase SSR middleware, auth cookies,
  // and live deploys working seamlessly — no static export required.
  server: {
    url: "https://minaflow1.vercel.app",
    cleartext: false, // HTTPS only — never allow cleartext HTTP
  },

  // ── WebView ─────────────────────────────────────────────────────────────────
  android: {
    // Makes the WebView's status bar area transparent so the app fills the
    // full screen edge-to-edge, matching the dark-theme viewport-fit:cover CSS.
    backgroundColor: "#0B0F19",
  },

  // ── Plugins ─────────────────────────────────────────────────────────────────
  plugins: {
    SplashScreen: {
      launchShowDuration: 1200,
      launchAutoHide: true,
      backgroundColor: "#0B0F19",
      androidScaleType: "CENTER_CROP",
      showSpinner: false,
    },
    StatusBar: {
      style: "Dark",          // white icons on dark background
      backgroundColor: "#0B0F19",
      overlaysWebView: false, // WebView lays out below the status bar — no overlap
    },
  },
};

export default config;
