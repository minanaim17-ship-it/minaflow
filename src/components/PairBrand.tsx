"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import { SparklesIcon } from "@/components/Icons";
import { isPrivatePairEmail } from "@/lib/privatePairConfig";
import { useAuthUser } from "@/lib/useAuthUser";

export const PAIR_CUSTOM_ICON_URL = "/assets/pair-custom-icon.png";

const PairBrandContext = createContext(false);

export function usePairBrand(): boolean {
  return useContext(PairBrandContext);
}

type IconAttrs = {
  href: string | null;
  type: string | null;
  sizes: string | null;
};

const originalIconAttrs = new Map<HTMLLinkElement, IconAttrs>();
let createdIconLinks: HTMLLinkElement[] = [];
let pairFaviconActive = false;

function findIconLinks(): HTMLLinkElement[] {
  return Array.from(
    document.head.querySelectorAll<HTMLLinkElement>(
      'link[rel~="icon"], link[rel="apple-touch-icon"]'
    )
  );
}

function ensureLink(rel: string): HTMLLinkElement {
  const link = document.createElement("link");
  link.setAttribute("rel", rel);
  document.head.appendChild(link);
  createdIconLinks.push(link);
  return link;
}

function applyPairFavicon() {
  if (pairFaviconActive || typeof document === "undefined") return;
  const links = findIconLinks();
  let hasIcon = false;
  let hasApple = false;

  for (const link of links) {
    const rel = link.getAttribute("rel") ?? "";
    if (!originalIconAttrs.has(link)) {
      originalIconAttrs.set(link, {
        href: link.getAttribute("href"),
        type: link.getAttribute("type"),
        sizes: link.getAttribute("sizes"),
      });
    }
    const isApple = rel.includes("apple-touch-icon");
    if (isApple) hasApple = true;
    else hasIcon = true;
    link.setAttribute("href", PAIR_CUSTOM_ICON_URL);
    link.setAttribute("type", "image/png");
    link.setAttribute("sizes", isApple ? "180x180" : "512x512");
  }

  if (!hasIcon) {
    const icon = ensureLink("icon");
    icon.setAttribute("type", "image/png");
    icon.setAttribute("sizes", "512x512");
    icon.setAttribute("href", PAIR_CUSTOM_ICON_URL);
  }
  if (!hasApple) {
    const apple = ensureLink("apple-touch-icon");
    apple.setAttribute("type", "image/png");
    apple.setAttribute("sizes", "180x180");
    apple.setAttribute("href", PAIR_CUSTOM_ICON_URL);
  }
  pairFaviconActive = true;
}

function restoreDefaultFavicon() {
  if (!pairFaviconActive || typeof document === "undefined") return;
  for (const [link, attrs] of originalIconAttrs) {
    if (attrs.href === null) link.removeAttribute("href");
    else link.setAttribute("href", attrs.href);
    if (attrs.type === null) link.removeAttribute("type");
    else link.setAttribute("type", attrs.type);
    if (attrs.sizes === null) link.removeAttribute("sizes");
    else link.setAttribute("sizes", attrs.sizes);
  }
  originalIconAttrs.clear();
  for (const link of createdIconLinks) link.remove();
  createdIconLinks = [];
  pairFaviconActive = false;
}

export function PairBrandProvider({ children }: { children: ReactNode }) {
  const auth = useAuthUser();
  const isPair = auth.ready && isPrivatePairEmail(auth.email);

  useEffect(() => {
    if (!auth.ready) return;
    if (isPair) applyPairFavicon();
    else restoreDefaultFavicon();
  }, [auth.ready, isPair]);

  useEffect(() => () => restoreDefaultFavicon(), []);

  return (
    <PairBrandContext.Provider value={isPair}>
      {children}
    </PairBrandContext.Provider>
  );
}

type BrandSize = "sidebar" | "login" | "modal" | "mobile" | "intro";

const BRAND_SIZES: Record<
  BrandSize,
  { container: string; pairContainer: string; icon: string }
> = {
  sidebar: {
    container:
      "flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-tr from-accent via-purple-500 to-indigo-400 text-white shadow-glow transition group-hover:scale-105",
    pairContainer:
      "flex h-10 w-10 items-center justify-center overflow-hidden rounded-[18%] shadow-glow transition group-hover:scale-105",
    icon: "h-5 w-5",
  },
  login: {
    container:
      "inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-tr from-accent via-purple-500 to-indigo-400 text-white shadow-glow",
    pairContainer:
      "inline-flex h-14 w-14 items-center justify-center overflow-hidden rounded-[18%] shadow-glow",
    icon: "h-7 w-7",
  },
  modal: {
    container:
      "flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-tr from-accent via-purple-500 to-indigo-400 shadow-glow",
    pairContainer:
      "flex h-14 w-14 items-center justify-center overflow-hidden rounded-[18%] shadow-glow",
    icon: "h-7 w-7 text-white",
  },
  mobile: {
    container:
      "flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-tr from-accent via-purple-500 to-indigo-400 text-white shadow-glow",
    pairContainer:
      "flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-[18%] shadow-glow",
    icon: "h-4 w-4",
  },
  intro: {
    container:
      "flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-gradient-to-tr from-accent via-purple-500 to-indigo-400 text-white shadow-glow",
    pairContainer:
      "flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-[18%] shadow-glow",
    icon: "h-3 w-3",
  },
};

export function BrandMark({
  size = "sidebar",
  className = "",
  pairOnly = false,
}: {
  size?: BrandSize;
  className?: string;
  pairOnly?: boolean;
}) {
  const isPair = usePairBrand();
  if (pairOnly && !isPair) return null;
  const config = BRAND_SIZES[size];

  if (isPair) {
    return (
      <span
        className={`${config.pairContainer} ${className}`}
        aria-hidden={pairOnly ? undefined : true}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={PAIR_CUSTOM_ICON_URL}
          alt={pairOnly ? "MinaFlow" : ""}
          draggable={false}
          decoding="async"
          className="mf-pair-brand-img"
        />
      </span>
    );
  }

  return (
    <div className={`${config.container} ${className}`} aria-hidden="true">
      <SparklesIcon className={config.icon} />
    </div>
  );
}
