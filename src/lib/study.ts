import { supabaseBrowser } from "@/lib/supabase/client";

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

const listeners = new Set<() => void>();

export function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function emit() {
  listeners.forEach((fn) => fn());
}

function uid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    try {
      return crypto.randomUUID();
    } catch {
      /* insecure context */
    }
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function fresh(): StudyState {
  return {
    subjects: [],
    sessions: [],
    durations: { focus: 25, short_break: 5, long_break: 15 },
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

export function loadState(): StudyState {
  const base = fresh();
  if (typeof window === "undefined") return base;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw) as Partial<StudyState>;
    return {
      ...base,
      ...saved,
      durations: { ...base.durations, ...saved.durations },
      timer: { ...base.timer, ...saved.timer },
      subjects: Array.isArray(saved.subjects) ? saved.subjects : [],
      sessions: Array.isArray(saved.sessions) ? saved.sessions : [],
    };
  } catch {
    return base;
  }
}

function saveState(state: StudyState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* ignore quota */
  }
  emit();
}

function update(mutator: (state: StudyState) => StudyState) {
  const next = mutator(loadState());
  saveState(next);
  return next;
}

export function formatClock(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

export function todayKey(d = new Date()) {
  return d.toLocaleDateString("en-CA");
}

export function focusMinutesOn(state: StudyState, day = todayKey()) {
  return Math.round(
    state.sessions
      .filter((s) => s.kind === "focus" && s.startedAt.slice(0, 10) === day)
      .reduce((sum, s) => sum + s.seconds, 0) / 60
  );
}

function durationSeconds(state: StudyState, mode: Mode) {
  return Math.max(1, state.durations[mode]) * 60;
}

export function setMode(mode: Mode) {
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
  const mins = Math.min(180, Math.max(1, Math.round(minutes)));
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
  update((s) => {
    if (s.timer.status !== "running" || !s.timer.endsAt) return s;
    const remaining = Math.max(0, Math.ceil((s.timer.endsAt - Date.now()) / 1000));
    return { ...s, timer: { ...s.timer, status: "paused", remaining, endsAt: null } };
  });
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

function nextAfter(state: StudyState, finishedMode: Mode, focusCount: number) {
  const mode: Mode =
    finishedMode === "focus" ? (focusCount % 4 === 0 ? "long_break" : "short_break") : "focus";
  return {
    mode,
    status: "idle" as const,
    endsAt: null,
    remaining: durationSeconds(state, mode),
    subjectId: state.timer.subjectId,
    focusCount,
  };
}

function finishInto(state: StudyState, seconds: number): StudyState {
  const subject = state.subjects.find((x) => x.id === state.timer.subjectId) ?? null;
  const endedAt = state.timer.endsAt ?? Date.now();
  const startedAt = new Date(endedAt - seconds * 1000).toISOString();
  const session: Session = {
    id: uid(),
    subjectId: subject?.synced ? subject.id : null,
    subjectName: subject?.name ?? "مذاكرة حرة",
    kind: state.timer.mode,
    seconds,
    startedAt,
  };
  const focusCount = state.timer.focusCount + (state.timer.mode === "focus" ? 1 : 0);
  const sessions = [session, ...state.sessions].slice(0, 400);
  const next = {
    ...state,
    sessions,
    timer: nextAfter(state, state.timer.mode, focusCount),
  };
  queueMicrotask(() => {
    void pushSession(session);
    celebrate(session);
  });
  return next;
}

/** Advance a running timer. Safe to call often; does nothing when nothing changed. */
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
    saveState(finishInto({ ...state, timer: { ...state.timer, status: "running", endsAt: Date.now() } }, elapsed));
    return;
  }
  const focusCount = state.timer.focusCount;
  saveState({
    ...state,
    timer: nextAfter(state, state.timer.mode, focusCount),
  });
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
  } catch {
    /* stays on this phone */
  }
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
  } catch {
    /* local removal is enough */
  }
}

export async function pullRemote() {
  try {
    const sb = supabaseBrowser();
    const since = new Date();
    since.setDate(since.getDate() - 30);
    const [subjectsRes, sessionsRes] = await Promise.all([
      sb.from("study_subjects").select("id,name,color,target_minutes").eq("archived", false).order("created_at"),
      sb
        .from("study_sessions")
        .select("id,subject_id,subject_name,kind,seconds,started_at")
        .gte("started_at", since.toISOString())
        .order("started_at", { ascending: false })
        .limit(300),
    ]);
    if (subjectsRes.error && sessionsRes.error) return;
    update((s) => {
      let subjects = s.subjects;
      if (!subjectsRes.error && subjectsRes.data) {
        const remote: Subject[] = subjectsRes.data.map((row) => ({
          id: row.id as string,
          name: row.name as string,
          color: (row.color as string) || "#8B5CF6",
          target: (row.target_minutes as number) ?? 60,
          synced: true,
        }));
        const ids = new Set(remote.map((x) => x.id));
        subjects = [...remote, ...s.subjects.filter((x) => !x.synced && !ids.has(x.id))];
      }
      let sessions = s.sessions;
      if (!sessionsRes.error && sessionsRes.data) {
        const remote: Session[] = sessionsRes.data.map((row) => ({
          id: row.id as string,
          subjectId: (row.subject_id as string) ?? null,
          subjectName: (row.subject_name as string) || "مذاكرة حرة",
          kind: row.kind as Mode,
          seconds: row.seconds as number,
          startedAt: row.started_at as string,
        }));
        const ids = new Set(remote.map((x) => x.id));
        sessions = [...remote, ...s.sessions.filter((x) => !ids.has(x.id))]
          .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
          .slice(0, 400);
      }
      return { ...s, subjects, sessions };
    });
  } catch {
    /* offline */
  }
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
  } catch {
    /* kept locally */
  }
}

function celebrate(session: Session) {
  try {
    navigator.vibrate?.([180, 80, 180, 80, 280]);
  } catch {
    /* ignore */
  }
  beep();
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const title = session.kind === "focus" ? "خلّصتي جلسة التركيز" : "الاستراحة خلّصت";
  const body =
    session.kind === "focus"
      ? `${session.subjectName} · ${Math.round(session.seconds / 60)} دقيقة. وقت استراحة قصيرة.`
      : "يلا نرجّع المذاكرة.";
  try {
    new Notification(title, { body, silent: false });
  } catch {
    /* notifications blocked */
  }
}

function beep() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    [0, 0.28].forEach((at) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = at === 0 ? 740 : 988;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const t = ctx.currentTime + at;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      osc.start(t);
      osc.stop(t + 0.24);
    });
    window.setTimeout(() => ctx.close().catch(() => {}), 1200);
  } catch {
    /* no audio */
  }
}
