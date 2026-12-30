"use client";

import { CheckIcon } from "@/components/Icons";
import ProtectedText from "@/components/ProtectedText";
import RewardTimerButton from "@/components/RewardTimerButton";
import { getSubtaskEstimatedMinutes } from "@/lib/rewardsPolicy";
import { ConveyorStrip } from "@/components/MechSuite";

export type Subtask = {
  id?: string;
  title: string;
  done: boolean;
  estimated_minutes?: number | null;
  timer_started_at?: string | null;
  timer_paused_at?: string | null;
  actual_minutes?: number | null;
};

export default function SubtaskList({
  subtasks,
  onToggle,
  onStartTimer,
  onFinishTimer,
  onPauseTimer,
  onResumeTimer,
  className = "",
}: {
  subtasks: Subtask[];
  onToggle: (sub: Subtask, index: number) => void;
  onStartTimer?: (sub: Subtask, index: number) => void;
  onFinishTimer?: (sub: Subtask, index: number) => void;
  onPauseTimer?: (sub: Subtask, index: number) => void;
  onResumeTimer?: (sub: Subtask, index: number) => void;
  className?: string;
}) {
  if (!subtasks.length) return null;

  return (
    <div className={`mt-2 space-y-1 border-t border-white/5 pt-2 ${className}`}>
      {subtasks.map((sub, idx) => (
        <div key={sub.id ?? idx} className="mf-subtask-item" data-mf-stamp>
        <div className="flex items-center gap-2 group/sub">
          <button
            type="button"
            role="checkbox"
            aria-checked={sub.done}
            aria-label={`Toggle subtask: ${sub.title}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggle(sub, idx);
            }}
            className={`mf-check-box flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-all ${
              sub.done
                ? "is-checked border-accent bg-accent text-white"
                : "border-white/20 bg-surface hover:border-accent"
            }`}
          >
            {sub.done && <CheckIcon className="mf-check-mark h-2.5 w-2.5" />}
          </button>
          <span
            className={`min-w-0 flex-1 text-xs transition ${
              sub.done ? "line-through text-mute" : "text-slate-300"
            }`}
          >
            <ProtectedText text={sub.title} />
          </span>
          {onStartTimer && onFinishTimer && (
            <RewardTimerButton
              compact
              startedAt={sub.timer_started_at}
              pausedAt={sub.timer_paused_at}
              estimatedMinutes={getSubtaskEstimatedMinutes(sub.estimated_minutes)}
              disabled={Boolean(sub.done || !sub.id)}
              onStart={() => onStartTimer(sub, idx)}
              onFinish={() => onFinishTimer(sub, idx)}
              onPause={onPauseTimer ? () => onPauseTimer(sub, idx) : undefined}
              onResume={onResumeTimer ? () => onResumeTimer(sub, idx) : undefined}
            />
          )}
        </div>
        <ConveyorStrip done={sub.done} className="mf-conveyor-sub" />
        </div>
      ))}
    </div>
  );
}
