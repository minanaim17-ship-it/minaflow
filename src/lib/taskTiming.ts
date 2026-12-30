"use client";

import { supabaseBrowser } from "@/lib/supabase/client";

export type TimingKind = "task" | "subtask";

export type TimingFields = {
  estimated_minutes?: number | null;
  timer_started_at?: string | null;
  timer_paused_at?: string | null;
  actual_minutes?: number | null;
};

export type ResolvedTiming = {
  estimated_minutes: number | null;
  timer_started_at: string | null;
  timer_paused_at: string | null;
  actual_minutes: number | null;
};

export type ActiveTaskTiming = {
  kind: TimingKind;
  id: string;
  startedAt: string;
  pausedAt: string | null;
  estimatedMinutes: number | null;
};

export const TASK_TIMING_CHANGE_EVENT = "minaflow:task-timing-change";

type LocalEntry = Partial<ResolvedTiming>;
type LocalMap = Record<string, LocalEntry>;

const STORAGE_KEY = "minaflow.taskTiming.v1";

function storageKey(kind: TimingKind, id: string): string {
  return `${kind}:${id}`;
}

function readLocalMap(): LocalMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: LocalMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!key || !value || typeof value !== "object" || Array.isArray(value)) continue;
      const r = value as Record<string, unknown>;
      const entry: LocalEntry = {};
      if ("estimated_minutes" in r) {
        const n = Number(r.estimated_minutes);
        entry.estimated_minutes =
          r.estimated_minutes === null || !Number.isFinite(n) || n <= 0 ? null : Math.round(n);
      }
      if ("timer_started_at" in r) {
        entry.timer_started_at =
          typeof r.timer_started_at === "string" && r.timer_started_at
            ? r.timer_started_at
            : null;
      }
      if ("timer_paused_at" in r) {
        entry.timer_paused_at =
          typeof r.timer_paused_at === "string" && r.timer_paused_at
            ? r.timer_paused_at
            : null;
      }
      if ("actual_minutes" in r) {
        const n = Number(r.actual_minutes);
        entry.actual_minutes =
          r.actual_minutes === null || !Number.isFinite(n) || n < 0 ? null : Math.round(n);
      }
      result[key] = entry;
    }
    return result;
  } catch {
    return {};
  }
}

let cache: LocalMap | null = null;

function getMap(): LocalMap {
  if (cache) return cache;
  cache = readLocalMap();
  return cache;
}

function saveMap(map: LocalMap): void {
  cache = map;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* quota or private mode */
  }
  try {
    window.dispatchEvent(new Event(TASK_TIMING_CHANGE_EVENT));
  } catch {
    /* event dispatch unavailable */
  }
}

