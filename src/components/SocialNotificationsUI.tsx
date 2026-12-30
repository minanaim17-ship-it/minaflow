"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BellIcon, BellOffIcon } from "@/components/Icons";
import {
  markAllSocialNotificationsRead,
  markSocialNotificationRead,
  setSocialNotifEnabled,
  useSocialNotifications,
} from "@/lib/socialNotifications";

function timeAgo(iso: string): string {
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return "";
  const diff = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  try {
    return new Date(timestamp).toLocaleDateString();
  } catch {
    return "";
  }
}

export function SocialAlertsToggle({
  variant = "header",
}: {
  variant?: "header" | "sidebar" | "settings";
}) {
  const state = useSocialNotifications();
  const [busy, setBusy] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  async function handleToggle() {
    if (busy) return;
    setBusy(true);
    setSyncError(null);
    const error = await setSocialNotifEnabled(!state.enabled);
    setBusy(false);
    if (error) setSyncError("Saved on this device, but cloud sync failed.");
  }

  const label = `Social Alerts ${state.enabled ? "ON" : "OFF"}`;
  const Icon = state.enabled ? BellIcon : BellOffIcon;

  if (variant === "settings") {
    return (
      <div>
        <button
          type="button"
          role="switch"
          aria-checked={state.enabled}
          aria-label={label}
          onClick={() => void handleToggle()}
          disabled={busy}
          className={`flex w-full items-center justify-between gap-3 rounded-xl border p-2.5 text-left transition active:scale-[0.99] disabled:opacity-60 ${
            state.enabled
              ? "border-accent/35 bg-accent/10"
              : "border-white/10 bg-card/70 hover:border-white/20"
          }`}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                state.enabled ? "bg-accent/20 text-accentLight" : "bg-surface text-mute"
              }`}
            >
              <Icon className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <span className="block text-xs font-semibold text-slate-100">{label}</span>
              <span className="mt-0.5 block text-[10px] leading-relaxed text-mute">
                Gifts, reactions &amp; comments only. Pomodoro alerts are never affected.
              </span>
            </span>
          </span>
          <span className="mf-flip-switch" aria-hidden="true">
            <span className="mf-flip-switch-track">
              <span className="mf-flip-switch-knob" />
            </span>
            <span className="mf-flip-switch-led" />
          </span>
        </button>
        {syncError && (
          <p className="mt-1.5 text-[10px] leading-relaxed text-warn">{syncError}</p>
        )}
      </div>
    );
  }

  if (variant === "sidebar") {
    return (
      <div>
        <button
          type="button"
          role="switch"
          aria-checked={state.enabled}
          aria-label={label}
          title={`${label} — click to ${state.enabled ? "mute social alerts" : "enable social alerts"}`}
          onClick={() => void handleToggle()}
          disabled={busy}
          className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-xs font-semibold transition active:scale-[0.99] disabled:opacity-60 ${
            state.enabled
              ? "border-accent/30 bg-accent/10 text-accentLight hover:bg-accent/15"
              : "border-white/10 bg-card/70 text-mute hover:border-white/20 hover:text-slate-200"
          }`}
        >
          <Icon className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rounded-full ${
              state.enabled ? "bg-accentLight shadow-[0_0_8px_rgba(167,139,250,0.8)]" : "bg-white/20"
            }`}
          />
        </button>
      </div>
    );
  }

  return (
    <div>
      <button
        type="button"
        role="switch"
        aria-checked={state.enabled}
        aria-label={label}
        title={`${label} — click to ${state.enabled ? "mute social alerts" : "enable social alerts"}`}
        onClick={() => void handleToggle()}
        disabled={busy}
        className={`flex items-center gap-1 rounded-full border px-2 py-1.5 text-[10px] font-semibold transition active:scale-95 disabled:opacity-60 sm:px-2.5 sm:text-[11px] ${
          state.enabled
            ? "border-accent/35 bg-accent/15 text-accentLight hover:bg-accent/25"
            : "border-white/10 bg-surface text-mute hover:border-white/20 hover:text-slate-200"
        }`}
      >
        <Icon className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Social Alerts</span>
        <span className="tabular-nums">{state.enabled ? "ON" : "OFF"}</span>
      </button>
      {syncError && (
        <span className="sr-only" role="status">
          {syncError}
        </span>
      )}
    </div>
  );
}

export function SocialNotificationsBell() {
  const state = useSocialNotifications();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const unread = state.unreadCount;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label={`Social notifications${unread > 0 ? `, ${unread} unread` : ""}`}
        aria-haspopup="true"
        aria-expanded={open}
        title="Social notifications"
        className={`relative rounded-full border p-2 transition ${
          open
            ? "border-accent/40 bg-accent/15 text-accentLight"
            : "border-white/10 bg-surface text-mute hover:border-accent/35 hover:text-white"
        }`}
      >
        <BellIcon className="h-3.5 w-3.5" />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-bad px-1 text-[9px] font-bold leading-none text-white ring-2 ring-bg">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <>
          <div
            aria-hidden="true"
            onClick={() => setOpen(false)}
            className="fixed inset-x-0 top-0 z-[65] h-screen bg-black/25 sm:hidden"
          />
          <div
            role="dialog"
            aria-label="Social notifications"
            className="fixed inset-x-3 top-16 z-[70] max-h-[70vh] w-auto overflow-y-auto break-words rounded-2xl border border-white/10 bg-[#111827] p-3 text-left shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:max-h-[420px] sm:w-80 sm:overflow-hidden sm:p-4"
          >
            <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2.5 sm:pb-3">
              <div className="min-w-0">
                <div className="break-words text-xs font-semibold text-white">Social Notifications</div>
                <div className="break-words text-[10px] text-mute">Gifts, reactions, comments &amp; nudges</div>
              </div>
              <button
                type="button"
                onClick={() => markAllSocialNotificationsRead()}
                disabled={unread === 0}
                className="shrink-0 rounded-lg px-2 py-1 text-[10px] font-medium text-accentLight transition hover:bg-accent/10 disabled:cursor-not-allowed disabled:text-mute disabled:opacity-50"
              >
                Mark all read
              </button>
            </div>
            <ul className="max-h-80 divide-y divide-white/5 overflow-y-auto overscroll-contain">
              {state.notifications.length === 0 ? (
                <li className="break-words px-2 py-7 text-center text-xs text-mute">
                  No social notifications yet.
                </li>
              ) : (
                state.notifications.slice(0, 20).map((notification) => (
                  <li key={notification.id}>
                    <button
                      type="button"
                      onClick={() => {
                        markSocialNotificationRead(notification.id);
                        if (notification.kind === "nudge") {
                          setOpen(false);
                          router.push("/pomodoro");
                        }
                      }}
                      className={`flex w-full items-start gap-2 px-2 py-2.5 text-left transition hover:bg-white/5 sm:px-1 ${
                        notification.read ? "opacity-65" : ""
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                          notification.read ? "bg-white/15" : "bg-accent"
                        }`}
                      />
                      <span className="min-w-0 flex-1">
                        {notification.title && (
                          <span className="block break-words text-xs font-semibold leading-snug text-white">
                            {notification.title}
                          </span>
                        )}
                        <span
                          className={`block break-words text-xs leading-relaxed ${
                            notification.title
                              ? "mt-0.5 text-slate-200"
                              : "font-medium text-slate-100"
                          }`}
                        >
                          {notification.message}
                        </span>
                        <span className="mt-0.5 block break-words text-[10px] text-mute">
                          {timeAgo(notification.createdAt)}
                        </span>
                      </span>
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
