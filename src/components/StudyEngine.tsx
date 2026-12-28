"use client";

import { useEffect } from "react";
import { loadState, pump, subscribe } from "@/lib/study";
import { setFocusStatus } from "@/lib/social";
import {
  initAlarm,
  installAlarmReturnStop,
  installAlarmUnlock,
  stopAlarm,
} from "@/lib/alarm";

/**
 * Keeps a running Pomodoro timer alive on every page, including when the
 * phone locks briefly. Wrapped in try/catch so a localStorage failure on any
 * tick never propagates to the React tree.
 */
export default function StudyEngine() {
  useEffect(() => {
    try {
      installAlarmUnlock();
      installAlarmReturnStop();
      void initAlarm();
    } catch {
      /* alarm setup unavailable */
    }

    let lastFocusSignature = "";

    const syncFocusPresence = () => {
      try {
        const state = loadState();
        const timer = state.timer;
        const runningFocus =
          timer.status === "running" &&
          timer.mode === "focus" &&
          typeof timer.endsAt === "number" &&
          timer.endsAt > Date.now();
        const endsAtIso =
          runningFocus && timer.endsAt ? new Date(timer.endsAt).toISOString() : null;
        const signature = runningFocus ? `1:${endsAtIso}` : "0";
        if (signature === lastFocusSignature) return;
        lastFocusSignature = signature;
        if (runningFocus && timer.endsAt && endsAtIso) {
          const totalMs = Math.max(1, Number(state.durations.focus) || 25) * 60000;
          const startedAt = new Date(Math.max(0, timer.endsAt - totalMs)).toISOString();
          void setFocusStatus({
            focusing: true,
            startedAt,
            endsAt: endsAtIso,
          });
        } else {
          void setFocusStatus({ focusing: false, startedAt: null, endsAt: null });
        }
      } catch {
        /* localStorage unavailable or corrupt — no-op */
      }
    };

    const tick = () => {
      try { pump(); } catch { /* localStorage unavailable or corrupt — no-op */ }
      syncFocusPresence();
    };
    tick();
    const unsubStudy = subscribe(syncFocusPresence);
    const id = window.setInterval(tick, 500);
    const onVis = () => {
      if (document.visibilityState === "visible") {
        tick();
        try { stopAlarm(); } catch { /* alarm already stopped */ }
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(id);
      unsubStudy();
      document.removeEventListener("visibilitychange", onVis);
      try { stopAlarm(); } catch { /* alarm already stopped */ }
    };
  }, []);
  return null;
}
