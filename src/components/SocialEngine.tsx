"use client";

import { useEffect } from "react";
import {
  getState as getGamificationState,
  refreshGamificationFromServer,
} from "@/lib/gamification";
import {
  initSocial,
  installSocialAutoSync,
  notifySocialUpdated,
  syncMyProfile,
} from "@/lib/social";

/**
 * Keeps the user's public profile, daily aggregated stats, and received gift
 * points in sync in the background so friends' leaderboards stay fresh.
 */
export default function SocialEngine() {
  useEffect(() => {
    void initSocial();
    const unsubscribeAutoSync = installSocialAutoSync();

    let active = true;
    let refreshInFlight = false;
    const refreshPoints = async () => {
      if (!active || refreshInFlight || document.hidden) return;
      refreshInFlight = true;
      try {
        const before = getGamificationState().points;
        await refreshGamificationFromServer();
        if (!active) return;
        if (getGamificationState().points !== before) {
          await syncMyProfile();
          if (active) notifySocialUpdated();
        }
      } finally {
        refreshInFlight = false;
      }
    };

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshPoints();
    }, 60000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void refreshPoints();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      active = false;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibility);
      unsubscribeAutoSync();
    };
  }, []);
  return null;
}
