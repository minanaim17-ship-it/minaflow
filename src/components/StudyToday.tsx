"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { focusMinutesOn, loadState, subscribe } from "@/lib/study";
import { ArrowRightIcon, ClockIcon } from "@/components/Icons";

export default function StudyToday() {
  const [mins, setMins] = useState(0);
  const [running, setRunning] = useState(false);
  const [sessions, setSessions] = useState(0);

  useEffect(() => {
    const read = () => {
      try {
        const state = loadState();
        const today = new Date().toLocaleDateString("en-CA");
        setMins(focusMinutesOn(state));
        setRunning(state.timer?.status === "running" && state.timer?.mode === "focus");
        // Guard startedAt access — loadState already sanitises, but be safe
        setSessions(
          (state.sessions ?? []).filter(
            (s) =>
              s?.kind === "focus" &&
              typeof s?.startedAt === "string" &&
              s.startedAt.slice(0, 10) === today
          ).length
        );
      } catch {
        // localStorage unavailable or corrupt — show zeroed state, never crash
      }
    };
    read();
    return subscribe(read);
  }, []);

  return (
    <Link
      href="/study"
      className="card card-hover flex items-center justify-between border-l-4 border-l-accent"
    >
      <div>
        <div className="flex items-center gap-2">
          <div className="text-xs font-medium uppercase tracking-wider text-mute">
            Pomodoro Today
          </div>
          {running && (
            <span className="inline-flex items-center gap-1 rounded-full bg-accent/20 px-2 py-0.5 text-[10px] font-medium text-accentLight animate-pulse">
              <span className="h-1.5 w-1.5 rounded-full bg-accentLight" />
              Running
            </span>
          )}
        </div>
        <div className="mt-1 text-3xl font-bold text-white">
          {mins}
          <span className="ml-1 text-sm font-medium text-mute">min</span>
        </div>
        <div className="mt-0.5 text-xs text-mute">
          {running
            ? "Focus session in progress"
            : sessions > 0
            ? `${sessions} session${sessions > 1 ? "s" : ""} completed today`
            : "Start a Pomodoro session"}
        </div>
      </div>
      <div className="flex items-center gap-2 text-accentLight">
        <ClockIcon className="h-6 w-6" />
        <ArrowRightIcon className="h-4 w-4" />
      </div>
    </Link>
  );
}
