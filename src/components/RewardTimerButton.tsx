"use client";

import { useEffect, useId, useState } from "react";
import { clearDeadlineRedline, setDeadlineRedline } from "@/lib/automotiveFx";
import { elapsedSecondsSince, formatElapsedClock } from "@/lib/rewardsPolicy";
import { IgnitionRing, useIgnition } from "@/components/IgnitionButton";

export default function RewardTimerButton({
  startedAt,
  estimatedMinutes,
  onStart,
  onFinish,
  disabled = false,
  compact = false,
}: {
  startedAt: string | null | undefined;
  estimatedMinutes: number;
  onStart: () => void;
  onFinish: () => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  const deadlineId = useId();
  const { igniting, ignite } = useIgnition(820);
  const running = Boolean(startedAt && Number.isFinite(Date.parse(startedAt)));

  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running, startedAt]);

  const elapsed = running ? elapsedSecondsSince(startedAt, now) : 0;
  const redline =
    running &&
    estimatedMinutes > 0 &&
    elapsed >= Math.max(1, estimatedMinutes) * 60 * 0.85;

  useEffect(() => {
    setDeadlineRedline(deadlineId, redline);
    return () => clearDeadlineRedline(deadlineId);
  }, [deadlineId, redline]);

  const sizeClass = compact ? "text-[10px] px-2 py-0.5" : "text-[11px] px-2 py-1";

  if (!running) {
    return (
      <div
        className="flex items-center gap-1"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          disabled={disabled}
          onClick={(e) => {
            e.stopPropagation();
            ignite();
            onStart();
          }}
          className={`mf-ignition-btn inline-flex items-center gap-1 rounded-lg border border-accent/30 bg-accent/10 font-medium text-accentLight transition hover:bg-accent/20 disabled:cursor-not-allowed disabled:opacity-40 ${
            igniting ? "is-igniting" : ""
          } ${sizeClass}`}
          aria-label={`Start timer, estimated ${estimatedMinutes} minutes`}
          title="Start Engine"
        >
          <IgnitionRing compact />
          <span>Start</span>
        </button>
        <span className="rounded-md border border-white/10 bg-surface px-1.5 py-0.5 text-[10px] font-medium text-mute">
          {estimatedMinutes}m
        </span>
      </div>
    );
  }

  return (
    <div
      className="flex items-center gap-1"
      onClick={(e) => e.stopPropagation()}
    >
      <span
        className={`rounded-md border border-accent/25 bg-accent/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accentLight tabular-nums ${
          redline ? "mf-redline-timer" : ""
        }`}
        title={redline ? "Approaching estimated deadline" : undefined}
      >
        ⏱ {formatElapsedClock(elapsed)}
      </span>
      <button
        type="button"
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          onFinish();
        }}
        className={`inline-flex items-center gap-1 rounded-lg border border-ok/35 bg-ok/15 font-medium text-ok transition hover:bg-ok/25 disabled:cursor-not-allowed disabled:opacity-40 ${sizeClass}`}
        aria-label="Finish timer and complete"
      >
        ■ Finish
      </button>
    </div>
  );
}
