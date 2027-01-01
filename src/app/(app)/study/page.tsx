"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  addSubject,
  clearSessions,
  deleteSession,
  focusMinutesOn,
  formatClock,
  loadState,
  pauseTimer,
  pullRemote,
  removeSubject,
  resetTimer,
  setDuration,
  setMode,
  setSubject,
  skipTimer,
  startTimer,
  subscribe,
  todayKey,
  type Mode,
  type Session,
  type StudyState,
} from "@/lib/study";
import {
  stopAlarm,
  unlockAlarmAudio,
  usePomodoroAlarm,
} from "@/lib/alarm";
import AlarmSettings from "@/components/AlarmSettings";
import { FocusMusicPanel } from "@/components/FocusMusicPanel";
import { MiniTimerButton } from "@/components/MiniTimer";
import { BellIcon, StopIcon, TrashIcon } from "@/components/Icons";
import { EngineeringCarTrack, PitTelemetry } from "@/components/EngineeringThemeUI";
import { GearLoader, SafetyFlipButton, TurboSpool } from "@/components/MechSuite";
import { IgnitionRing, useIgnition } from "@/components/IgnitionButton";
import { useEngineeringTheme } from "@/components/EngineeringThemeProvider";
import { showNoticeToast } from "@/lib/gamification";
import { getFocusRewardForMinutes, getFocusStreakUpdate } from "@/lib/rewardsPolicy";

// ─── Constants ────────────────────────────────────────────────────────────────

type TabId = "timer" | "stats" | "sessions";

const MODES: { id: Mode; labelEn: string }[] = [
  { id: "focus",       labelEn: "Focus" },
  { id: "short_break", labelEn: "Short Break" },
  { id: "long_break",  labelEn: "Long Break" },
];

const MODE_RING: Record<Mode, string> = {
  focus:       "#A78BFA",
  short_break: "#10B981",
  long_break:  "#06B6D4",
};

const BLOSSOM_MODE_RING: Record<Mode, string> = {
  focus:       "#9d1f58",
  short_break: "#1f6b55",
  long_break:  "#0e7490",
};

const TAB_LABELS: { id: TabId; label: string }[] = [
  { id: "timer",    label: "Timer" },
  { id: "stats",    label: "Stats" },
  { id: "sessions", label: "Sessions" },
];

// ─── Pure helpers (no hooks) ──────────────────────────────────────────────────

function safeTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "--:--";
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch { return "--:--"; }
}

function safeDate(iso: string): string {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "Unknown date";
    return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
  } catch { return "Unknown date"; }
}

function dayOf(startedAt: unknown): string {
  if (typeof startedAt !== "string" || !startedAt) return "";
  try { return startedAt.slice(0, 10); } catch { return ""; }
}

// ─── Sub-components (each has its own hooks at the very top) ──────────────────

