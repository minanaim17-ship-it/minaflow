import { supabaseBrowser } from "@/lib/supabase/client";
import { awardPoints, showNoticeToast } from "@/lib/gamification";
import { triggerCompanionReaction } from "@/lib/companion";
import { announceFocusReward } from "@/lib/automotiveFx";
import { triggerAlarm, stopAlarm } from "@/lib/alarm";
import { notifySocialUpdated, scheduleSocialSync, syncDailyStats } from "@/lib/social";
import { STUDY_SESSION_LOGGED_EVENT } from "@/lib/studyEvents";
import {
  FOCUS_ROUNDS_PER_CYCLE,
  getFocusPausePenaltyPoints,
  getFocusStreakUpdate,
  rollFourRoundBonus,
} from "@/lib/rewardsPolicy";

export type Mode = "focus" | "short_break" | "long_break";

export type Subject = {
  id: string;
  name: string;
  color: string;
  target: number;
  synced: boolean;
};

export type Session = {
  id: string;
  subjectId: string | null;
  subjectName: string;
  kind: Mode;
  seconds: number;
  startedAt: string;
};

export type StudyState = {
  subjects: Subject[];
  sessions: Session[];
  durations: Record<Mode, number>;
  cumulativeFocusMinutes: number;
  coinsAlreadyAwardedInStreak: number;
  lastFourRoundBonus: number | null;
  timer: {
    mode: Mode;
    status: "idle" | "running" | "paused";
    remaining: number;
    endsAt: number | null;
    subjectId: string | null;
    focusCount: number;
  };
};

const KEY = "minaflow.study.v1";
const COLORS = ["#8B5CF6", "#10B981", "#06B6D4", "#F59E0B", "#EC4899", "#3B82F6", "#F43F5E", "#6366F1"];
const VALID_MODES = new Set<Mode>(["focus", "short_break", "long_break"]);
const VALID_STATUSES = new Set(["idle", "running", "paused"]);

const listeners = new Set<() => void>();

export function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function emit() {
  listeners.forEach((fn) => fn());
}

function uid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    try { return crypto.randomUUID(); } catch { /* insecure context */ }
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** Returns a guaranteed-valid fresh state. Never throws. */
function fresh(): StudyState {
  return {
    subjects: [],
    sessions: [],
    durations: { focus: 25, short_break: 5, long_break: 15 },
    cumulativeFocusMinutes: 0,
    coinsAlreadyAwardedInStreak: 0,
    lastFourRoundBonus: null,
    timer: {
      mode: "focus",
      status: "idle",
      remaining: 25 * 60,
      endsAt: null,
      subjectId: null,
      focusCount: 0,
    },
  };
}

/** Coerce a raw value into a valid Mode, falling back to "focus". */
function safeMode(raw: unknown): Mode {
  return VALID_MODES.has(raw as Mode) ? (raw as Mode) : "focus";
}

/** Coerce a raw value into a valid timer status. */
function safeStatus(raw: unknown): "idle" | "running" | "paused" {
  return VALID_STATUSES.has(raw as string) ? (raw as "idle" | "running" | "paused") : "idle";
}

/** Coerce a raw value into a safe positive integer, with a fallback. */
function safeInt(raw: unknown, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback;
}

function safeNonnegInt(raw: unknown, fallback = 0): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : fallback;
}

/** Sanitise a single Subject from deserialized data. Returns null if too broken to keep. */
function sanitiseSubject(raw: unknown): Subject | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id) return null;
  return {
    id: r.id,
    name: typeof r.name === "string" && r.name.trim() ? r.name.trim() : "Unnamed",
    color: typeof r.color === "string" && r.color ? r.color : "#8B5CF6",
    target: safeInt(r.target, 60),
    synced: Boolean(r.synced),
  };
}

