import "./globals.css";
import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { PairBrandProvider } from "@/components/PairBrand";
import {
  FocusMusicProvider,
  YouTubePlayerHost,
} from "@/components/FocusMusicProvider";
import AvatarEventOverlay from "@/components/AvatarEventOverlay";

export const metadata: Metadata = {
  title: "MinaFlow",
  description: "مهام، عادات، وبومودورو — Tasks, Habits & Pomodoro",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    apple: "/apple-touch-icon.png",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "MinaFlow",
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: "#0B0F19",
  width: "device-width",
  initialScale: 1,
  minimumScale: 1,
  maximumScale: 5,
  userScalable: true,
  viewportFit: "cover",
};

export default function Root({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="auto">
      <head>
        {/* Mobile web-app meta */}
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-touch-fullscreen" content="yes" />
        {/* Splash screen / status bar */}
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        {/* Prevent iOS tap callout / highlight */}
        <style>{`
          * { -webkit-tap-highlight-color: transparent; }
          html { -webkit-text-size-adjust: 100%; }
        `}</style>
      </head>
      <body>
        <PairBrandProvider>
          <YouTubePlayerHost />
          <FocusMusicProvider>{children}</FocusMusicProvider>
          <AvatarEventOverlay />
        </PairBrandProvider>
        <Script id="sw-reg" strategy="afterInteractive">{`
          if ('serviceWorker' in navigator) {
            var hadController = !!navigator.serviceWorker.controller;
            var reloaded = false;
            navigator.serviceWorker.addEventListener('controllerchange', function() {
              // Reload once when a newer SW takes over an already-controlled page,
              // so users do not stay on stale cached HTML/chunks.
              if (!hadController || reloaded) return;
              reloaded = true;
              window.location.reload();
            });
            window.addEventListener('load', function() {
              navigator.serviceWorker.register('/sw.js', {
                scope: '/',
                updateViaCache: 'none'
              }).then(function(reg) {
                // Check for updates every time the page loads
                reg.update().catch(function(){});
              }).catch(function(){});
            });
          }
        `}</Script>
      </body>
    </html>
  );
}