function WeekBar({ state }: { state: StudyState }) {
  // ← only hook in this component, at the top
  const days = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (6 - i));
      const key = todayKey(d);
      return {
        key,
        label: d.toLocaleDateString("en-US", { weekday: "narrow" }),
        mins: focusMinutesOn(state, key),
        isToday: key === todayKey(),
      };
    });
  }, [state]);

  const max = Math.max(30, ...days.map((d) => d.mins));
  const totalWeek = days.reduce((s, d) => s + d.mins, 0);
  const avgWeek = Math.round(totalWeek / 7);

  return (
    <div className="space-y-3">
      <div className="flex items-end gap-1.5 h-24">
        {days.map((day) => (
          <div key={day.key} className="flex flex-1 flex-col items-center gap-1">
            <span className="text-[9px] font-mono text-mute">{day.mins > 0 ? day.mins : ""}</span>
            <div className="flex h-16 w-full items-end">
              <div
                className={`w-full rounded-t-lg transition-all duration-500 ${
                  day.isToday ? "bg-accent" : "bg-accent/40"
                }`}
                style={{ height: `${Math.max(4, (day.mins / max) * 100)}%` }}
                title={`${day.mins} min`}
              />
            </div>
            <span className={`text-[10px] font-medium ${day.isToday ? "text-accentLight" : "text-mute"}`}>
              {day.label}
            </span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl border border-white/5 bg-surface/60 p-2">
          <div className="text-[11px] text-mute">Week Total</div>
          <div className="text-lg font-bold text-white">
            {totalWeek}<span className="text-xs text-mute ml-0.5">m</span>
          </div>
        </div>
        <div className="rounded-xl border border-white/5 bg-surface/60 p-2">
          <div className="text-[11px] text-mute">Daily Avg</div>
          <div className="text-lg font-bold text-white">
            {avgWeek}<span className="text-xs text-mute ml-0.5">m</span>
          </div>
        </div>
        <div className="rounded-xl border border-white/5 bg-surface/60 p-2">
          <div className="text-[11px] text-mute">Active Days</div>
          <div className="text-lg font-bold text-white">
            {days.filter((d) => d.mins > 0).length}
            <span className="text-xs text-mute ml-0.5">/7</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function ProgressRing({
  progress,
  color,
  size = 208,
  children,
}: {
  progress: number;
  color: string;
  size?: number;
  children: React.ReactNode;
}) {
  // No hooks — pure geometry
  const r = (size - 16) / 2;
  const circ = 2 * Math.PI * r;
  const safePct = Number.isFinite(progress) ? Math.min(100, Math.max(0, progress)) : 0;
  const offset = circ * (1 - safePct / 100);
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg
        width={size}
        height={size}
        className="absolute inset-0"
        style={{ transform: "rotate(-90deg)" }}
      >
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--mf-ring-track, rgba(255,255,255,0.06))" strokeWidth={8} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={8}
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          className="mf-progress-ring transition-all duration-500 ease-out"
          style={{ filter: `drop-shadow(0 0 8px ${color}80)` }}
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">{children}</div>
    </div>
  );
}

const StudyPomodoroDial = memo(function StudyPomodoroDial({
  running,
  mode,
  endsAt,
  fallbackRemaining,
  plannedSecs,
  ringColor,
  modeLabel,
  subjectName,
}: {
  running: boolean;
  mode: Mode;
  endsAt: number | null;
  fallbackRemaining: number;
  plannedSecs: number;
  ringColor: string;
  modeLabel: string;
  subjectName: string;
}) {
  const [remaining, setRemaining] = useState(() =>
    Math.max(0, Math.ceil(fallbackRemaining))
  );
  const [visible, setVisible] = useState(() =>
    typeof document === "undefined" ? true : document.visibilityState !== "hidden"
  );
  const fallbackRef = useRef(fallbackRemaining);
  fallbackRef.current = fallbackRemaining;

  useEffect(() => {
    const sync = () => setVisible(document.visibilityState !== "hidden");
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  useEffect(() => {
    if (!running) {
      const next = Math.max(0, Math.ceil(fallbackRemaining));
      setRemaining((prev) => (prev === next ? prev : next));
    }
  }, [running, fallbackRemaining]);

  useEffect(() => {
    if (!running || !endsAt || !Number.isFinite(endsAt)) {
      const next = Math.max(0, Math.ceil(fallbackRef.current));
      setRemaining((prev) => (prev === next ? prev : next));
      return;
    }
    let stopped = false;
    const update = () => {
      if (stopped) return;
      const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      setRemaining((prev) => (prev === left ? prev : left));
    };
    update();
    if (!visible) {
      return () => {
        stopped = true;
      };
    }
    const id = window.setInterval(update, 1000);
    return () => {
      stopped = true;
      window.clearInterval(id);
    };
  }, [running, endsAt, visible, mode]);

  const progress =
    plannedSecs > 0
      ? Math.min(100, Math.round(((plannedSecs - remaining) / plannedSecs) * 100))
      : 0;

  return (
    <ProgressRing progress={progress} color={ringColor} size={212}>
      <div className="text-center px-2">
        <div className="font-mono text-5xl font-bold tabular-nums text-white leading-none">
          {formatClock(remaining)}
        </div>
        <div className="mt-2 text-xs font-medium" style={{ color: ringColor }}>
          {modeLabel}
        </div>
        <div className="mt-0.5 text-[11px] text-mute truncate max-w-[140px]">
          {subjectName}
        </div>
      </div>
    </ProgressRing>
  );
});

function studyUiSignature(state: StudyState): string {
  const planned = (Number(state.durations?.[state.timer.mode]) || 25) * 60;
  const remaining = Number.isFinite(state.timer.remaining)
    ? state.timer.remaining
    : planned;
  const progress =
    planned > 0
      ? Math.min(100, Math.round(((planned - remaining) / planned) * 100))
      : 0;
  return JSON.stringify({
    subjects: state.subjects,
    sessions: state.sessions,
    durations: state.durations,
    cumulativeFocusMinutes: state.cumulativeFocusMinutes,
    coinsAlreadyAwardedInStreak: state.coinsAlreadyAwardedInStreak,
    lastFourRoundBonus: state.lastFourRoundBonus,
    timer: { ...state.timer, remaining: 0 },
    progress,
  });
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function StudyPage() {
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // ALL hooks FIRST — before any conditional return. React error #310 is caused
  // by hooks that appear after an early return, changing the hook count between
  // renders. Every hook in this component must be unconditional.
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  const [state, setState] = useState<StudyState | null>(null);
  const [name, setName] = useState("");
  const [notify, setNotify] = useState<"unknown" | NotificationPermission>("unknown");
  const [tab, setTab] = useState<TabId>("timer");
  const [initError, setInitError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Session | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const { igniting, ignite } = useIgnition();
  const { theme } = useEngineeringTheme();
  const modeRing = theme === "mech_blossom" ? BLOSSOM_MODE_RING : MODE_RING;
  const [nosBoost, setNosBoost] = useState(false);
  const [nosKey, setNosKey] = useState(0);
  const nosTimerRef = useRef<number | null>(null);
  const alarm = usePomodoroAlarm();

  useEffect(
    () => () => {
      if (nosTimerRef.current) window.clearTimeout(nosTimerRef.current);
    },
    []
  );

  useEffect(() => {
    if (!confirmClear) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !clearing) setConfirmClear(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmClear, clearing]);

  useEffect(() => {
    if (!pendingDelete) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !deletingId) setPendingDelete(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingDelete, deletingId]);

  useEffect(() => {
    let lastSignature = "";
    try {
      const initial = loadState();
      lastSignature = studyUiSignature(initial);
      setState(initial);
    } catch (e) {
      setInitError(String(e));
    }
    void pullRemote();
    if (typeof Notification !== "undefined") {
      try { setNotify(Notification.permission); } catch { /* denied at API level */ }
    }
    return subscribe(() => {
      try {
        const next = loadState();
        const signature = studyUiSignature(next);
        if (signature === lastSignature) return;
        lastSignature = signature;
        setState(next);
      } catch { /* ignore mid-update errors */ }
    });
  }, []);

  // today is a stable string per calendar day — safe as a useMemo dep
  const today = todayKey();

  // todayFocus — depends on state (may be null on first render, produces [] safely)
  const todayFocus = useMemo(
    () =>
      (state?.sessions ?? []).filter(
        (s) => s?.kind === "focus" && dayOf(s.startedAt) === today
      ),
    [state, today]
  );

  // sessionsThisWeek — was incorrectly placed AFTER the early returns previously;
  // now lives here unconditionally. state?.sessions ?? [] keeps it safe when null.
  const sessionsThisWeek = useMemo(() => {
    const week = Array.from({ length: 7 }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - i);
      return todayKey(d);
    });
    return (state?.sessions ?? []).filter(
      (s) => s?.kind === "focus" && week.includes(dayOf(s.startedAt))
    );
  }, [state]);

  // ── All hooks are now above this line ──────────────────────────────────────

  // ── Error / loading guards (early returns are safe here — all hooks done) ──

  if (initError) {
    return (
      <div className="card flex flex-col items-center justify-center gap-3 py-16 text-center">
        <div className="text-2xl">⚠️</div>
        <p className="text-sm font-semibold text-bad">Could not load study data</p>
        <p className="text-xs text-mute max-w-xs">{initError}</p>
        <button
          className="btn mt-2 text-xs"
          onClick={() => {
            setInitError(null);
            try { setState(loadState()); } catch { setState(null); }
          }}
        >
          Retry
        </button>
      </div>
    );
  }

  if (!state) {
    return (
      <div className="space-y-4">
        <div className="card flex flex-col items-center justify-center py-20 gap-3">
          <GearLoader size={48} label="Loading Pomodoro" />
          <p className="text-sm text-mute">Loading Pomodoro...</p>
        </div>
      </div>
    );
  }

  // ── Derived values (state is non-null from here on) ───────────────────────

  const timer = state.timer;
  const subjects = state.subjects ?? [];
  const sessions = state.sessions ?? [];

  const subject = subjects.find((s) => s.id === timer.subjectId) ?? null;
  const plannedSecs = (Number(state.durations?.[timer.mode]) || 25) * 60;
  const remaining = Number.isFinite(timer.remaining) ? timer.remaining : plannedSecs;
  const progress =
    plannedSecs > 0
      ? Math.min(100, Math.round(((plannedSecs - remaining) / plannedSecs) * 100))
      : 0;
  const target = Number(subject?.target) > 0 ? subject!.target : 60;
  const ringColor = modeRing[timer.mode] ?? modeRing.focus;
  const modeLabel = MODES.find((m) => m.id === timer.mode)?.labelEn ?? "Focus";
  const carPassKey = `${timer.mode}|${state.sessions.length}|${timer.focusCount ?? 0}`;
  const minutes = focusMinutesOn(state, today);
  const cumulativeFocusMinutes = Math.max(0, Math.round(Number(state.cumulativeFocusMinutes) || 0));
  const coinsAlreadyAwardedInStreak = Math.max(
    0,
    Math.round(Number(state.coinsAlreadyAwardedInStreak) || 0)
  );
  const nextFocusDuration = Math.max(1, Number(state.durations?.focus) || 25);
  const nextSkipBonus =
    cumulativeFocusMinutes > 0
      ? getFocusStreakUpdate(
          cumulativeFocusMinutes,
          nextFocusDuration,
          coinsAlreadyAwardedInStreak
        ).delta
      : getFocusRewardForMinutes(nextFocusDuration);

  const allTimeFocusSessions = sessions.filter((s) => s?.kind === "focus");
  const allTimeFocusMinutes = Math.round(
    allTimeFocusSessions.reduce((a, s) => a + (Number(s.seconds) || 0), 0) / 60
  );

  function handleSkip() {
    if (timer.mode !== "focus") {
      setNosBoost(true);
      setNosKey((k) => k + 1);
      if (nosTimerRef.current) window.clearTimeout(nosTimerRef.current);
      nosTimerRef.current = window.setTimeout(() => {
        setNosBoost(false);
        nosTimerRef.current = null;
      }, 760);
    }
    skipTimer();
  }

  async function onAdd(e: React.FormEvent) {
    e.preventDefault();
    await addSubject(name);
    setName("");
  }

  async function enableNotify() {
    if (typeof Notification === "undefined") return;
    try {
      const perm = await Notification.requestPermission();
      setNotify(perm);
    } catch { /* permission API unavailable */ }
  }

  async function handleClearSessions() {
    if (clearing) return;
    setClearing(true);
    setClearError(null);
    const clearErr = await clearSessions();
    setClearing(false);
    if (clearErr) {
      setClearError(clearErr);
      return;
    }
    setConfirmClear(false);
    showNoticeToast("Pomodoro sessions cleared", "Focus stats reset to 0");
  }

  async function handleDeleteSession() {
    if (!pendingDelete || deletingId) return;
    setDeletingId(pendingDelete.id);
    setDeleteError(null);
    const deleteErr = await deleteSession(pendingDelete.id);
    setDeletingId(null);
    if (deleteErr) {
      setDeleteError(deleteErr);
      return;
    }
    setPendingDelete(null);
    showNoticeToast("Session deleted", "Focus stats updated");
  }

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="space-y-5">
      {/* Alarm ringing banner */}
      {alarm.isAlarmRinging && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warn/40 bg-warn/10 p-3 shadow-card sm:px-4">
          <div className="flex items-center gap-2.5 text-sm font-semibold text-warn">
            <BellIcon className="h-4 w-4 animate-pulse" />
            <span>Alarm ringing — loops until you stop it or return to the app</span>
          </div>
          <button
            type="button"
            onClick={stopAlarm}
            className="mf-alarm-pulse btn-danger px-3 py-2 text-xs"
          >
            <StopIcon className="h-3.5 w-3.5" />
            Stop Alarm
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-3">
            Pomodoro &amp; Study
            <span className="text-sm font-normal text-mute">مذاكرة</span>
          </h1>
          <p className="mt-0.5 text-xs text-mute">
            25-min focus · 5-min break · long break after 4 sessions. Timer runs in the background.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <MiniTimerButton />
          <SafetyFlipButton
            onConfirm={() => {
              setClearError(null);
              setConfirmClear(true);
            }}
            disabled={clearing}
            ariaLabel="Clear sessions"
            title="Clear sessions"
            coverLabel="Open safety cover for Clear Sessions"
            actionClassName="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-bad/25 bg-bad/5 px-3 py-2 text-xs font-medium text-bad transition hover:border-bad/40 hover:bg-bad/15 disabled:cursor-not-allowed disabled:opacity-50"
            className="shrink-0"
          >
            <TrashIcon className="h-3.5 w-3.5" />
            Clear Sessions
          </SafetyFlipButton>
        </div>
      </div>

      {/* Tabs */}
      <div
        className="mf-pill-tabs mf-pill-tabs-3 text-xs"
        role="tablist"
        aria-label="Pomodoro sections"
        style={
          { "--mf-pill-index": String(TAB_LABELS.findIndex((x) => x.id === tab)) } as React.CSSProperties
        }
      >
        <span className="mf-pill-indicator" aria-hidden="true" />
        {TAB_LABELS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`mf-pill-tab ${tab === t.id ? "is-active" : ""}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* ── TIMER TAB ──────────────────────────────────────────────────── */}
      {tab === "timer" && (
        <>
          <section
            className={`card space-y-5 mf-pomodoro-card ${nosBoost ? "is-nos-boost" : ""}`}
            data-mf-coin-source="pomodoro"
            data-mf-timer-card
          >
            {/* Mode selector */}
            <div className="flex rounded-xl border border-white/10 bg-surface p-1 text-xs">
              {MODES.map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => setMode(mode.id)}
                  className={`flex-1 rounded-lg py-2 font-semibold transition ${
                    timer.mode === mode.id ? "text-white" : "text-mute"
                  }`}
                  style={
                    timer.mode === mode.id
                      ? { backgroundColor: modeRing[mode.id] + "33", color: modeRing[mode.id] }
                      : {}
                  }
                >
                  {mode.labelEn}
                  <span className="mt-0.5 block font-mono text-[10px] opacity-70">
                    {state.durations?.[mode.id] ?? 25}m
                  </span>
                </button>
              ))}
            </div>

            <EngineeringCarTrack
              progress={progress}
              active={timer.status === "running"}
              modeLabel={modeLabel}
              passKey={carPassKey}
            />

            {/* Circular timer */}
            <div className="flex flex-col items-center gap-3 py-2">
              <StudyPomodoroDial
                running={timer.status === "running"}
                mode={timer.mode}
                endsAt={timer.endsAt}
                fallbackRemaining={remaining}
                plannedSecs={plannedSecs}
                ringColor={ringColor}
                modeLabel={modeLabel}
                subjectName={subject?.name ?? "Free study"}
              />

              <p className="text-xs text-mute text-center">
                {timer.status === "running"
                  ? "Timer runs even when you switch pages"
                  : timer.status === "paused"
                  ? "Paused — tap Start to continue"
                  : "Ready to focus"}
                {" · "}
                <span className="font-medium text-accentLight">
                  {(timer.focusCount ?? 0) % 4} / 4
                </span>
                {" before long break"}
              </p>

              {cumulativeFocusMinutes > 0 && (
                <p className="rounded-full border border-accent/25 bg-accent/10 px-3 py-1 text-[11px] font-medium text-accentLight">
                  Streak: {cumulativeFocusMinutes}m · Next skip bonus: +{nextSkipBonus} coins
                </p>
              )}

              {state.lastFourRoundBonus !== null && (
                <div className="rounded-full border border-warn/30 bg-warn/10 px-3 py-1 text-xs font-semibold text-warn">
                  4-Round Bonus! +{state.lastFourRoundBonus} coins 🎉
                </div>
              )}
            </div>

            <TurboSpool running={timer.status === "running"} mode={timer.mode} />

            {/* Controls */}
            <div className="grid grid-cols-3 gap-2">
              {timer.status === "running" ? (
                <button
                  type="button"
                  onClick={pauseTimer}
                  className="btn"
                  style={{ backgroundColor: ringColor + "30", color: ringColor }}
                >
                  Pause
                </button>
              ) : (
                <button
                  type="button"
                  data-mf-ignite-start
                  onClick={() => {
                    ignite();
                    void unlockAlarmAudio();
                    startTimer();
                  }}
                  className={`mf-ignition-btn btn shadow-glow ${igniting ? "is-igniting" : ""}`}
                  title="Start Engine"
                >
                  <IgnitionRing />
                  <span>Start</span>
                </button>
              )}
              <SafetyFlipButton
                onConfirm={resetTimer}
                ariaLabel="Reset timer"
                title="Reset timer"
                coverLabel="Open safety cover for Reset"
                fullWidth
                actionClassName="btn-secondary"
              >
                Reset
              </SafetyFlipButton>
              <SafetyFlipButton
                onConfirm={handleSkip}
                ariaLabel={timer.mode === "focus" ? "Skip focus session" : "Skip break"}
                title={timer.mode === "focus" ? "Skip focus session" : "Skip break"}
                coverLabel={
                  timer.mode === "focus"
                    ? "Open safety cover for Skip"
                    : "Open safety cover for Skip Break"
                }
                fullWidth
                actionClassName="btn-secondary"
              >
                {timer.mode === "focus" ? "Skip" : "Skip Break"}
              </SafetyFlipButton>
            </div>

            {/* Duration customization */}
            <div className="grid grid-cols-3 gap-2 text-xs">
              {MODES.map((mode) => (
                <label key={mode.id} className="space-y-1">
                  <span className="text-mute">{mode.labelEn}</span>
                  <input
                    className="input py-2 text-center font-mono"
                    inputMode="numeric"
                    value={state.durations?.[mode.id] ?? 25}
                    onChange={(e) => setDuration(mode.id, Number(e.target.value) || 1)}
                    aria-label={`${mode.labelEn} duration in minutes`}
                  />
                </label>
              ))}
            </div>

            {notify === "default" && (
              <button type="button" onClick={enableNotify} className="btn-secondary w-full text-xs">
                🔔 Enable session-end notifications
              </button>
            )}

            <PitTelemetry
              active={timer.status === "running"}
              progress={progress}
              mode={timer.mode}
            />
            <span
              key={nosKey}
              className={`mf-nos-sweep !mt-0 ${nosBoost ? "is-active" : ""}`}
              aria-hidden="true"
            />
          </section>

          <FocusMusicPanel scope="personal" className="mt-4" />

          {/* Alarm sound settings */}
          <AlarmSettings />

          {/* Quick stats */}
          <section className="grid grid-cols-3 gap-3">
            <div className="card text-center">
              <div className="text-[11px] text-mute mb-1">Today</div>
              <div className="text-2xl font-bold text-white">{minutes}</div>
              <div className="text-[11px] text-mute">min focus</div>
            </div>
            <div className="card text-center">
              <div className="text-[11px] text-mute mb-1">Sessions</div>
              <div className="text-2xl font-bold text-white">{todayFocus.length}</div>
              <div className="text-[11px] text-mute">today</div>
            </div>
            <div className="card text-center">
              <div className="text-[11px] text-mute mb-1">Subject goal</div>
              <div className="text-2xl font-bold text-white">
                {Math.min(100, Math.round((minutes / target) * 100))}%
              </div>
              <div className="text-[11px] text-mute">{target}m target</div>
            </div>
          </section>

          {/* Subject selector */}
          <section className="card space-y-3">
            <div>
              <h2 className="text-sm font-semibold text-white">Subject / Topic</h2>
              <p className="text-[11px] text-mute">Select before you start to track per-subject time</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSubject(null)}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                  !timer.subjectId
                    ? "border-accent bg-accent/20 text-white"
                    : "border-white/10 text-mute hover:border-white/20"
                }`}
              >
                Free study
              </button>
              {subjects.map((item) => (
                <span key={item.id} className="inline-flex items-center">
                  <button
                    type="button"
                    onClick={() => setSubject(item.id)}
                    className={`rounded-r-none rounded-l-full border px-3 py-1.5 text-xs font-medium transition ${
                      timer.subjectId === item.id
                        ? "border-accent bg-accent/20 text-white"
                        : "border-white/10 text-slate-200 hover:border-white/20"
                    }`}
                  >
                    <span
                      className="inline-block h-2 w-2 rounded-full mr-1.5"
                      style={{ background: item.color ?? "#8B5CF6" }}
                    />
                    {item.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeSubject(item.id)}
                    className="rounded-r-full rounded-l-none border border-l-0 border-white/10 px-2 py-1.5 text-xs text-mute hover:text-bad hover:border-bad/30 transition"
                    aria-label={`Remove ${item.name}`}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
            <form onSubmit={onAdd} className="flex gap-2">
              <input
                className="input"
                placeholder="New subject — e.g. Biology, Math, History"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <button className="btn shrink-0" disabled={!name.trim()}>
                Add
              </button>
            </form>
          </section>
        </>
      )}

      {/* ── STATS TAB ──────────────────────────────────────────────────── */}
      {tab === "stats" && (
        <section className="card space-y-5">
          <div>
            <h2 className="text-sm font-semibold text-white">Focus Statistics</h2>
            <p className="text-[11px] text-mute">Last 7 days of Pomodoro sessions</p>
          </div>

          <WeekBar state={state} />

          {subjects.length > 0 && (
            <div className="space-y-2 border-t border-white/5 pt-4">
              <h3 className="text-xs font-semibold text-slate-300">Per-Subject (last 7 days)</h3>
              {subjects.map((sub) => {
                const subMins = sessionsThisWeek
                  .filter((s) => s.subjectId === sub.id)
                  .reduce((acc, s) => acc + Math.round((Number(s.seconds) || 0) / 60), 0);
                const subTarget = Number(sub.target) > 0 ? sub.target : 60;
                const pct = Math.min(100, Math.round((subMins / subTarget) * 100));
                return (
                  <div key={sub.id} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: sub.color ?? "#8B5CF6" }}
                        />
                        <span className="text-slate-200 font-medium">{sub.name}</span>
                      </div>
                      <span className="font-mono text-mute">{subMins}m / {subTarget}m</span>
                    </div>
                    <div className="h-2 rounded-full bg-surface/80 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{ width: `${pct}%`, backgroundColor: sub.color ?? "#8B5CF6" }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 border-t border-white/5 pt-4 text-center">
            <div className="rounded-xl border border-white/5 bg-surface/50 p-3">
              <div className="text-[11px] text-mute">Total sessions</div>
              <div className="text-2xl font-bold text-white">{allTimeFocusSessions.length}</div>
              <div className="text-[11px] text-mute">all time</div>
            </div>
            <div className="rounded-xl border border-white/5 bg-surface/50 p-3">
              <div className="text-[11px] text-mute">Focus time</div>
              <div className="text-2xl font-bold text-white">{allTimeFocusMinutes}</div>
              <div className="text-[11px] text-mute">total minutes</div>
            </div>
          </div>
        </section>
      )}

      {/* ── SESSIONS TAB ───────────────────────────────────────────────── */}
      {tab === "sessions" && (
        <section className="card space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-white">Today's Sessions</h2>
            <p className="text-[11px] text-mute">Focus blocks completed today</p>
          </div>

          {todayFocus.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-center space-y-2">
              <div className="text-3xl">🍅</div>
              <p className="text-sm font-medium text-slate-300">No sessions yet today</p>
              <p className="text-xs text-mute">Start a focus timer to log your first session.</p>
              <button
                type="button"
                onClick={() => setTab("timer")}
                className="btn mt-2 py-1.5 px-4 text-xs shadow-glow"
              >
                Go to Timer
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {todayFocus.map((session) => {
                const durationMin = Math.max(1, Math.round((Number(session.seconds) || 60) / 60));
                return (
                  <div
                    key={session.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/5 bg-surface/60 px-3 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent/15 text-sm">
                        🍅
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-100">
                          {session.subjectName || "Free study"}
                        </p>
                        <p className="text-[11px] text-mute">{safeTime(session.startedAt)}</p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="font-mono text-xs font-semibold text-accentLight">
                        {durationMin}m
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteError(null);
                          setPendingDelete(session);
                        }}
                        disabled={deletingId !== null}
                        aria-label={`Delete ${session.subjectName || "Free study"} session at ${safeTime(session.startedAt)}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-mute transition hover:bg-bad/10 hover:text-bad active:bg-bad/15 active:text-bad focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bad/40 disabled:opacity-50"
                      >
                        <TrashIcon className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
              <div className="rounded-xl border border-accent/20 bg-accent/5 p-3 text-center">
                <span className="text-sm font-semibold text-accentLight">{minutes} min</span>
                <span className="text-xs text-mute ml-1">
                  total focus today · {todayFocus.length} pomodoro{todayFocus.length !== 1 ? "s" : ""}
                </span>
              </div>
            </div>
          )}

          {sessionsThisWeek.length > todayFocus.length && (
            <div className="space-y-2 border-t border-white/5 pt-3">
              <h3 className="text-xs font-semibold text-slate-300">This week</h3>
              {sessionsThisWeek
                .filter((s) => dayOf(s.startedAt) !== today)
                .slice(0, 10)
                .map((session) => {
                  const durationMin = Math.max(1, Math.round((Number(session.seconds) || 60) / 60));
                  return (
                    <div
                      key={session.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-white/5 bg-surface/40 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-slate-200">
                          {session.subjectName || "Free study"}
                        </p>
                        <p className="text-[11px] text-mute">{safeDate(session.startedAt)}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="font-mono text-xs text-mute">{durationMin}m</span>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteError(null);
                            setPendingDelete(session);
                          }}
                          disabled={deletingId !== null}
                          aria-label={`Delete ${session.subjectName || "Free study"} session on ${safeDate(session.startedAt)}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-mute transition hover:bg-bad/10 hover:text-bad active:bg-bad/15 active:text-bad focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bad/40 disabled:opacity-50"
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </section>
      )}

      {pendingDelete && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !deletingId) setPendingDelete(null);
          }}
          role="alertdialog"
          aria-modal="true"
          aria-label="Confirm delete session"
        >
          <div className="w-full max-w-sm rounded-2xl border border-bad/25 bg-card p-5 shadow-cardHover">
            <div className="mb-3 flex items-center gap-2">
              <TrashIcon className="h-4 w-4 text-bad" />
              <h3 className="text-sm font-semibold text-white">Delete Session?</h3>
            </div>
            <p className="text-sm leading-relaxed text-slate-200">
              Delete this Pomodoro session? This cannot be undone.
            </p>
            <div className="mt-3 rounded-xl border border-white/5 bg-surface/60 px-3 py-2 text-xs text-slate-200">
              <span className="font-medium">{pendingDelete.subjectName || "Free study"}</span>
              {" · "}
              {Math.max(1, Math.round((Number(pendingDelete.seconds) || 60) / 60))}m
              {" · "}
              {safeDate(pendingDelete.startedAt)} · {safeTime(pendingDelete.startedAt)}
            </div>
            {deleteError && (
              <div className="mt-3 rounded-xl border border-bad/30 bg-bad/10 px-3 py-2.5 text-xs leading-relaxed text-bad">
                {deleteError}
              </div>
            )}
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => !deletingId && setPendingDelete(null)}
                className="btn-secondary text-xs"
                disabled={deletingId !== null}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteSession}
                className="btn-danger text-xs"
                disabled={deletingId !== null}
              >
                {deletingId ? "Deleting…" : "Delete Session"}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmClear && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !clearing) setConfirmClear(false);
          }}
          role="alertdialog"
          aria-modal="true"
          aria-label="Confirm clear sessions"
        >
          <div className="w-full max-w-sm rounded-2xl border border-bad/25 bg-card p-5 shadow-cardHover">
            <div className="mb-3 flex items-center gap-2">
              <TrashIcon className="h-4 w-4 text-bad" />
              <h3 className="text-sm font-semibold text-white">Clear Pomodoro Sessions?</h3>
            </div>
            <p className="text-sm leading-relaxed text-slate-200">
              Delete all your saved Pomodoro sessions and reset your focus stats? This cannot be undone.
            </p>
            <p className="mt-2 text-[11px] leading-relaxed text-mute">
              This removes only your saved sessions and sets your Pomodoro totals on the leaderboard to 0.
            </p>
            {clearError && (
              <div className="mt-3 rounded-xl border border-bad/30 bg-bad/10 px-3 py-2.5 text-xs leading-relaxed text-bad">
                {clearError}
              </div>
            )}
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => !clearing && setConfirmClear(false)}
                className="btn-secondary text-xs"
                disabled={clearing}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleClearSessions}
                className="btn-danger text-xs"
                disabled={clearing}
              >
                {clearing ? "Clearing…" : "Clear Sessions"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
