"use client";

import { useEffect } from "react";
import { pump } from "@/lib/study";
import { initAlarm, installAlarmUnlock } from "@/lib/alarm";

/**
 * Keeps a running Pomodoro timer alive on every page, including when the
 * phone locks briefly. Wrapped in try/catch so a localStorage failure on any
 * tick never propagates to the React tree.
 */
export default function StudyEngine() {
  useEffect(() => {
    try {
      installAlarmUnlock();
      void initAlarm();
    } catch {
      /* alarm setup unavailable */
    }
    const tick = () => {
      try { pump(); } catch { /* localStorage unavailable or corrupt — no-op */ }
    };
    tick();
    const id = window.setInterval(tick, 500);
    const onVis = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);
  return null;
}
