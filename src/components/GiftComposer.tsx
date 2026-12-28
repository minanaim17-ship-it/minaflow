"use client";

import { useState } from "react";
import { useGamification } from "@/lib/gamification";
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

  const balance = Math.max(0, state.points);
  const numeric = Math.floor(Number(amount));
  const hasAmount = Number.isFinite(numeric) && numeric > 0;
  const overBalance = hasAmount && numeric > balance;
  const canSend = hasAmount && !overBalance && !busy;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setNotice(null);
    if (!hasAmount) {
      setError("Enter a gift amount of at least 1.");
      return;
    }
    if (numeric > balance) {
      setError(`You only have ${balance} ${state.currencyEmoji} available.`);
      return;
    }
    setBusy(true);
    const res = await sendGift({
      receiverId,
      amount: numeric,
      message,
    });
    setBusy(false);
    if (res.error || !res.data) {
      setError(res.error ?? "Could not send gift.");
      return;
    }
    setNotice(`Sent ${numeric} ${res.data.currencyEmoji} to ${receiverName}!`);
    setAmount("1");
    setMessage("");
    onSent?.();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-mute">
          Available:{" "}
          <span className="font-semibold text-accentLight">
            {state.currencyEmoji} {balance}
          </span>
        </span>
        {QUICK_AMOUNTS.map((value) => {
          const disabled = busy || value > balance;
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
              disabled={disabled}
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
          max={Math.max(1, balance)}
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

      {overBalance && (
        <div className="rounded-lg border border-bad/30 bg-bad/10 px-2.5 py-1.5 text-[11px] text-bad">
          You only have {balance} {state.currencyEmoji} available.
        </div>
      )}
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
          🎁 {busy ? "Sending…" : `Send ${hasAmount ? `${state.currencyEmoji} ${numeric}` : "Gift"}`}
        </button>
        <span className="text-[11px] text-mute">
          {receiverName} receives it in your currency {state.currencyEmoji}.
        </span>
      </div>
    </form>
  );
}
