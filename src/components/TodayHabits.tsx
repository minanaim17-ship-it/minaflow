"use client";

import { useState } from "react";
import Link from "next/link";
import { supabaseBrowser } from "@/lib/supabase/client";
import { triggerSoloCompletionAvatar } from "@/lib/avatarEvents";
import { FlameIcon, CheckIcon, ArrowRightIcon } from "@/components/Icons";
import { ConveyorStrip } from "@/components/MechSuite";

type Habit = {
  id: string;
  name: string;
  frequency: "daily" | "weekly";
};

export default function TodayHabits({
  initialHabits,
  initialCompletedIds,
  todayStr,
}: {
  initialHabits: Habit[];
  initialCompletedIds: string[];
  todayStr: string;
}) {
  const [completedIds, setCompletedIds] = useState<string[]>(initialCompletedIds);
  const [habits] = useState<Habit[]>(initialHabits);

  async function toggleHabit(habitId: string) {
    const sb = supabaseBrowser();
    const isCompleted = completedIds.includes(habitId);

    if (isCompleted) {
      setCompletedIds((prev) => prev.filter((id) => id !== habitId));
      await sb.from("habit_logs").delete().match({ habit_id: habitId, day: todayStr });
    } else {
      setCompletedIds((prev) => [...prev, habitId]);
      const { error } = await sb.from("habit_logs").insert({ habit_id: habitId, day: todayStr });
      if (!error) triggerSoloCompletionAvatar("habit");
    }
  }

  if (habits.length === 0) {
    return null;
  }

  const completedCount = completedIds.length;
  const totalCount = habits.length;

  return (
    <section className="card space-y-4">
      <div className="flex items-center justify-between border-b border-white/5 pb-3">
        <div className="flex items-center gap-2">
          <FlameIcon className="h-4 w-4 text-warn" />
          <h2 className="text-sm font-semibold text-white">Today's Habits</h2>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-mute font-medium">
            {completedCount}/{totalCount} completed
          </span>
          <Link
            href="/habits"
            className="text-xs font-medium text-accentLight hover:underline flex items-center gap-1"
          >
            <span>Tracker & Chart</span>
            <ArrowRightIcon className="h-3 w-3" />
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {habits.map((h) => {
          const isDone = completedIds.includes(h.id);
          return (
            <div
              key={h.id}
              onClick={() => toggleHabit(h.id)}
              className={`flex items-center gap-3 rounded-xl border p-3 cursor-pointer transition-all duration-200 ${
                isDone
                  ? "border-accent/40 bg-accent/10"
                  : "border-white/5 bg-surface/60 hover:border-white/15 hover:bg-surface"
              }`}
            >
              <button
                type="button"
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-all ${
                  isDone
                    ? "bg-gradient-to-tr from-accent to-purple-500 text-white shadow-glow"
                    : "border border-white/20 bg-card hover:border-accent"
                }`}
                aria-label={`Toggle habit ${h.name}`}
              >
                {isDone && <CheckIcon className="h-3.5 w-3.5" />}
              </button>
              <div className="flex-1 min-w-0">
                <p
                  className={`text-sm font-medium truncate transition ${
                    isDone ? "text-mute line-through" : "text-slate-100"
                  }`}
                >
                  {h.name}
                </p>
                <p className="text-[10px] text-mute capitalize">{h.frequency}</p>
                <ConveyorStrip done={isDone} className="mf-conveyor-habit" />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
