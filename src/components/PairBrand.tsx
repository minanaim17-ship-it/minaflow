"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { SparklesIcon } from "@/components/Icons";
import { isPrivatePairEmail } from "@/lib/privatePairConfig";
import { useAuthUser } from "@/lib/useAuthUser";

export const PAIR_CUSTOM_ICON_URL = "/assets/pair-custom-icon.png";
export const PAIR_CUSTOM_ICON_SRC = `${PAIR_CUSTOM_ICON_URL}?v=pair2`;
const PAIR_FAVICON_ASSET_SRC = `${PAIR_CUSTOM_ICON_URL}?v=pair3`;

type PairIconDef = {
  rel: string;
  href: string;
  type?: string;
  sizes?: string;
};

function getPairIconDefs(iconHref: string): PairIconDef[] {
  return [
    { rel: "icon", type: "image/png", sizes: "64x64", href: iconHref },
    { rel: "shortcut icon", type: "image/png", href: iconHref },
    { rel: "apple-touch-icon", sizes: "180x180", href: PAIR_FAVICON_ASSET_SRC },
  ];
}

const PAIR_ICON_MARKER = "pair-brand-icon";

type LinkAttrSnapshot = {
  name: string;
  value: string;
};

const DEFAULT_ICON_FALLBACK: LinkAttrSnapshot[][] = [
  [
    { name: "rel", value: "icon" },
    { name: "href", value: "/icon-192.png" },
    { name: "sizes", value: "192x192" },
    { name: "type", value: "image/png" },
  ],
  [
    { name: "rel", value: "icon" },
    { name: "href", value: "/icon.svg" },
    { name: "type", value: "image/svg+xml" },
  ],
  [
    { name: "rel", value: "apple-touch-icon" },
    { name: "href", value: "/apple-touch-icon.png" },
  ],
];

let defaultIconSnapshots: LinkAttrSnapshot[][] | null = null;
let pairFaviconActive = false;
let activePairFaviconHref = PAIR_FAVICON_ASSET_SRC;
let faviconObserver: MutationObserver | null = null;
let cachedPairFaviconHref: string | null = null;
let pairFaviconLoadPromise: Promise<string> | null = null;

const PairBrandContext = createContext(false);

export function usePairBrand(): boolean {
  return useContext(PairBrandContext);
}

function findIconLinks(): HTMLLinkElement[] {
  return Array.from(document.head.querySelectorAll<HTMLLinkElement>("link")).filter(
    (link) => (link.getAttribute("rel") ?? "").toLowerCase().includes("icon")
  );
}

function isPairIconLink(link: HTMLLinkElement): boolean {
  return (
    link.getAttribute(`data-${PAIR_ICON_MARKER}`) === "true" ||
    (link.getAttribute("href") ?? "").includes(PAIR_CUSTOM_ICON_URL) ||
    (link.getAttribute("href") ?? "").startsWith("data:image/png;base64,")
  );
}

function captureDefaultFavicons() {
  if (defaultIconSnapshots !== null || typeof document === "undefined") return;
  defaultIconSnapshots = findIconLinks()
    .filter((link) => !isPairIconLink(link))
    .map((link) =>
      Array.from(link.attributes).map((attr) => ({
        name: attr.name,
        value: attr.value,
      }))
    );
}

function createLinkFromSnapshot(attrs: LinkAttrSnapshot[]): HTMLLinkElement {
  const link = document.createElement("link");
  for (const { name, value } of attrs) link.setAttribute(name, value);
  return link;
}

function pairIconsAreCurrent(iconHref: string): boolean {
  const defs = getPairIconDefs(iconHref);
  const links = findIconLinks();
  if (links.length !== defs.length) return false;
  return links.every((link, index) => {
    const def = defs[index];
    return (
      link.getAttribute(`data-${PAIR_ICON_MARKER}`) === "true" &&
      link.getAttribute("rel") === def.rel &&
      link.getAttribute("href") === def.href &&
      (link.getAttribute("type") ?? undefined) === def.type &&
      (link.getAttribute("sizes") ?? undefined) === def.sizes
    );
  });
}

