"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

const LITE_MOTION_KEY = "minaflow.lite-motion";
const liteListeners = new Set<() => void>();
let liteCache = false;
let liteInitialized = false;

function readLiteMotion(): boolean {
  try {
    return window.localStorage.getItem(LITE_MOTION_KEY) === "1";
  } catch {
    return document.documentElement.classList.contains("lite-motion");
  }
}

function applyLiteMotion(on: boolean) {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("lite-motion", on);
}

export function getLiteMotion(): boolean {
  return liteCache;
}

export function initLiteMotion() {
  if (typeof window === "undefined" || liteInitialized) return;
  liteInitialized = true;
  liteCache = readLiteMotion();
  applyLiteMotion(liteCache);
  liteListeners.forEach((listener) => listener());
}

export function setLiteMotion(on: boolean) {
  if (typeof window === "undefined") return;
  liteInitialized = true;
  liteCache = on;
  try {
    window.localStorage.setItem(LITE_MOTION_KEY, on ? "1" : "0");
  } catch {
    /* localStorage unavailable */
  }
  applyLiteMotion(on);
  liteListeners.forEach((listener) => listener());
}

function subscribeLiteMotion(listener: () => void) {
  liteListeners.add(listener);
  return () => {
    liteListeners.delete(listener);
  };
}

export function useLiteMotion(): boolean {
  return useSyncExternalStore(subscribeLiteMotion, getLiteMotion, () => false);
}

export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const sync = () => setVisible(!document.hidden);
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
  return visible;
}

export function useInViewMotion<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(true);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setInView(entry.isIntersecting);
      },
      { rootMargin: "64px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return { ref, inView };
}

