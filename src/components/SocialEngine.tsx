"use client";

import { useEffect } from "react";
import { initSocial, installSocialAutoSync } from "@/lib/social";

/**
 * Keeps the user's public profile and daily aggregated stats in sync in the
 * background so friends' leaderboards stay fresh.
 */
export default function SocialEngine() {
  useEffect(() => {
    void initSocial();
    return installSocialAutoSync();
  }, []);
  return null;
}
