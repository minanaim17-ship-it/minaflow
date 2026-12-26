"use client";

import { useEffect } from "react";
import AppTopBar from "@/components/AppTopBar";
import ProfileModal from "@/components/ProfileModal";
import { initGamification } from "@/lib/gamification";

export default function GamificationRoot() {
  useEffect(() => {
    void initGamification();
  }, []);

  return (
    <>
      <AppTopBar />
      <ProfileModal />
    </>
  );
}
