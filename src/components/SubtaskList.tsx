"use client";

import { CheckIcon } from "@/components/Icons";
import ProtectedText from "@/components/ProtectedText";

export type Subtask = { id?: string; title: string; done: boolean };

export default function SubtaskList({
  subtasks,
  onToggle,
  className = "",
}: {
  subtasks: Subtask[];
  onToggle: (sub: Subtask, index: number) => void;
  className?: string;
}) {
  if (!subtasks.length) return null;

  return (
    <div className={`mt-2 space-y-1 border-t border-white/5 pt-2 ${className}`}>
      {subtasks.map((sub, idx) => (
        <div key={sub.id ?? idx} className="flex items-center gap-2 group/sub">
          <button
            type="button"
            role="checkbox"
            aria-checked={sub.done}
            aria-label={`Toggle subtask: ${sub.title}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggle(sub, idx);
            }}
            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-all ${
              sub.done
                ? "border-accent bg-accent text-white"
                : "border-white/20 bg-surface hover:border-accent"
            }`}
          >
            {sub.done && <CheckIcon className="h-2.5 w-2.5" />}
          </button>
          <span
            className={`text-xs transition ${
              sub.done ? "line-through text-mute" : "text-slate-300"
            }`}
          >
            <ProtectedText text={sub.title} />
          </span>
        </div>
      ))}
    </div>
  );
}
