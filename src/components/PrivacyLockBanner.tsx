"use client";

import { LockIcon } from "@/components/Icons";
import { openProfileModal } from "@/lib/gamification";
import { useE2EE } from "@/lib/e2ee";

function openPrivacyLockSettings() {
  openProfileModal();
  if (typeof window === "undefined") return;
  window.setTimeout(() => {
    document.getElementById("privacy-lock-section")?.scrollIntoView({ block: "center" });
  }, 80);
}

export default function PrivacyLockBanner() {
  const e2ee = useE2EE();
  if (!e2ee.loaded || !e2ee.enabled || e2ee.unlocked) return null;

  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/30 bg-accent/10 px-3 py-2.5 text-xs">
      <span className="flex min-w-0 items-center gap-2 text-slate-200">
        <LockIcon className="h-3.5 w-3.5 shrink-0 text-accentLight" />
        <span className="leading-relaxed">
          Privacy Lock is locked. Unlock once to view all encrypted tasks, subtasks, and habits.
        </span>
      </span>
      <button
        type="button"
        onClick={openPrivacyLockSettings}
        className="shrink-0 rounded-lg border border-accent/35 bg-accent/20 px-2.5 py-1 text-[11px] font-semibold text-accentLight transition hover:bg-accent/30"
      >
        Unlock
      </button>
    </div>
  );
}