function loadPairFaviconDataUrl(): Promise<string> {
  if (cachedPairFaviconHref) return Promise.resolve(cachedPairFaviconHref);
  if (pairFaviconLoadPromise) return pairFaviconLoadPromise;

  pairFaviconLoadPromise = new Promise((resolve) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          cachedPairFaviconHref = PAIR_FAVICON_ASSET_SRC;
          resolve(cachedPairFaviconHref);
          return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.clearRect(0, 0, 64, 64);
        ctx.drawImage(image, 0, 0, 64, 64);
        cachedPairFaviconHref = canvas.toDataURL("image/png");
        resolve(cachedPairFaviconHref);
      } catch {
        cachedPairFaviconHref = PAIR_FAVICON_ASSET_SRC;
        resolve(cachedPairFaviconHref);
      }
    };
    image.onerror = () => {
      cachedPairFaviconHref = PAIR_FAVICON_ASSET_SRC;
      resolve(cachedPairFaviconHref);
    };
    image.src = PAIR_FAVICON_ASSET_SRC;
  });

  return pairFaviconLoadPromise;
}

function applyPairFavicon(iconHref: string) {
  if (typeof document === "undefined") return;
  captureDefaultFavicons();
  if (
    pairFaviconActive &&
    activePairFaviconHref === iconHref &&
    pairIconsAreCurrent(iconHref)
  ) {
    return;
  }

  for (const link of findIconLinks()) link.remove();

  for (const def of getPairIconDefs(iconHref)) {
    const link = document.createElement("link");
    link.setAttribute("rel", def.rel);
    if (def.type) link.setAttribute("type", def.type);
    if (def.sizes) link.setAttribute("sizes", def.sizes);
    link.setAttribute("href", def.href);
    link.setAttribute(`data-${PAIR_ICON_MARKER}`, "true");
    document.head.appendChild(link);
  }

  activePairFaviconHref = iconHref;
  pairFaviconActive = true;
}

function isIconLinkNode(node: Node): node is HTMLLinkElement {
  return (
    node instanceof HTMLLinkElement &&
    (node.getAttribute("rel") ?? "").toLowerCase().includes("icon")
  );
}

function hasExternalIconInjection(mutations: MutationRecord[]): boolean {
  for (const mutation of mutations) {
    for (const node of Array.from(mutation.addedNodes)) {
      if (!isIconLinkNode(node) || isPairIconLink(node)) continue;
      return true;
    }
  }
  return false;
}

function startPairFaviconObserver() {
  if (faviconObserver || typeof MutationObserver === "undefined") return;
  faviconObserver = new MutationObserver((mutations) => {
    if (!pairFaviconActive) return;
    if (!hasExternalIconInjection(mutations)) return;
    if (pairIconsAreCurrent(activePairFaviconHref)) return;
    applyPairFavicon(activePairFaviconHref);
  });
  faviconObserver.observe(document.head, { childList: true, subtree: true });
}

function stopPairFaviconObserver() {
  faviconObserver?.disconnect();
  faviconObserver = null;
}

function syncPairFavicon() {
  if (typeof document === "undefined") return;
  captureDefaultFavicons();
  applyPairFavicon(cachedPairFaviconHref ?? PAIR_FAVICON_ASSET_SRC);
  startPairFaviconObserver();
  if (!cachedPairFaviconHref && !pairFaviconLoadPromise) {
    void loadPairFaviconDataUrl().then((iconHref) => {
      if (pairFaviconActive) applyPairFavicon(iconHref);
    });
  }
}

function restoreDefaultFavicon() {
  if (typeof document === "undefined") return;
  stopPairFaviconObserver();
  const currentLinks = findIconLinks();
  if (!pairFaviconActive && !currentLinks.some(isPairIconLink)) return;

  for (const link of currentLinks) link.remove();

  const snapshots =
    defaultIconSnapshots && defaultIconSnapshots.length > 0
      ? defaultIconSnapshots
      : DEFAULT_ICON_FALLBACK;
  for (const attrs of snapshots) {
    document.head.appendChild(createLinkFromSnapshot(attrs));
  }

  pairFaviconActive = false;
  activePairFaviconHref = PAIR_FAVICON_ASSET_SRC;
}

export function PairBrandProvider({ children }: { children: ReactNode }) {
  const auth = useAuthUser();
  const pathname = usePathname();
  const isPair = auth.ready && isPrivatePairEmail(auth.email);

  useEffect(() => {
    captureDefaultFavicons();
  }, []);

  useEffect(() => {
    if (!auth.ready) return;
    if (isPair) syncPairFavicon();
    else restoreDefaultFavicon();
  }, [auth.ready, isPair, pathname]);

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
          src={PAIR_CUSTOM_ICON_SRC}
          alt={pairOnly ? "MinaFlow" : ""}
          width={512}
          height={512}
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
