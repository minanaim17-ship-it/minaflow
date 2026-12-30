import type { Metadata } from "next";

export const metadata: Metadata = {
  manifest: "/manifest-pair.json",
  icons: {
    icon: "/assets/pair-custom-icon.png",
    apple: "/assets/pair-custom-icon.png",
  },
  robots: {
    index: false,
    follow: false,
  },
};

export default function PairLayout({ children }: { children: React.ReactNode }) {
  return children;
}
