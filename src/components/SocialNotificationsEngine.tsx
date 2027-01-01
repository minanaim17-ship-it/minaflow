"use client";

import { useEffect, useMemo, type CSSProperties } from "react";
import { BellIcon, XIcon } from "@/components/Icons";
import {
  dismissSocialToast,
  startSocialNotificationsEngine,
  useSocialNotifications,
  type PrivatePairEffect,
} from "@/lib/socialNotifications";
import { useLiteMotion } from "@/lib/motionPerf";

const CONFETTI_COLORS = [
  "#F472B6",
  "#FBBF24",
  "#34D399",
  "#60A5FA",
  "#A78BFA",
  "#FB7185",
  "#FDE047",
  "#22D3EE",
];

export default function SocialNotificationsEngine() {
  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | null = null;

    void startSocialNotificationsEngine()
      .then((cleanup) => {
        if (disposed) cleanup();
        else stop = cleanup;
      })
      .catch((error) => {
        console.warn("[SocialNotifications] Engine failed to start:", error);
      });

    return () => {
      disposed = true;
      stop?.();
    };
  }, []);

  return (
    <>
      <SocialNotificationToasts />
      <PrivatePairOverlays />
    </>
  );
}

function SocialNotificationToasts() {
  const { toasts } = useSocialNotifications();

  if (!toasts.length) return null;

  return (
    <div
      className="pointer-events-none fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] right-3 z-[70] flex w-[min(92vw,22rem)] flex-col items-end gap-2 sm:right-6 md:bottom-6"
      aria-live="polite"
      aria-atomic="false"
    >
      {toasts.map((toast) => {
        const isNudge = toast.kind === "nudge";
        const icon =
          toast.kind === "nudge"
            ? "👋"
            : toast.kind === "scream"
              ? "😱"
              : toast.kind === "coffee"
                ? "☕"
                : toast.kind === "celebrate"
                  ? "🎉"
                  : null;
        return (
          <div
            key={toast.id}
            className="mf-toast mf-reaction-toast pointer-events-auto flex w-full items-start gap-2.5 rounded-2xl border border-accent/35 bg-card/95 px-3.5 py-3 text-white shadow-glow backdrop-blur-md"
          >
            <span className="mf-reaction-toast-icon mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/20 text-accentLight">
              {icon ? (
                <span className="text-sm leading-none" aria-hidden="true">{icon}</span>
              ) : (
                <BellIcon className="h-3.5 w-3.5" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="mf-reaction-toast-title text-[10px] font-semibold uppercase tracking-wide text-accentLight">
                {isNudge ? "Study nudge" : toast.title ?? "Social notification"}
              </div>
              <p className="mf-reaction-toast-message mt-0.5 break-words text-xs font-medium leading-relaxed text-slate-100">
                {toast.message}
              </p>
            </div>
            <button
              type="button"
              onClick={() => dismissSocialToast(toast.id)}
              className="mf-reaction-toast-close shrink-0 rounded-lg p-1 text-mute transition hover:bg-white/10 hover:text-white"
              aria-label={isNudge ? "Dismiss study nudge" : "Dismiss social notification"}
            >
              <XIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

function PrivatePairOverlays() {
  const { effects } = useSocialNotifications();
  if (!effects.length) return null;
  return (
    <>
      {effects.map((effect) => (
        <div key={effect.id} className="pointer-events-none fixed inset-0 z-[90]">
          {effect.kind === "scream" ? (
            <ScreamOverlay effect={effect} />
          ) : (
            <CelebrateOverlay effect={effect} />
          )}
        </div>
      ))}
    </>
  );
}

function ScreamOverlay({ effect }: { effect: PrivatePairEffect }) {
  const lite = useLiteMotion();

  return (
    <div
      className="absolute inset-0 overflow-hidden"
      role="status"
      aria-live="polite"
    >
      <div
        className="absolute inset-0 bg-[radial-gradient(circle_at_50%_45%,rgba(244,63,94,0.28),rgba(190,24,93,0.18)_38%,rgba(15,23,42,0)_72%)]"
        aria-hidden="true"
      />
      <div className="absolute inset-0 flex items-center justify-center px-4 text-center">
        <div
          className={`mf-reaction-card mf-reaction-card-scream rounded-3xl border border-rose-400/40 bg-card/90 px-7 py-6 shadow-2xl backdrop-blur-md ${
            lite ? "" : "mf-celebrate-pop"
          }`}
        >
          <div
            className={`text-6xl leading-none ${lite ? "" : "mf-coffee-bounce"}`}
            aria-hidden="true"
          >
            😱
          </div>
          <div className="mf-reaction-title mt-3 text-xl font-extrabold tracking-wide text-white">
            Scream!
          </div>
          {effect.senderName && (
            <p className="mf-reaction-subtext mt-1 text-xs font-medium text-slate-200">
              {effect.senderName} sent you a scream!
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function CelebrateOverlay({ effect }: { effect: PrivatePairEffect }) {
  const lite = useLiteMotion();
  const pieces = useMemo(
    () =>
      Array.from({ length: lite ? 8 : 42 }, (_, index) => ({
        id: index,
        left: 2 + ((index * 23.7) % 96),
        drift: ((index % 9) - 4) * 26,
        delay: (index % 10) * 0.09,
        duration: 2.1 + (index % 5) * 0.22,
        rotation: (index % 2 === 0 ? 1 : -1) * (220 + (index % 7) * 110),
        color: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
        width: 6 + (index % 3) * 3,
        height: 10 + (index % 4) * 3,
        round: index % 4 === 0,
      })),
    [lite]
  );

  return (
    <div
      className="absolute inset-0 overflow-hidden"
      role="status"
      aria-live="polite"
    >
      <div
        className="absolute inset-0 bg-[radial-gradient(circle_at_50%_42%,rgba(167,139,250,0.22),rgba(15,23,42,0)_62%)]"
        aria-hidden="true"
      />
      {pieces.map((piece) => (
        <span
          key={piece.id}
          aria-hidden="true"
          className="mf-confetti-piece"
          style={
            {
              left: `${piece.left}%`,
              backgroundColor: piece.color,
              width: `${piece.width}px`,
              height: `${piece.round ? piece.width : piece.height}px`,
              borderRadius: piece.round ? "9999px" : "2px",
              "--mf-conf-x": `${piece.drift}px`,
              "--mf-conf-delay": `${piece.delay}s`,
              "--mf-conf-rot": `${piece.rotation}deg`,
              "--mf-conf-duration": `${piece.duration}s`,
            } as CSSProperties
          }
        />
      ))}
      <div className="absolute inset-0 flex items-center justify-center px-4 text-center">
        <div
          className={`mf-reaction-card mf-reaction-card-celebrate rounded-3xl border border-accent/35 bg-card/90 px-7 py-6 shadow-2xl backdrop-blur-md ${
            lite ? "" : "mf-celebrate-pop"
          }`}
        >
          <div className="text-5xl leading-none" aria-hidden="true">🎉</div>
          <div className="mf-reaction-title mt-3 text-xl font-extrabold tracking-wide text-white">
            Celebrate!
          </div>
          {effect.senderName && (
            <p className="mf-reaction-subtext mt-1 text-xs font-medium text-slate-200">
              {effect.senderName} sent you a celebration!
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
