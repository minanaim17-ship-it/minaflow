import "./globals.css";
import type { Metadata, Viewport } from "next";
import Script from "next/script";
export const metadata: Metadata = {
  title: "MinaFlow",
  manifest: "/manifest.json",
  icons: { icon: "/icon.svg", apple: "/icon.svg" },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "MinaFlow",
  },
};
export const viewport: Viewport = { themeColor: "#0B0F19", width: "device-width", initialScale: 1 };
export default function Root({ children }: { children: React.ReactNode }) {
  return (<html lang="en"><body>{children}
    <Script id="sw" strategy="afterInteractive">{`if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js')`}</Script>
  </body></html>);
}
