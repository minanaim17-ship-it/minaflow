"use client";

import { useEffect, useState } from "react";
import { showNoticeToast } from "@/lib/gamification";
import {
  getScreamCooldownRemaining,
  reconcileScreamCooldown,
  setScreamCooldownExpiresAt,
  usePrivatePair,
} from "@/lib/privatePairClient";
import { SCREAM_COOLDOWN_MS } from "@/lib/privatePairConfig";
import { sendPrivatePairAction } from "@/lib/social";
import { triggerPrivatePairEffect } from "@/lib/socialNotifications";

type ActionKind = "scream" | "coffee" | "celebrate";

const BUTTON_BASE =
  "inline-flex min-h-8 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-semibold transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-70 sm:min-h-7";

export default function PrivatePairActions({
  targetUserId,
  targetName,
}: {
  targetUserId: string;
  targetName: string;
}) {
  const allowed = usePrivatePair(targetUserId);
  const [remainingMs, setRemainingMs] = useState(0);
  const [busy, setBusy] = useState<ActionKind | null>(null);

  useEffect(() => {
    if (!allowed) {
      setRemainingMs(0);
      return;
    }
    let active = true;
    setRemainingMs(getScreamCooldownRemaining(targetUserId));
    void reconcileScreamCooldown(targetUserId).then((remaining) => {
      if (active) setRemainingMs(remaining);
    });
    return () => {
      active = false;
    };
  }, [allowed, targetUserId]);

  useEffect(() => {
    if (!allowed || remainingMs <= 0) return;
    const timer = window.setTimeout(() => {
      setRemainingMs(getScreamCooldownRemaining(targetUserId));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [allowed, remainingMs, targetUserId]);

  if (!allowed) return null;

  const coolingDown = remainingMs > 0;
  const minutesLeft = Math.max(1, Math.ceil(remainingMs / 60000));

  async function send(kind: ActionKind) {
    if (busy || (kind === "scream" && coolingDown)) return;
    setBusy(kind);
    const result = await sendPrivatePairAction(targetUserId, kind);
    setBusy(null);

    if (!result.ok) {
      if (kind === "scream" && result.remainingSeconds) {
        setRemainingMs(
          setScreamCooldownExpiresAt(targetUserId, Date.now() + result.remainingSeconds * 1000)
        );
      }
      const message = result.error ?? "Could not send that action.";
      showNoticeToast(message);
      return;
    }

    if (kind === "scream") {
      const created = result.createdAt ? Date.parse(result.createdAt) : NaN;
      const expiresAt = Math.max(
        Number.isFinite(created) ? created + SCREAM_COOLDOWN_MS : 0,
        Date.now() + SCREAM_COOLDOWN_MS - 3000
      );
      setRemainingMs(setScreamCooldownExpiresAt(targetUserId, expiresAt));
      showNoticeToast("Scream sent! 😱");
      return;
    }

    if (kind === "coffee") {
      triggerPrivatePairEffect("coffee");
      showNoticeToast("Coffee break sent! ☕");
      return;
    }

    triggerPrivatePairEffect("celebrate");
    showNoticeToast("Celebration sent! 🎉");
  }

  return (
    <div className="contents" role="group" aria-label={`Actions for ${targetName}`}>
      <button
        type="button"
        onClick={() => void send("scream")}
        disabled={Boolean(busy) || coolingDown}
        aria-label={
          coolingDown
            ? `Scream cooldown, ${minutesLeft} minutes remaining`
            : `Send a scream to ${targetName}`
        }
        title={
          coolingDown
            ? `Scream is available again in ${minutesLeft}m`
            : `Send a scream to ${targetName}`
        }
        className={`${BUTTON_BASE} ${
          coolingDown
            ? "border-white/10 bg-surface/60 text-mute"
            : "border-rose-400/30 bg-rose-400/10 text-rose-200 hover:border-rose-400/50 hover:bg-rose-400/20"
        }`}
      >
        <span aria-hidden="true">😱</span>
        <span>{busy === "scream" ? "Sending…" : "Scream"}</span>
        {coolingDown && (
          <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[9px] font-bold leading-none tabular-nums">
            {minutesLeft}m
          </span>
        )}
      </button>

      <button
        type="button"
        onClick={() => void send("coffee")}
        disabled={Boolean(busy)}
        aria-label={`Send a coffee break to ${targetName}`}
        title={`Send a coffee break to ${targetName}`}
        className={`${BUTTON_BASE} border-amber-400/30 bg-amber-400/10 text-amber-200 hover:border-amber-400/50 hover:bg-amber-400/20`}
      >
        <span aria-hidden="true">☕</span>
        <span>{busy === "coffee" ? "Sending…" : "Coffee"}</span>
      </button>

      <button
        type="button"
        onClick={() => void send("celebrate")}
        disabled={Boolean(busy)}
        aria-label={`Send a celebration to ${targetName}`}
        title={`Send a celebration to ${targetName}`}
        className={`${BUTTON_BASE} border-fuchsia-400/30 bg-fuchsia-400/10 text-fuchsia-200 hover:border-fuchsia-400/50 hover:bg-fuchsia-400/20`}
      >
        <span aria-hidden="true">🎉</span>
        <span>{busy === "celebrate" ? "Sending…" : "Celebrate"}</span>
      </button>
    </div>
  );
}