/** Sanitise a single Session. Returns null if too broken to keep. */
function sanitiseSession(raw: unknown): Session | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id) return null;
  // startedAt must be a non-empty string we can parse as a date
  const startedAt = typeof r.startedAt === "string" && r.startedAt
    ? r.startedAt
    : new Date().toISOString();
  if (isNaN(Date.parse(startedAt))) return null;
  const kind = safeMode(r.kind);
  return {
    id: r.id,
    subjectId: typeof r.subjectId === "string" ? r.subjectId : null,
    subjectName: typeof r.subjectName === "string" && r.subjectName ? r.subjectName : "Free study",
    kind,
    seconds: safeInt(r.seconds, 60),
    startedAt,
  };
}

/** Read from localStorage, returning null on any failure (SSR, quota, corrupt). */
function lsGet(key: string): string | null {
  if (typeof window === "undefined") return null;
  try { return localStorage.getItem(key); } catch { return null; }
}

/** Write to localStorage, silently swallowing quota / private-mode errors. */
function lsSet(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try { localStorage.setItem(key, value); } catch { /* quota or private mode */ }
}

export function loadState(): StudyState {
  const base = fresh();
  const raw = lsGet(KEY);
  if (!raw) return base;

  let saved: Partial<StudyState>;
  try {
    saved = JSON.parse(raw) as Partial<StudyState>;
  } catch {
    // Corrupt JSON — wipe and start fresh so the page never crashes
    lsSet(KEY, JSON.stringify(base));
    return base;
  }

  if (!saved || typeof saved !== "object") return base;

  // ── Durations: each value must be a sane positive integer ─────────────────
  const durations: Record<Mode, number> = {
    focus:       safeInt((saved.durations ?? {})["focus"],       25),
    short_break: safeInt((saved.durations ?? {})["short_break"], 5),
    long_break:  safeInt((saved.durations ?? {})["long_break"],  15),
  };

  // ── Timer: validate every field individually ───────────────────────────────
  const rawTimer: Record<string, unknown> = (saved.timer as Record<string, unknown>) ?? {};
  const mode = safeMode(rawTimer.mode);
  const status = safeStatus(rawTimer.status);
  // remaining must be non-negative; if status is idle, pin to full duration
  const rawRemaining = Number(rawTimer.remaining);
  const remaining =
    Number.isFinite(rawRemaining) && rawRemaining >= 0
      ? Math.round(rawRemaining)
      : durations[mode] * 60;
  // endsAt must be a future-ish timestamp or null
  const rawEndsAt = Number(rawTimer.endsAt);
  const endsAt =
    Number.isFinite(rawEndsAt) && rawEndsAt > 0 ? rawEndsAt : null;

  const timer: StudyState["timer"] = {
    mode,
    status: status === "running" && endsAt === null ? "idle" : status,
    remaining,
    endsAt,
    subjectId: typeof rawTimer.subjectId === "string" ? rawTimer.subjectId : null,
    focusCount: safeNonnegInt(rawTimer.focusCount, 0) % FOCUS_ROUNDS_PER_CYCLE,
  };

  // ── Subjects: filter out any entries that fail sanitisation ───────────────
  const subjects: Subject[] = Array.isArray(saved.subjects)
    ? (saved.subjects.map(sanitiseSubject).filter(Boolean) as Subject[])
    : [];

  // ── Sessions: filter corrupt entries, cap at 400 ─────────────────────────
  const sessions: Session[] = Array.isArray(saved.sessions)
    ? (saved.sessions.map(sanitiseSession).filter(Boolean) as Session[]).slice(0, 400)
    : [];

  const cumulativeFocusMinutes = safeNonnegInt(saved.cumulativeFocusMinutes, 0);
  const coinsAlreadyAwardedInStreak = safeNonnegInt(saved.coinsAlreadyAwardedInStreak, 0);
  const rawBonus = Number(saved.lastFourRoundBonus);
  const lastFourRoundBonus =
    Number.isFinite(rawBonus) && rawBonus > 0 ? Math.round(rawBonus) : null;

  return {
    subjects,
    sessions,
    durations,
    cumulativeFocusMinutes,
    coinsAlreadyAwardedInStreak,
    lastFourRoundBonus,
    timer,
  };
}