export function getActiveTaskTimings(): ActiveTaskTiming[] {
  const map = getMap();
  const active: ActiveTaskTiming[] = [];
  for (const [key, entry] of Object.entries(map)) {
    const startedAt = cleanTimer(entry.timer_started_at);
    if (!startedAt) continue;
    const separator = key.indexOf(":");
    if (separator <= 0) continue;
    const kind = key.slice(0, separator);
    const id = key.slice(separator + 1);
    if ((kind !== "task" && kind !== "subtask") || !id) continue;
    active.push({
      kind,
      id,
      startedAt,
      pausedAt: cleanTimer(entry.timer_paused_at),
      estimatedMinutes: cleanEstimated(entry.estimated_minutes),
    });
  }
  return active.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

export function getLocalTiming(kind: TimingKind, id: string): LocalEntry {
  if (!id) return {};
  return getMap()[storageKey(kind, id)] ?? {};
}

export function rememberTiming(kind: TimingKind, id: string, patch: TimingFields): void {
  if (!id) return;
  const map = { ...getMap() };
  const key = storageKey(kind, id);
  const next: LocalEntry = { ...(map[key] ?? {}) };
  if ("estimated_minutes" in patch) next.estimated_minutes = patch.estimated_minutes ?? null;
  if ("timer_started_at" in patch) next.timer_started_at = patch.timer_started_at ?? null;
  if ("timer_paused_at" in patch) next.timer_paused_at = patch.timer_paused_at ?? null;
  if ("actual_minutes" in patch) next.actual_minutes = patch.actual_minutes ?? null;
  map[key] = next;
  saveMap(map);
}

export function forgetTiming(kind: TimingKind, id: string): void {
  if (!id) return;
  const map = { ...getMap() };
  delete map[storageKey(kind, id)];
  saveMap(map);
}

function cleanEstimated(raw: unknown): number | null {
  const n = Number(raw);
  return raw !== null && raw !== undefined && Number.isFinite(n) && n > 0
    ? Math.round(n)
    : null;
}

function cleanTimer(raw: unknown): string | null {
  return typeof raw === "string" && raw && Number.isFinite(Date.parse(raw)) ? raw : null;
}

function cleanActual(raw: unknown): number | null {
  const n = Number(raw);
  return raw !== null && raw !== undefined && Number.isFinite(n) && n >= 0
    ? Math.round(n)
    : null;
}

export function resolveTiming(
  kind: TimingKind,
  id: string | null | undefined,
  remote?: TimingFields | null
): ResolvedTiming {
  const local = id ? getLocalTiming(kind, id) : {};
  const has = (field: keyof LocalEntry) => Object.prototype.hasOwnProperty.call(local, field);

  const estimated = has("estimated_minutes")
    ? local.estimated_minutes ?? null
    : cleanEstimated(remote?.estimated_minutes);
  const startedAt = has("timer_started_at")
    ? local.timer_started_at ?? null
    : cleanTimer(remote?.timer_started_at);
  const pausedAt = has("timer_paused_at")
    ? local.timer_paused_at ?? null
    : cleanTimer(remote?.timer_paused_at);
  const actual = has("actual_minutes")
    ? local.actual_minutes ?? null
    : cleanActual(remote?.actual_minutes);

  return {
    estimated_minutes: estimated,
    timer_started_at: startedAt,
    timer_paused_at: pausedAt,
    actual_minutes: actual,
  };
}

export async function fetchSubtaskTimingMap(): Promise<Map<string, ResolvedTiming>> {
  const map = new Map<string, ResolvedTiming>();
  try {
    const sb = supabaseBrowser();
    let result = await sb
      .from("subtasks")
      .select("id,estimated_minutes,timer_started_at,timer_paused_at,actual_minutes");
    if (result.error) {
      result = await sb
        .from("subtasks")
        .select("id,estimated_minutes,timer_started_at,actual_minutes");
    }
    const { data, error } = result;
    if (error || !Array.isArray(data)) return map;
    for (const raw of data as Record<string, unknown>[]) {
      const id = typeof raw.id === "string" ? raw.id : "";
      if (!id) continue;
      map.set(id, {
        estimated_minutes: cleanEstimated(raw.estimated_minutes),
        timer_started_at: cleanTimer(raw.timer_started_at),
        timer_paused_at: cleanTimer(raw.timer_paused_at),
        actual_minutes: cleanActual(raw.actual_minutes),
      });
    }
  } catch {
    /* pre-migration or offline — localStorage timing is used instead */
  }
  return map;
}

export async function persistTiming(
  kind: TimingKind,
  id: string,
  patch: TimingFields
): Promise<boolean> {
  if (!id) return false;
  rememberTiming(kind, id, patch);

  const payload: Record<string, unknown> = {};
  if ("estimated_minutes" in patch) payload.estimated_minutes = patch.estimated_minutes ?? null;
  if ("timer_started_at" in patch) payload.timer_started_at = patch.timer_started_at ?? null;
  if ("timer_paused_at" in patch) payload.timer_paused_at = patch.timer_paused_at ?? null;
  if ("actual_minutes" in patch) payload.actual_minutes = patch.actual_minutes ?? null;
  if (Object.keys(payload).length === 0) return true;

  try {
    const sb = supabaseBrowser();
    const table = kind === "task" ? "tasks" : "subtasks";
    const { error } = await sb.from(table).update(payload).eq("id", id);
    if (error) {
      console.warn(`[Timing] Could not persist ${kind} timing (local fallback kept):`, error.message);
      return false;
    }
    return true;
  } catch (error) {
    console.warn(`[Timing] Could not persist ${kind} timing (local fallback kept):`, error);
    return false;
  }
}
