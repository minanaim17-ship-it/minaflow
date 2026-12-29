"use client";

import { useEffect, useRef, useState } from "react";
import { showNoticeToast } from "@/lib/gamification";
import {
  NUDGE_MESSAGES,
  getNudgeCooldownRemaining,
  startNudgeCooldown,
  type NudgeMessage,
} from "@/lib/nudge";
import { sendNudge } from "@/lib/social";

export default function NudgeButton({
  targetUserId,
  targetName,
}: {
  targetUserId: string;
  targetName: string;
}) {
  const [open, setOpen] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setRemaining(getNudgeCooldownRemaining(targetUserId));
    setOpen(false);
    setError(null);
  }, [targetUserId]);

  useEffect(() => {
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => {
      setRemaining(getNudgeCooldownRemaining(targetUserId));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [remaining, targetUserId]);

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

  const coolingDown = remaining > 0;
  const seconds = Math.max(1, Math.ceil(remaining / 1000));

  async function handleNudge(message: NudgeMessage) {
    if (sending || coolingDown) return;
    setSending(true);
    setError(null);
    const err = await sendNudge(targetUserId, message);
    setSending(false);
    if (err) {
      setError(err);
      return;
    }
    startNudgeCooldown(targetUserId);
    setRemaining(getNudgeCooldownRemaining(targetUserId));
    setOpen(false);
    showNoticeToast("Nudge sent! 👋");
  }

  return (
    <div ref={rootRef} className="relative inline-flex">
      <button
        type="button"
        onClick={() => {
          if (coolingDown) return;
          setError(null);
          setOpen((value) => !value);
        }}
        disabled={coolingDown || sending}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={
          coolingDown ? `Nudge cooldown, ${seconds} seconds remaining` : `Nudge ${targetName}`
        }
        title={
          coolingDown
            ? `You can nudge ${targetName} again in ${seconds}s`
            : `Send a study nudge to ${targetName}`
        }
        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition active:scale-95 disabled:cursor-not-allowed ${
          coolingDown
            ? "border-white/10 bg-surface/60 text-mute"
            : open
              ? "border-accent/50 bg-accent/20 text-white shadow-glow"
              : "border-accent/30 bg-accent/10 text-accentLight hover:border-accent/50 hover:bg-accent/20"
        }`}
      >
        <span aria-hidden="true">👋</span>
        <span className="tabular-nums">
          {coolingDown ? `${seconds}s` : sending ? "Sending…" : "Nudge"}
        </span>
      </button>

      {open && !coolingDown && (
        <div
          role="menu"
          aria-label={`Choose a nudge for ${targetName}`}
          className="absolute right-0 top-full z-50 mt-1.5 w-56 rounded-xl border border-white/10 bg-[#111827] p-1.5 text-left shadow-2xl"
        >
          <div className="px-2 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wide text-mute">
            Nudge {targetName}
          </div>
          {NUDGE_MESSAGES.map((message) => (
            <button
              key={message}
              type="button"
              role="menuitem"
              disabled={sending}
              onClick={() => void handleNudge(message)}
              className="block w-full rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-100 transition hover:bg-accent/15 hover:text-white disabled:opacity-60"
            >
              {message}
            </button>
          ))}
          {error && (
            <p className="px-2.5 pb-1 pt-1 text-[10px] leading-relaxed text-bad">{error}</p>
          )}
        </div>
      )}
    </div>
  );
}
