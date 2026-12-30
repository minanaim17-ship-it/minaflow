"use client";

import { useEffect, useRef, useState } from "react";
import Avatar from "@/components/Avatar";
import Odometer from "@/components/Odometer";
import { BlueprintCheckIcon, EditIcon, FlameIcon } from "@/components/Icons";
import { BrandMark } from "@/components/PairBrand";
import { SocialAlertsToggle, SocialNotificationsBell } from "@/components/SocialNotificationsUI";
import { COIN_ARRIVE_EVENT, prefersReducedMotion } from "@/lib/automotiveFx";
import {
  getToasts,
  openProfileModal,
  subscribeToasts,
  useGamification,
  type PointsToast,
} from "@/lib/gamification";

export default function AppTopBar() {
  const state = useGamification();
  const [toasts, setToasts] = useState<PointsToast[]>(getToasts);
  const balanceRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const unsub = subscribeToasts(() => setToasts(getToasts()));
    setToasts(getToasts());
    return unsub;
  }, []);

  useEffect(() => {
    const onCoinArrive = () => {
      const el = balanceRef.current;
      if (!el || prefersReducedMotion()) return;
      el.animate(
        [
          { transform: "scale(1)", opacity: 1 },
          { transform: "scale(1.17)", opacity: 0.82, offset: 0.45 },
          { transform: "scale(1)", opacity: 1 },
        ],
        { duration: 440, easing: "cubic-bezier(0.3, 1.35, 0.5, 1)" }
      );
    };
    window.addEventListener(COIN_ARRIVE_EVENT, onCoinArrive);
    return () => window.removeEventListener(COIN_ARRIVE_EVENT, onCoinArrive);
  }, []);

  const hasStreak = state.streak > 0;

  return (
    <>
      <header className="sticky top-0 z-20 border-b border-white/5 bg-bg/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-4 py-2.5 md:px-8">
          <div className="flex min-w-0 items-center gap-2">
            <BrandMark size="mobile" pairOnly className="md:hidden" />
            {/* Profile */}
            <button
              type="button"
              onClick={openProfileModal}
              className="group flex min-w-0 items-center gap-2.5 rounded-xl px-1.5 py-1 text-left transition hover:bg-white/5"
              aria-label="Edit profile"
            >
              <Avatar src={state.avatarUrl} name={state.name} size={34} />
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-white max-w-[110px] sm:max-w-[180px]">
                  {state.name}
                </span>
                <span className="hidden text-[11px] text-mute sm:block">Tap to edit profile</span>
              </span>
              <EditIcon className="h-3.5 w-3.5 shrink-0 text-mute transition group-hover:text-accentLight" />
            </button>
          </div>

          {/* Gamification chips */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              ref={balanceRef}
              type="button"
              onClick={openProfileModal}
              title="Your points"
              data-mf-coin-balance
              className="mf-coin-balance flex items-center gap-1 rounded-full border border-accent/30 bg-accent/15 px-2.5 py-1.5 text-xs font-semibold text-accentLight transition hover:bg-accent/25 sm:px-3 sm:text-sm"
            >
              <span className="text-sm leading-none sm:text-base">{state.currencyEmoji}</span>
              <Odometer value={state.points} className="text-xs sm:text-sm" />
            </button>
            <div
              title={hasStreak ? `${state.streak} day streak` : "Start a streak today"}
              className={`flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-xs font-semibold sm:px-3 sm:text-sm ${
                hasStreak
                  ? "border-warn/30 bg-warn/10 text-warn"
                  : "border-white/10 bg-surface text-mute"
              }`}
            >
              <FlameIcon
                className={`h-3.5 w-3.5 sm:h-4 sm:w-4 ${hasStreak ? "text-warn" : "text-mute"}`}
              />
              <span className="tabular-nums">{state.streak}</span>
              <span className="hidden sm:inline text-[11px] font-medium opacity-80">
                day{state.streak === 1 ? "" : "s"}
              </span>
            </div>
            <SocialNotificationsBell />
            <SocialAlertsToggle variant="header" />
            <button
              type="button"
              onClick={openProfileModal}
              className="rounded-full border border-white/10 bg-surface p-2 text-mute transition hover:border-white/20 hover:text-white"
              aria-label="Profile settings"
            >
              <EditIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Points toasts */}
      <div className="pointer-events-none fixed right-3 top-[calc(env(safe-area-inset-top)+4.25rem)] z-50 flex flex-col items-end gap-2 sm:right-6">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`mf-toast flex items-center gap-2 rounded-full border px-3.5 py-2 text-sm font-semibold shadow-glow backdrop-blur-md ${
              toast.amount >= 0
                ? "border-accent/40 bg-card/95 text-white"
                : "border-bad/40 bg-card/95 text-bad"
            }`}
          >
            <span className="tabular-nums">{toast.text}</span>
            {toast.amount >= 0 && (
              <BlueprintCheckIcon className="mf-toast-blueprint h-4 w-4 shrink-0 text-accentLight" />
            )}
            {toast.label && (
              <span className="max-w-[160px] truncate text-[11px] font-medium text-mute">
                {toast.label}
              </span>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
