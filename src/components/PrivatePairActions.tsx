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
import { openChallengeHub, sendCoinRequest } from "@/lib/pairSocial";
import { triggerPrivatePairEffect } from "@/lib/socialNotifications";

type ActionKind = "scream" | "coffee" | "celebrate";

const BUTTON_BASE =
  "mf-pair-action inline-flex min-h-8 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-semibold transition active:scale-95 disabled:cursor-not-allowed sm:min-h-7";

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
  const [coinDialogOpen, setCoinDialogOpen] = useState(false);
  const [coinAmount, setCoinAmount] = useState("25");
  const [coinNote, setCoinNote] = useState("");
  const [coinBusy, setCoinBusy] = useState(false);
  const [coinError, setCoinError] = useState<string | null>(null);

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

  async function submitCoinRequest() {
    if (coinBusy) return;
    const amount = Math.floor(Number(coinAmount));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
      setCoinError("Enter a coin amount between 1 and 1000000.");
      return;
    }
    setCoinError(null);
    setCoinBusy(true);
    const result = await sendCoinRequest(targetUserId, amount, coinNote);
    setCoinBusy(false);
    if (!result.ok) {
      setCoinError(result.error ?? "Could not send that coin request.");
      return;
    }
    setCoinDialogOpen(false);
    setCoinNote("");
    showNoticeToast(`Requested ${amount} coins from ${targetName}`, "Coin request sent");
  }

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
      triggerPrivatePairEffect("scream");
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
        className={`${BUTTON_BASE} mf-pair-action-scream ${
          coolingDown
            ? "is-cooldown border-white/10 bg-surface/60 text-mute"
            : "border-rose-400/30 bg-rose-400/10 text-rose-200 hover:border-rose-400/50 hover:bg-rose-400/20"
        }`}
      >
        <span aria-hidden="true" className="mf-pair-action-icon">😱</span>
        <span>{busy === "scream" ? "Sending…" : "Scream"}</span>
        {coolingDown && (
          <span className="mf-pair-action-badge rounded-full bg-white/10 px-1.5 py-0.5 text-[9px] font-bold leading-none tabular-nums">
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
        className={`${BUTTON_BASE} mf-pair-action-coffee border-amber-400/30 bg-amber-400/10 text-amber-200 hover:border-amber-400/50 hover:bg-amber-400/20`}
      >
        <span aria-hidden="true" className="mf-pair-action-icon">☕</span>
        <span>{busy === "coffee" ? "Sending…" : "Coffee"}</span>
      </button>

      <button
        type="button"
        onClick={() => void send("celebrate")}
        disabled={Boolean(busy)}
        aria-label={`Send a celebration to ${targetName}`}
        title={`Send a celebration to ${targetName}`}
        className={`${BUTTON_BASE} mf-pair-action-celebrate border-fuchsia-400/30 bg-fuchsia-400/10 text-fuchsia-200 hover:border-fuchsia-400/50 hover:bg-fuchsia-400/20`}
      >
        <span aria-hidden="true" className="mf-pair-action-icon">🎉</span>
        <span>{busy === "celebrate" ? "Sending…" : "Celebrate"}</span>
      </button>

      <button
        type="button"
        onClick={() => {
          setCoinError(null);
          setCoinDialogOpen(true);
        }}
        aria-label={`Request coins from ${targetName}`}
        title={`Request coins from ${targetName}`}
        className={`${BUTTON_BASE} mf-pair-action-coins border-yellow-400/30 bg-yellow-400/10 text-yellow-200 hover:border-yellow-400/50 hover:bg-yellow-400/20`}
      >
        <span aria-hidden="true" className="mf-pair-action-icon">🪙</span>
        <span>Request Coins</span>
      </button>

      <button
        type="button"
        onClick={() => openChallengeHub(targetUserId, targetName)}
        aria-label={`Open shared challenge hub with ${targetName}`}
        title={`Challenge ${targetName}`}
        className={`${BUTTON_BASE} mf-pair-action-challenge border-indigo-400/30 bg-indigo-400/10 text-indigo-200 hover:border-indigo-400/50 hover:bg-indigo-400/20`}
      >
        <span aria-hidden="true" className="mf-pair-action-icon">⚔️</span>
        <span>Challenge</span>
      </button>

      {coinDialogOpen && (
        <div
          className="fixed inset-0 z-[85] flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !coinBusy) setCoinDialogOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Request coins from ${targetName}`}
            className="mf-celebrate-pop mf-reaction-coin-dialog w-full max-w-sm rounded-2xl border border-yellow-400/25 bg-[#111827] p-4 text-left text-white shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-white">Request Coins</div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-mute">
                  Ask {targetName} for coins. They can send them with one tap.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCoinDialogOpen(false)}
                disabled={coinBusy}
                className="mf-reaction-toast-close rounded-lg p-1 text-mute transition hover:bg-white/10 hover:text-white disabled:opacity-50"
                aria-label="Close coin request"
              >
                ✕
              </button>
            </div>

            <form
              className="mt-3 grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                void submitCoinRequest();
              }}
            >
              <div>
                <label htmlFor="coin-request-amount" className="text-[11px] font-semibold text-slate-200">
                  Amount
                </label>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {[10, 25, 50, 100].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setCoinAmount(String(preset));
                        setCoinError(null);
                      }}
                      className={`min-h-8 rounded-full border px-3 text-xs font-semibold tabular-nums transition active:scale-95 ${
                        Number(coinAmount) === preset
                          ? "border-yellow-400/50 bg-yellow-400/20 text-yellow-100"
                          : "border-white/10 bg-surface text-slate-200 hover:border-yellow-400/30"
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <input
                  id="coin-request-amount"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={1000000}
                  step={1}
                  value={coinAmount}
                  onChange={(event) => {
                    setCoinAmount(event.target.value);
                    setCoinError(null);
                  }}
                  className="mt-2 w-full rounded-xl border border-white/10 bg-surface px-3 py-2 text-sm font-semibold tabular-nums text-white outline-none transition focus:border-yellow-400/50"
                  placeholder="Custom amount"
                />
              </div>

              <div>
                <label htmlFor="coin-request-note" className="text-[11px] font-semibold text-slate-200">
                  Short note <span className="font-normal text-mute">(optional)</span>
                </label>
                <input
                  id="coin-request-note"
                  type="text"
                  maxLength={140}
                  value={coinNote}
                  onChange={(event) => setCoinNote(event.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-white/10 bg-surface px-3 py-2 text-xs text-white outline-none transition focus:border-yellow-400/50"
                  placeholder="What do you need coins for?"
                />
              </div>

              {coinError && (
                <p className="rounded-lg border border-bad/30 bg-bad/10 px-2.5 py-2 text-[11px] leading-relaxed text-bad">
                  {coinError}
                </p>
              )}

              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCoinDialogOpen(false)}
                  disabled={coinBusy}
                  className="btn-ghost !px-3 !py-1.5 text-xs disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={coinBusy}
                  className="btn !px-3 !py-1.5 text-xs disabled:opacity-60"
                >
                  {coinBusy ? "Sending…" : "Send Request"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
