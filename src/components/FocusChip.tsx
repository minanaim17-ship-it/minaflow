"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { formatClock, loadState, subscribe, type StudyState } from "@/lib/study";
import { stopAlarm, usePomodoroAlarm } from "@/lib/alarm";
import { StopIcon } from "@/components/Icons";

const MODE_LABELS: Record<string, string> = {
  focus:       "Focus",
  short_break: "Break",
  long_break:  "Long Break",
};

export default function FocusChip() {
  const pathname = usePathname();
  const [state, setState] = useState<StudyState | null>(null);
  const alarm = usePomodoroAlarm();

  useEffect(() => {
    const read = () => {
      try { setState(loadState()); } catch { /* localStorage unavailable */ }
    };
    read();
    return subscribe(read);
  }, []);

  // Show a dismiss button on other pages while the alarm is ringing.
  if (alarm.isAlarmRinging && pathname !== "/study") {
    return (
      <button
        type="button"
        onClick={stopAlarm}
        className="mf-alarm-pulse fixed bottom-[4.75rem] left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-warn/50 bg-card px-4 py-2.5 text-sm font-semibold text-warn shadow-cardHover transition hover:border-warn active:scale-95 md:bottom-6"
      >
        <span className="h-2 w-2 animate-pulse rounded-full bg-warn" />
        <StopIcon className="h-3.5 w-3.5" />
        <span>Stop Alarm</span>
      </button>
    );
  }

  // Don't render on /study itself, or when idle, or before state loads
  if (!state || state.timer?.status === "idle" || pathname === "/study") return null;

  const subject = (state.subjects ?? []).find((s) => s?.id === state.timer.subjectId);
  const label = MODE_LABELS[state.timer?.mode ?? "focus"] ?? "Timer";
  const remaining = Number.isFinite(state.timer?.remaining) ? state.timer.remaining : 0;

  return (
    <Link
      href="/study"
      data-mf-coin-source="focus-chip"
      className="fixed bottom-[4.75rem] left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full border border-accent/40 bg-card px-4 py-2 text-sm shadow-glow md:bottom-6"
    >
      <span
        className={`h-2 w-2 rounded-full ${
          state.timer.status === "running" ? "animate-pulse bg-accentLight" : "bg-warn"
        }`}
      />
      <span className="font-medium text-white">{label}</span>
      <span className="font-mono text-accentLight">{formatClock(remaining)}</span>
      {subject?.name && (
        <span className="max-w-[8rem] truncate text-xs text-mute">{subject.name}</span>
      )}
    </Link>
  );
}
