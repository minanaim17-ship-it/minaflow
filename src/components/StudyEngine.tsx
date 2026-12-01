"use client";

import { useEffect } from "react";
import { pump } from "@/lib/study";

/** Keeps a running pomodoro alive on every page, including when the phone locks briefly. */
export default function StudyEngine() {
  useEffect(() => {
    const tick = () => pump();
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
