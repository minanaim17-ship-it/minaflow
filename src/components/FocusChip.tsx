"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  formatClock,
  loadState,
  pauseTimer,
  skipTimer,
  startTimer,
  subscribe,
  type StudyState,
} from "@/lib/study";
import { stopAlarm, usePomodoroAlarm } from "@/lib/alarm";
import {
  TASK_TIMING_CHANGE_EVENT,
  getActiveTaskTimings,
  type ActiveTaskTiming,
} from "@/lib/taskTiming";
import { formatElapsedClock } from "@/lib/rewardsPolicy";
import { StopIcon } from "@/components/Icons";

const MODE_LABELS: Record<string, string> = {
  focus: "Focus",
  short_break: "Break",
  long_break: "Long Break",
};

function readTaskTimers(): ActiveTaskTiming[] {
  try {
    return getActiveTaskTimings();
  } catch {
    return [];
  }
}

export default function FocusChip() {
  const pathname = usePathname();
  const router = useRouter();
  const [state, setState] = useState<StudyState | null>(null);
  const [taskTimers, setTaskTimers] = useState<ActiveTaskTiming[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const alarm = usePomodoroAlarm();
  const hasTaskTimers = taskTimers.length > 0;

  useEffect(() => {
    const read = () => {
      try {
        setState(loadState());
      } catch {
        /* localStorage unavailable */
      }
    };
    read();
    return subscribe(read);
  }, []);

  useEffect(() => {
    const refresh = () => {
      setTaskTimers(readTaskTimers());
      setNow(Date.now());
    };
    refresh();
    window.addEventListener(TASK_TIMING_CHANGE_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(TASK_TIMING_CHANGE_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  useEffect(() => {
    if (!hasTaskTimers) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasTaskTimers]);

  const studyTimer = state?.timer ?? null;
  const studyActive = Boolean(
    state && studyTimer && studyTimer.status !== "idle" && pathname !== "/study"
  );
  const studyRunning = studyActive && studyTimer?.status === "running";
  const taskEligible = pathname !== "/tasks";
  const activeTask = taskEligible ? taskTimers[0] ?? null : null;
  const showStudy = studyActive && (studyRunning || !activeTask);
  const showTask = !showStudy && Boolean(activeTask);
  const isStudy = showStudy;

  const activeKey = isStudy
    ? `study:${studyTimer?.mode ?? ""}:${studyTimer?.status ?? ""}`
    : activeTask
    ? `${activeTask.kind}:${activeTask.id}:${activeTask.pausedAt ?? ""}`
    : "";

  useEffect(() => {
    setPinned(false);
    setFocused(false);
    setHovered(false);
  }, [activeKey, pathname]);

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

  if ((!showStudy && !showTask) || !state) return null;

  const expanded = pinned || hovered || focused;
  const timer = state.timer;
  const subject = (state.subjects ?? []).find((s) => s?.id === timer.subjectId);
  const modeLabel = MODE_LABELS[timer.mode ?? "focus"] ?? "Timer";
  const remaining = Number.isFinite(timer.remaining) ? timer.remaining : 0;
  const taskStartedMs = activeTask ? Date.parse(activeTask.startedAt) : NaN;
  const taskPausedMs = activeTask?.pausedAt ? Date.parse(activeTask.pausedAt) : NaN;
  const taskPaused =
    Boolean(activeTask) &&
    Number.isFinite(taskStartedMs) &&
    Number.isFinite(taskPausedMs) &&
    taskPausedMs >= taskStartedMs;
  const running = isStudy ? timer.status === "running" : !taskPaused;
  const taskElapsed = activeTask
    ? Math.max(
        0,
        Math.floor(
          ((taskPaused ? taskPausedMs : now) - Date.parse(activeTask.startedAt)) / 1000
        )
      )
    : 0;
  const clock = isStudy ? formatClock(remaining) : formatElapsedClock(taskElapsed);
  const meta = isStudy
    ? `${modeLabel}${timer.status === "paused" ? " paused" : ""}${
        subject?.name ? ` · ${subject.name}` : ""
      }`
    : activeTask?.kind === "subtask"
    ? `Subtask timer${taskPaused ? " paused" : ""}`
    : `Task timer${taskPaused ? " paused" : ""}`;
  const ariaLabel = isStudy
    ? `${modeLabel} timer ${clock}`
    : `${activeTask?.kind === "subtask" ? "Subtask" : "Task"} timer ${clock}`;

  function togglePinned() {
    setPinned((value) => !value);
  }

  function handlePause() {
    pauseTimer();
    setPinned(false);
  }

  function handleFinish() {
    if (isStudy) {
      skipTimer();
    } else if (activeTask) {
      router.push(`/tasks?finish=${activeTask.kind}:${activeTask.id}`);
    }
    setPinned(false);
    setHovered(false);
    setFocused(false);
  }

  return (
    <div
      className={`mf-island !mt-0 ${expanded ? "is-expanded" : ""} ${
        isStudy ? "is-study" : "is-task"
      }`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <button
        type="button"
        className="mf-island-main"
        onClick={togglePinned}
        aria-expanded={expanded}
        aria-label={ariaLabel}
      >
        <span
          className={`mf-island-dot ${running ? "is-running" : "is-paused"}`}
          aria-hidden="true"
        />
        <span className="mf-island-time">⏱ {clock}</span>
        <span className="mf-island-meta">{meta}</span>
      </button>

      <div className="mf-island-actions">
        {isStudy && timer.status === "running" && (
          <button type="button" className="mf-island-btn" onClick={handlePause}>
            Pause
          </button>
        )}
        {isStudy && timer.status !== "running" && (
          <button
            type="button"
            className="mf-island-btn"
            onClick={() => {
              void startTimer();
              setPinned(false);
            }}
          >
            Resume
          </button>
        )}
        <button type="button" className="mf-island-btn is-finish" onClick={handleFinish}>
          Finish
        </button>
        <Link
          href={isStudy ? "/study" : "/tasks"}
          className="mf-island-btn is-link"
          onClick={() => {
            setPinned(false);
            setFocused(false);
          }}
        >
          Go to Timer
        </Link>
      </div>
    </div>
  );
}
