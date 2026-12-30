"use client";

import { useEffect, useId, useState } from "react";
import { clearDeadlineRedline, setDeadlineRedline } from "@/lib/automotiveFx";
import { elapsedSecondsSince, formatElapsedClock } from "@/lib/rewardsPolicy";
import { IgnitionRing, useIgnition } from "@/components/IgnitionButton";
import { EngineTempGauge } from "@/components/MechSuite";

export default function RewardTimerButton({
  startedAt,
  pausedAt,
  estimatedMinutes,
  onStart,
  onFinish,
  onPause,
  onResume,
  disabled = false,
  compact = false,
}: {
  startedAt: string | null | undefined;
  pausedAt?: string | null;
  estimatedMinutes: number;
  onStart: () => void;
  onFinish: () => void;
  onPause?: () => void;
  onResume?: () => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  const deadlineId = useId();
  const { igniting, ignite } = useIgnition(820);
  const startedMs = startedAt ? Date.parse(startedAt) : NaN;
  const running = Number.isFinite(startedMs);
  const pausedMs = pausedAt ? Date.parse(pausedAt) : NaN;
  const paused = running && Number.isFinite(pausedMs) && pausedMs >= startedMs;

  useEffect(() => {
    if (!running || paused) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running, paused, startedAt]);

  const elapsed = running ? elapsedSecondsSince(startedAt, paused ? pausedMs : now) : 0;
  const totalSeconds = Math.max(1, estimatedMinutes) * 60;
  const overtime = running && estimatedMinutes > 0 && elapsed > totalSeconds;
  const redline = running && estimatedMinutes > 0 && elapsed >= totalSeconds * 0.85;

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
          data-mf-ignite-start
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
      {overtime && <EngineTempGauge ratio={elapsed / totalSeconds} />}
      <span
        className={`rounded-md border border-accent/25 bg-accent/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accentLight tabular-nums ${
          redline ? "mf-redline-timer" : ""
        }`}
        title={
          paused
            ? "Timer paused"
            : overtime
            ? "Overtime — engine temperature rising"
            : redline
            ? "Approaching estimated deadline"
            : undefined
        }
      >
        ⏱ {formatElapsedClock(elapsed)}
      </span>
      {onPause && onResume && (
        <button
          type="button"
          disabled={disabled}
          onClick={(e) => {
            e.stopPropagation();
            if (paused) onResume();
            else onPause();
          }}
          className={`inline-flex items-center gap-1 rounded-lg border border-warn/35 bg-warn/10 font-medium text-warn transition hover:bg-warn/20 disabled:cursor-not-allowed disabled:opacity-40 ${sizeClass}`}
          aria-label={paused ? "Resume subtask timer" : "Pause subtask timer"}
          title={paused ? "Resume subtask timer" : "Pause subtask timer"}
        >
          {paused ? "▶ Resume" : "⏸ Pause"}
        </button>
      )}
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