function saveState(state: StudyState) {
  lsSet(KEY, JSON.stringify(state));
  emit();
}

function update(mutator: (state: StudyState) => StudyState) {
  const next = mutator(loadState());
  saveState(next);
  return next;
}

export function formatClock(sec: unknown): string {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

export function todayKey(d = new Date()): string {
  try {
    return d.toLocaleDateString("en-CA");
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function focusMinutesOn(state: StudyState, day = todayKey()): number {
  if (!state?.sessions) return 0;
  return Math.round(
    state.sessions
      .filter((s) => s?.kind === "focus" && typeof s?.startedAt === "string" && s.startedAt.slice(0, 10) === day)
      .reduce((sum, s) => sum + (Number(s.seconds) || 0), 0) / 60
  );
}

function durationSeconds(state: StudyState, mode: Mode): number {
  const mins = Number(state?.durations?.[mode]);
  return Math.max(1, Number.isFinite(mins) ? mins : 25) * 60;
}

export function setMode(mode: Mode) {
  if (!VALID_MODES.has(mode)) return;
  update((s) => ({
    ...s,
    timer: {
      ...s.timer,
      mode,
      status: "idle",
      endsAt: null,
      remaining: durationSeconds(s, mode),
    },
  }));
}

export function setSubject(subjectId: string | null) {
  update((s) => ({ ...s, timer: { ...s.timer, subjectId } }));
}

export function setDuration(mode: Mode, minutes: number) {
  if (!VALID_MODES.has(mode)) return;
  const mins = Math.min(180, Math.max(1, Math.round(Number(minutes) || 1)));
  update((s) => {
    const durations = { ...s.durations, [mode]: mins };
    const timer =
      s.timer.mode === mode && s.timer.status === "idle"
        ? { ...s.timer, remaining: mins * 60 }
        : s.timer;
    return { ...s, durations, timer };
  });
}

export function startTimer() {
  stopAlarm();
  update((s) => {
    if (s.timer.status === "running") return s;
    const remaining = s.timer.remaining > 0 ? s.timer.remaining : durationSeconds(s, s.timer.mode);
    return {
      ...s,
      timer: { ...s.timer, status: "running", remaining, endsAt: Date.now() + remaining * 1000 },
    };
  });
  if (typeof Notification !== "undefined" && Notification.permission === "default") {
    Notification.requestPermission().catch(() => {});
  }
}

export function pauseTimer() {
  const current = loadState();
  if (current.timer.status !== "running" || !current.timer.endsAt) return;
  const isFocus = current.timer.mode === "focus";
  const remaining = Math.max(0, Math.ceil((current.timer.endsAt - Date.now()) / 1000));
  saveState({
    ...current,
    cumulativeFocusMinutes: isFocus ? 0 : current.cumulativeFocusMinutes,
    coinsAlreadyAwardedInStreak: isFocus ? 0 : current.coinsAlreadyAwardedInStreak,
    timer: { ...current.timer, status: "paused", remaining, endsAt: null },
  });
  if (!isFocus) return;
  const penalty = getFocusPausePenaltyPoints();
  awardPoints(-penalty, "Focus paused", { silent: true });
  showNoticeToast(`Paused focus — streak stopped & -${penalty} pts`);
}

export function resetTimer() {
  update((s) => ({
    ...s,
    timer: {
      ...s.timer,
      status: "idle",
      endsAt: null,
      remaining: durationSeconds(s, s.timer.mode),
    },
  }));
}

function nextAfter(state: StudyState, finishedMode: Mode, focusCount: number): StudyState["timer"] {
  const mode: Mode =
    finishedMode === "focus"
      ? (focusCount % 4 === 0 ? "long_break" : "short_break")
      : "focus";
  return {
    mode,
    status: "idle",
    endsAt: null,
    remaining: durationSeconds(state, mode),
    subjectId: state.timer.subjectId,
    focusCount,
  };
}

function finishInto(state: StudyState, seconds: number, ringAlarm = true): StudyState {
  const subject = state.subjects.find((x) => x.id === state.timer.subjectId) ?? null;
  const endedAt = state.timer.endsAt ?? Date.now();
  const startedAt = new Date(endedAt - seconds * 1000).toISOString();
  const session: Session = {
    id: uid(),
    subjectId: subject?.synced ? subject.id : null,
    subjectName: subject?.name ?? "Free study",
    kind: state.timer.mode,
    seconds: Math.max(1, Math.round(seconds)),
    startedAt,
  };

  const isFocus = state.timer.mode === "focus";
  let cumulativeFocusMinutes = safeNonnegInt(state.cumulativeFocusMinutes, 0);
  let coinsAlreadyAwardedInStreak = safeNonnegInt(state.coinsAlreadyAwardedInStreak, 0);
  let lastFourRoundBonus = state.lastFourRoundBonus ?? null;
  let focusReward = 0;
  let roundBonus = 0;
  let nextTimer: StudyState["timer"];

  if (isFocus) {
    const focusMinutes = Math.max(1, Math.round(session.seconds / 60));
    const streak = getFocusStreakUpdate(
      cumulativeFocusMinutes,
      focusMinutes,
      coinsAlreadyAwardedInStreak
    );
    cumulativeFocusMinutes = streak.cumulativeFocusMinutes;
    coinsAlreadyAwardedInStreak = streak.coinsAlreadyAwardedInStreak;
    focusReward = streak.delta;

    const completedRounds =
      (safeNonnegInt(state.timer.focusCount, 0) % FOCUS_ROUNDS_PER_CYCLE) + 1;
    nextTimer = nextAfter(state, "focus", completedRounds);
    if (completedRounds >= FOCUS_ROUNDS_PER_CYCLE) {
      roundBonus = rollFourRoundBonus();
      lastFourRoundBonus = roundBonus;
      nextTimer = { ...nextTimer, focusCount: 0 };
    } else {
      nextTimer = { ...nextTimer, focusCount: completedRounds };
    }
  } else {
    cumulativeFocusMinutes = 0;
    coinsAlreadyAwardedInStreak = 0;
    nextTimer = nextAfter(state, state.timer.mode, state.timer.focusCount);
  }

  const sessions = [session, ...state.sessions].slice(0, 400);
  const next: StudyState = {
    ...state,
    sessions,
    cumulativeFocusMinutes,
    coinsAlreadyAwardedInStreak,
    lastFourRoundBonus,
    timer: nextTimer,
  };
  queueMicrotask(() => {
    void pushSession(session).then(() => scheduleSocialSync({ stats: true }));
    celebrate(session);
    if (ringAlarm) triggerAlarm(session.kind);
    if (isFocus) {
      announceFocusReward(focusReward, roundBonus);
      if (focusReward > 0) awardPoints(focusReward, "Focus session");
      if (roundBonus > 0) awardPoints(roundBonus, "4-Round Bonus! 🎉");
      triggerCompanionReaction("Focus session complete! So proud of you! ✨");
    }
  });
  return next;
}

/** Advance a running timer. Safe to call very frequently. */
export function pump() {
  const state = loadState();
  if (state.timer.status !== "running" || !state.timer.endsAt) return;
  const left = Math.ceil((state.timer.endsAt - Date.now()) / 1000);
  if (left > 0) {
    if (left === state.timer.remaining) return;
    saveState({ ...state, timer: { ...state.timer, remaining: left } });
    return;
  }
  const seconds = durationSeconds(state, state.timer.mode);
  saveState(finishInto(state, seconds));
}

export function skipTimer() {
  const state = loadState();
  const planned = durationSeconds(state, state.timer.mode);
  const elapsed =
    state.timer.status === "running" && state.timer.endsAt
      ? planned - Math.max(0, Math.ceil((state.timer.endsAt - Date.now()) / 1000))
      : planned - state.timer.remaining;
  if (state.timer.mode === "focus" && elapsed >= 30) {
    saveState(finishInto(
      { ...state, timer: { ...state.timer, status: "running", endsAt: Date.now() } },
      elapsed,
      false
    ));
    return;
  }
  saveState({ ...state, timer: nextAfter(state, state.timer.mode, state.timer.focusCount) });
}

export async function addSubject(name: string) {
  const trimmed = name.trim();
  if (!trimmed) return;
  const state = loadState();
  const subject: Subject = {
    id: uid(),
    name: trimmed,
    color: COLORS[state.subjects.length % COLORS.length],
    target: 60,
    synced: false,
  };
  saveState({
    ...state,
    subjects: [...state.subjects, subject],
    timer: state.timer.subjectId ? state.timer : { ...state.timer, subjectId: subject.id },
  });
  try {
    const sb = supabaseBrowser();
    const { error } = await sb.from("study_subjects").insert({
      id: subject.id,
      name: subject.name,
      color: subject.color,
      target_minutes: subject.target,
    });
    if (!error) {
      update((s) => ({
        ...s,
        subjects: s.subjects.map((x) => (x.id === subject.id ? { ...x, synced: true } : x)),
      }));
    }
  } catch { /* stays local */ }
}

export async function removeSubject(id: string) {
  update((s) => ({
    ...s,
    subjects: s.subjects.filter((x) => x.id !== id),
    timer: s.timer.subjectId === id ? { ...s.timer, subjectId: null } : s.timer,
  }));
  try {
    const sb = supabaseBrowser();
    await sb.from("study_subjects").delete().eq("id", id);
  } catch { /* local removal is enough */ }
}

function isMissingTableError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const msg = (error.message ?? "").toLowerCase();
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table") ||
    msg.includes("schema cache")
  );
}

export async function clearSessions(): Promise<string | null> {
  try {
    const sb = supabaseBrowser();
    const { data: authData, error: authError } = await sb.auth.getUser();
    if (authError || !authData.user) {
      return "Your session expired. Please sign in again.";
    }
    const uid = authData.user.id;

    const { error: studyErr } = await sb.from("study_sessions").delete().eq("user_id", uid);
    const { error: focusErr } = await sb.from("focus_sessions").delete().eq("user_id", uid);
    const studyMissing = isMissingTableError(studyErr);
    const focusMissing = isMissingTableError(focusErr);
    if (studyErr && !studyMissing) return studyErr.message;
    if (focusErr && !focusMissing) return focusErr.message;
    if (studyMissing && focusMissing) return studyErr?.message || focusErr?.message || "Session tables not found.";

    update((s) => ({ ...s, sessions: [] }));

    const { error: statsErr } = await sb
      .from("daily_stats")
      .update({
        pomodoro_sessions: 0,
        pomodoro_minutes: 0,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", uid);
    if (statsErr) {
      if (isMissingTableError(statsErr)) {
        console.warn("[Study] daily_stats table is unavailable; skipped leaderboard stats reset.");
      } else {
        return `Sessions cleared, but syncing leaderboard stats failed: ${statsErr.message}`;
      }
    }
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "Could not clear Pomodoro sessions.";
  }
}

function sessionDayKey(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const d = new Date(ts);
  try {
    return d.toLocaleDateString("en-CA");
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

async function resyncDayPomodoroStats(
  sb: ReturnType<typeof supabaseBrowser>,
  uid: string,
  day: string,
  localRemaining: Session[]
): Promise<string | null> {
  const startInstant = new Date(`${day}T00:00:00`).toISOString();
  const endInstant = new Date(`${day}T23:59:59.999`).toISOString();

  let count = 0;
  let seconds = 0;
  let synced = false;

  const { data: rows, error } = await sb
    .from("study_sessions")
    .select("seconds")
    .eq("user_id", uid)
    .eq("kind", "focus")
    .gte("started_at", startInstant)
    .lte("started_at", endInstant);
  if (!error && Array.isArray(rows)) {
    synced = true;
    count = rows.length;
    seconds = rows.reduce(
      (sum, row) => sum + Math.max(0, Number((row as { seconds?: unknown }).seconds) || 0),
      0
    );
  } else if (error && !isMissingTableError(error)) {
    console.warn("[Study] Could not read study_sessions for daily resync:", error.message);
  }

  if (!synced) {
    const { data: fallbackRows, error: fallbackError } = await sb
      .from("focus_sessions")
      .select("seconds")
      .eq("user_id", uid)
      .eq("kind", "focus")
      .gte("started_at", startInstant)
      .lte("started_at", endInstant);
    if (!fallbackError && Array.isArray(fallbackRows)) {
      synced = true;
      count = fallbackRows.length;
      seconds = fallbackRows.reduce(
        (sum, row) => sum + Math.max(0, Number((row as { seconds?: unknown }).seconds) || 0),
        0
      );
    } else if (fallbackError && !isMissingTableError(fallbackError)) {
      console.warn("[Study] Could not read focus_sessions for daily resync:", fallbackError.message);
    }
  }

  if (!synced) {
    const localDay = localRemaining.filter(
      (s) => s.kind === "focus" && sessionDayKey(s.startedAt) === day
    );
    count = localDay.length;
    seconds = localDay.reduce((sum, s) => sum + Math.max(0, Number(s.seconds) || 0), 0);
  }

  const pomodoroSessions = Math.max(0, Math.round(count));
  const pomodoroMinutes = Math.max(0, Math.round(seconds / 60));

  const { error: statsError } = await sb
    .from("daily_stats")
    .upsert(
      {
        user_id: uid,
        date: day,
        pomodoro_sessions: pomodoroSessions,
        pomodoro_minutes: pomodoroMinutes,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,date" }
    );
  if (statsError) {
    if (isMissingTableError(statsError)) {
      console.warn("[Study] daily_stats table is unavailable; skipped leaderboard stats resync.");
      return null;
    }
    return statsError.message;
  }
  return null;
}

export async function deleteSession(sessionId: string): Promise<string | null> {
  try {
    const sb = supabaseBrowser();
    const { data: authData, error: authError } = await sb.auth.getUser();
    if (authError || !authData.user) {
      return "Your session expired. Please sign in again.";
    }
    const uid = authData.user.id;
    const session = loadState().sessions.find((s) => s.id === sessionId);
    if (!session) return "Session not found.";

    const { error: studyErr } = await sb
      .from("study_sessions")
      .delete()
      .eq("id", sessionId)
      .eq("user_id", uid);
    if (studyErr) {
      if (!isMissingTableError(studyErr)) return studyErr.message;
      const { error: focusErr } = await sb
        .from("focus_sessions")
        .delete()
        .eq("user_id", uid)
        .eq("kind", session.kind)
        .eq("seconds", session.seconds)
        .eq("started_at", session.startedAt);
      if (focusErr && !isMissingTableError(focusErr)) return focusErr.message;
    }

    const day = sessionDayKey(session.startedAt);
    const remaining = loadState().sessions.filter((s) => s.id !== sessionId);
    update((s) => ({ ...s, sessions: s.sessions.filter((x) => x.id !== sessionId) }));

    if (day) {
      const statsErr = await resyncDayPomodoroStats(sb, uid, day, remaining);
      if (statsErr) {
        return `Session deleted, but syncing leaderboard stats failed: ${statsErr}`;
      }
    }
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "Could not delete session.";
  }
}

export async function pullRemote() {
  try {
    const sb = supabaseBrowser();
    const since = new Date();
    since.setDate(since.getDate() - 30);
    const [subjectsRes, sessionsRes] = await Promise.all([
      sb.from("study_subjects").select("id,name,color,target_minutes").eq("archived", false).order("created_at"),
      sb.from("study_sessions")
        .select("id,subject_id,subject_name,kind,seconds,started_at")
        .gte("started_at", since.toISOString())
        .order("started_at", { ascending: false })
        .limit(300),
    ]);
    if (subjectsRes.error && sessionsRes.error) return;
    update((s) => {
      let subjects = s.subjects;
      if (!subjectsRes.error && Array.isArray(subjectsRes.data)) {
        const remote: Subject[] = subjectsRes.data
          .map((row) => sanitiseSubject({
            id: row.id,
            name: row.name,
            color: row.color,
            target: row.target_minutes,
            synced: true,
          }))
          .filter(Boolean) as Subject[];
        const ids = new Set(remote.map((x) => x.id));
        subjects = [...remote, ...s.subjects.filter((x) => !x.synced && !ids.has(x.id))];
      }
      let sessions = s.sessions;
      if (!sessionsRes.error && Array.isArray(sessionsRes.data)) {
        const remote: Session[] = sessionsRes.data
          .map((row) => sanitiseSession({
            id: row.id,
            subjectId: row.subject_id,
            subjectName: row.subject_name,
            kind: row.kind,
            seconds: row.seconds,
            startedAt: row.started_at,
          }))
          .filter(Boolean) as Session[];
        const ids = new Set(remote.map((x) => x.id));
        sessions = [...remote, ...s.sessions.filter((x) => !ids.has(x.id))]
          .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
          .slice(0, 400);
      }
      return { ...s, subjects, sessions };
    });
  } catch { /* offline — no-op */ }
}

async function pushSession(session: Session) {
  try {
    const sb = supabaseBrowser();
    const { error } = await sb.from("study_sessions").insert({
      id: session.id,
      subject_id: session.subjectId,
      subject_name: session.subjectName,
      kind: session.kind,
      seconds: session.seconds,
      started_at: session.startedAt,
    });
    if (error) {
      await sb.from("focus_sessions").insert({
        kind: session.kind,
        seconds: session.seconds,
        started_at: session.startedAt,
      });
    }
  } catch { /* kept locally */ }
}

const SHARED_FOCUS_LEDGER_KEY = "minaflow.study.sharedFocusLogged.v1";

function deterministicUuid(seed: string): string {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < seed.length; i += 1) {
    const k = seed.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  const hex = [h1, h2, h3, h4]
    .map((part) => (part >>> 0).toString(16).padStart(8, "0"))
    .join("");
  const chars = hex.split("");
  chars[12] = "5";
  chars[16] = ((parseInt(chars[16], 16) & 0x3) | 0x8).toString(16);
  return `${chars.slice(0, 8).join("")}-${chars.slice(8, 12).join("")}-${chars.slice(12, 16).join("")}-${chars.slice(16, 20).join("")}-${chars.slice(20).join("")}`;
}

function readSharedFocusLedger(): Set<string> {
  const raw = lsGet(SHARED_FOCUS_LEDGER_KEY);
  if (!raw) return new Set();
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === "string"));
  } catch {
    return new Set();
  }
}

function rememberSharedFocusLogged(sessionId: string) {
  const ledger = readSharedFocusLedger();
  if (ledger.has(sessionId)) return;
  ledger.add(sessionId);
  lsSet(SHARED_FOCUS_LEDGER_KEY, JSON.stringify(Array.from(ledger).slice(-200)));
}

function isDuplicateRowError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const message = (error.message ?? "").toLowerCase();
  return error.code === "23505" || message.includes("duplicate key");
}

let sharedFocusRefreshTimer: number | null = null;

function scheduleSharedFocusRefresh() {
  if (typeof window === "undefined") {
    void syncDailyStats()
      .then(() => notifySocialUpdated())
      .catch(() => notifySocialUpdated());
    return;
  }
  if (sharedFocusRefreshTimer !== null) window.clearTimeout(sharedFocusRefreshTimer);
  sharedFocusRefreshTimer = window.setTimeout(() => {
    sharedFocusRefreshTimer = null;
    window.dispatchEvent(
      new CustomEvent(STUDY_SESSION_LOGGED_EVENT, { detail: { source: "shared-focus" } })
    );
    void syncDailyStats()
      .then(() => notifySocialUpdated())
      .catch(() => notifySocialUpdated());
  }, 250);
}

export type SharedFocusLogInput = {
  challengeId: string;
  userId: string;
  durationMinutes: number;
  startedAt?: string | null;
  finishedAt?: string | null;
  title?: string | null;
};

export type SharedFocusLogResult = {
  logged: boolean;
  error?: string;
};

/**
 * Logs a completed shared focus challenge into the same focus-session store as
 * solo Pomodoro sessions. The deterministic primary key makes retries, reloads,
 * and multiple online devices idempotent for each participant.
 */
export async function logSharedFocusSession(
  input: SharedFocusLogInput
): Promise<SharedFocusLogResult> {
  const challengeId = typeof input.challengeId === "string" ? input.challengeId.trim() : "";
  const userId = typeof input.userId === "string" ? input.userId.trim() : "";
  const durationMinutes = Math.round(Number(input.durationMinutes));
  if (!challengeId || !userId || !Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    return { logged: false, error: "Invalid shared focus session." };
  }

  const seconds = Math.max(1, durationMinutes * 60);
  const sessionId = deterministicUuid(
    `shared-focus-session:${userId.toLowerCase()}:${challengeId.toLowerCase()}`
  );

  if (readSharedFocusLedger().has(sessionId)) {
    return { logged: true };
  }

  const finishedMs = input.finishedAt ? Date.parse(input.finishedAt) : NaN;
  const startedRaw = input.startedAt ? Date.parse(input.startedAt) : NaN;
  const startedMs = Number.isFinite(startedRaw)
    ? startedRaw
    : Number.isFinite(finishedMs)
    ? finishedMs - seconds * 1000
    : Date.now();
  const startedAt = new Date(startedMs).toISOString();
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const subjectName = (title ? `Shared Focus · ${title}` : "Shared Focus Session").slice(0, 90);

  const session: Session = {
    id: sessionId,
    subjectId: null,
    subjectName,
    kind: "focus",
    seconds,
    startedAt,
  };

  const localState = loadState();
  if (!localState.sessions.some((item) => item.id === sessionId)) {
    saveState({
      ...localState,
      sessions: [session, ...localState.sessions].slice(0, 400),
    });
  }

  let persisted = false;
  let remoteError: string | null = null;
  try {
    const sb = supabaseBrowser();
    const { error } = await sb.from("study_sessions").insert({
      id: session.id,
      subject_id: null,
      subject_name: session.subjectName,
      kind: "focus",
      seconds: session.seconds,
      started_at: session.startedAt,
    });
    if (!error || isDuplicateRowError(error)) {
      persisted = true;
    } else if (isMissingTableError(error)) {
      const { error: fallbackError } = await sb.from("focus_sessions").insert({
        id: session.id,
        kind: "focus",
        seconds: session.seconds,
        started_at: session.startedAt,
      });
      if (!fallbackError || isDuplicateRowError(fallbackError)) {
        persisted = true;
      } else {
        remoteError = fallbackError.message;
      }
    } else {
      remoteError = error.message;
    }
  } catch (e) {
    remoteError = e instanceof Error ? e.message : "Could not save shared focus session.";
  }

  if (!persisted) {
    return {
      logged: false,
      error: remoteError ?? "Could not save shared focus session.",
    };
  }

  rememberSharedFocusLogged(sessionId);
  scheduleSharedFocusRefresh();
  return { logged: true };
}

function celebrate(session: Session) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const title = session.kind === "focus" ? "Focus session complete" : "Break's over";
  const body =
    session.kind === "focus"
      ? `${session.subjectName} · ${Math.round(session.seconds / 60)} min. Time for a short break.`
      : "Ready to focus again?";
  try { new Notification(title, { body, silent: false }); } catch { /* blocked */ }
}
