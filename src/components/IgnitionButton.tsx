"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "@/lib/automotiveFx";

export function useIgnition(duration = 900) {
  const [igniting, setIgniting] = useState(false);
  const timerRef = useRef<number | null>(null);
  const frameRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      if (frameRef.current) window.cancelAnimationFrame(frameRef.current);
    },
    []
  );

  const ignite = useCallback(() => {
    if (prefersReducedMotion()) return;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    if (frameRef.current) window.cancelAnimationFrame(frameRef.current);
    setIgniting(false);
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      setIgniting(true);
      timerRef.current = window.setTimeout(() => {
        setIgniting(false);
        timerRef.current = null;
      }, duration);
    });
  }, [duration]);

  return { igniting, ignite };
}

export function IgnitionRing({ compact = false }: { compact?: boolean }) {
  return (
    <span className={`mf-ignition-ring ${compact ? "is-compact" : ""}`} aria-hidden="true">
      <svg viewBox="0 0 24 24">
        <circle className="mf-ignition-track" cx="12" cy="12" r="9" />
        <path className="mf-ignition-arc" d="M 12 3 A 9 9 0 0 1 21 12" />
        <path
          className="mf-ignition-ticks"
          d="M12 1.4v2.4M22.6 12h-2.4M12 22.6v-2.4M1.4 12h2.4"
        />
        <circle className="mf-ignition-core" cx="12" cy="12" r="2.1" />
      </svg>
    </span>
  );
}
