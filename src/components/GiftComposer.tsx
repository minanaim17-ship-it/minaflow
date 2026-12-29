"use client";

import { useState } from "react";
import Odometer from "@/components/Odometer";
import { useGamification } from "@/lib/gamification";
import { buildGiftPreview } from "@/lib/rewardsPolicy";
import { sendGift } from "@/lib/social";

const QUICK_AMOUNTS = [1, 5, 10];

export default function GiftComposer({
  receiverId,
  receiverName,
  onSent,
  compact = false,
}: {
  receiverId: string;
  receiverName: string;
  onSent?: () => void;
  compact?: boolean;
}) {
  const state = useGamification();
  const [amount, setAmount] = useState("1");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const numeric = Math.floor(Number(amount));
  const hasAmount = Number.isFinite(numeric) && numeric > 0;
  const preview = buildGiftPreview(hasAmount ? numeric : 0, state.points);
  const canSend = hasAmount && preview.canAfford && !busy;
  const insufficient = hasAmount && !preview.canAfford;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setNotice(null);
    if (!hasAmount) {
      setError("Enter a gift amount of at least 1.");
      return;
    }
    if (!preview.canAfford) {
      setError(
        `Not enough coins. You need ${preview.totalDeducted} coins to cover the fee.`
      );
      return;
    }
    setBusy(true);
    const res = await sendGift({
      receiverId,
      receiverName,
      amount: numeric,
      message,
    });
    setBusy(false);
    if (res.error || !res.data) {
      setError(res.error ?? "Could not send gift.");
      return;
    }
    const sentFee = res.data.fee;
    setNotice(
      receiverName
        ? `Sent ${numeric} coins to ${receiverName}! Fee deducted from you: ${sentFee} coins`
        : `Sent ${numeric} coins! Fee deducted from you: ${sentFee} coins`
    );
    setAmount("1");
    setMessage("");
    onSent?.();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-mute">
          Your balance:{" "}
          <span className="inline-flex items-center gap-1 font-semibold text-accentLight">
            {state.currencyEmoji} <Odometer value={state.points} />
          </span>
        </span>
        {QUICK_AMOUNTS.map((value) => {
          const active = amount === String(value);
          return (
            <button
              key={value}
              type="button"
              onClick={() => {
                setAmount(String(value));
                setError(null);
                setNotice(null);
              }}
              disabled={busy}
              className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 ${
                active
                  ? "border-accent/50 bg-accent/20 text-white"
                  : "border-white/10 bg-surface text-slate-200 hover:border-accent/40 hover:bg-surfaceHover"
              }`}
            >
              +{value}
            </button>
          );
        })}
        <input
          type="number"
          min={1}
          max={1000000}
          step={1}
          value={amount}
          onChange={(e) => {
            setAmount(e.target.value);
            setError(null);
            setNotice(null);
          }}
          aria-label="Custom gift amount"
          placeholder="Custom"
          className="input !w-24 !px-2.5 !py-1.5 text-center text-xs"
          disabled={busy}
        />
      </div>

      {hasAmount && (
        <div className="rounded-lg border border-white/10 bg-surface/70 px-3 py-2 text-[11px] leading-relaxed">
          <div className="flex items-center justify-between gap-2">
            <span className="text-mute">Friend receives:</span>
            <span className="inline-flex items-center gap-1 font-medium text-slate-100">
              <Odometer value={numeric} /> coins
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-white/5 pt-1 mt-1">
            <span className="font-semibold text-slate-200">Fee deducted from you:</span>
            <span className="inline-flex items-center gap-1 font-semibold text-accentLight">
              <Odometer value={preview.fee} /> coins
            </span>
          </div>
        </div>
      )}

      {insufficient && !error && (
        <div className="rounded-lg border border-bad/30 bg-bad/10 px-2.5 py-1.5 text-[11px] text-bad">
          Not enough coins. You need{" "}
          <Odometer value={preview.totalDeducted} /> coins to cover the fee; your balance is{" "}
          <Odometer value={state.points} />.
        </div>
      )}

      <input
        type="text"
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        maxLength={200}
        placeholder={compact ? "Short note (optional)" : "Add a short note (optional)"}
        aria-label="Gift message"
        className="input !py-2 text-xs"
        disabled={busy}
      />

      {error && (
        <div className="rounded-lg border border-bad/30 bg-bad/10 px-2.5 py-1.5 text-[11px] text-bad">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-ok/25 bg-ok/10 px-2.5 py-1.5 text-[11px] text-ok">
          {notice}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className="btn !px-3 !py-1.5 text-xs" disabled={!canSend}>
          🎁 {busy ? "Sending…" : `Send ${hasAmount ? `${numeric} coins` : "Gift"}`}
        </button>
        <span className="text-[11px] text-mute">
          {receiverName} receives {hasAmount ? `${numeric} coins` : "the gift"}; the fee is deducted from your balance.
        </span>
      </div>
    </form>
  );
}
