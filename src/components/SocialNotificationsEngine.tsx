"use client";

import { useEffect } from "react";
import { BellIcon, XIcon } from "@/components/Icons";
import {
  dismissSocialToast,
  startSocialNotificationsEngine,
  useSocialNotifications,
} from "@/lib/socialNotifications";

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

  return <SocialNotificationToasts />;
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
        return (
          <div
            key={toast.id}
            className="mf-toast pointer-events-auto flex w-full items-start gap-2.5 rounded-2xl border border-accent/35 bg-card/95 px-3.5 py-3 text-white shadow-glow backdrop-blur-md"
          >
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/20 text-accentLight">
              {isNudge ? (
                <span className="text-sm leading-none" aria-hidden="true">👋</span>
              ) : (
                <BellIcon className="h-3.5 w-3.5" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-accentLight">
                {isNudge ? "Study nudge" : toast.title ?? "Social notification"}
              </div>
              <p className="mt-0.5 break-words text-xs font-medium leading-relaxed text-slate-100">
                {toast.message}
              </p>
            </div>
            <button
              type="button"
              onClick={() => dismissSocialToast(toast.id)}
              className="shrink-0 rounded-lg p-1 text-mute transition hover:bg-white/10 hover:text-white"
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
