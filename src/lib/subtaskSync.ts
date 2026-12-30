"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import type { Subtask } from "@/components/SubtaskList";
import { supabaseBrowser } from "@/lib/supabase/client";
import {
  awardSubtaskPoints,
  registerCompletedSubtasks,
  registerCompletedTasks,
  showNoticeToast,
} from "@/lib/gamification";
import { triggerCompanionReaction } from "@/lib/companion";
import { getPriorityReward } from "@/lib/rewardsPolicy";
import { persistTiming } from "@/lib/taskTiming";

type SubtaskTask = { id: string; priority?: string; status?: string; subtasks: Subtask[] };

type Options<T extends SubtaskTask> = {
  getTasks: () => T[];
  setTasks: (updater: (prev: T[]) => T[]) => void;
  onError: (message: string) => void;
};

const FLUSH_DEBOUNCE_MS = 180;

/**
 * Serializes per-task subtask writes, batches rapid toggles, protects pending
 * local state from background reloads, and rolls back failed writes safely.
 */
export function useSubtaskSync<T extends SubtaskTask>(options: Options<T>) {
  const sb = useMemo(() => supabaseBrowser(), []);

  const getTasksRef = useRef(options.getTasks);
  const setTasksRef = useRef(options.setTasks);
  const onErrorRef = useRef(options.onError);
  getTasksRef.current = options.getTasks;
  setTasksRef.current = options.setTasks;
  onErrorRef.current = options.onError;

  // Last state confirmed by the database, used for rollback on real failures.
  const committedRef = useRef<Map<string, Map<string, boolean>>>(new Map());
  // Subtask ids waiting to be persisted, grouped by parent task.
  const dirtyRef = useRef<Map<string, Set<string>>>(new Map());
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const queuesRef = useRef<Map<string, Promise<void>>>(new Map());
  const activeRef = useRef<Set<string>>(new Set());
  const finishingRef = useRef<Set<string>>(new Set());

  const setCommittedTask = useCallback((taskId: string, subtasks: Subtask[]) => {
    const map = new Map<string, boolean>();
    for (const sub of subtasks ?? []) {
      if (sub.id) map.set(sub.id, Boolean(sub.done));
    }
    committedRef.current.set(taskId, map);
  }, []);

  const isTaskPending = useCallback((taskId: string) => {
    if (activeRef.current.has(taskId)) return true;
    if (timersRef.current.has(taskId)) return true;
    const dirty = dirtyRef.current.get(taskId);
    return !!dirty && dirty.size > 0;
  }, []);

  const flushTask = useCallback(
    async (taskId: string) => {
      activeRef.current.add(taskId);
      try {
        while (true) {
          const dirty = dirtyRef.current.get(taskId);
          if (!dirty || dirty.size === 0) break;
          const entries = Array.from(dirty);
          dirty.clear();
          if (dirty.size === 0) dirtyRef.current.delete(taskId);

          for (const subId of entries) {
            const task = getTasksRef.current().find((t) => t.id === taskId);
            const sub = task?.subtasks?.find((s) => s.id === subId);
            if (!sub) continue;

            const desired = Boolean(sub.done);
            let committed = committedRef.current.get(taskId);
            if (!committed) {
              committed = new Map<string, boolean>();
              committedRef.current.set(taskId, committed);
            }
            if (!committed.has(subId)) committed.set(subId, !desired);
            const previous = committed.get(subId) as boolean;
            if (previous === desired) continue;

            const { data: updatedRows, error } = await sb
              .from("subtasks")
              .update({ done: desired })
              .eq("id", subId)
              .eq("task_id", taskId)
              .select("id");

            if (error || !updatedRows || updatedRows.length === 0) {
              const message =
                error?.message ?? "Subtask not found or permission denied.";
              console.error("[Subtasks] Failed to update subtask:", error ?? message);

              const hasNewer = dirtyRef.current.get(taskId)?.has(subId) ?? false;
              if (!hasNewer) {
                // Roll back only this subtask to the last DB-confirmed value.
                setTasksRef.current((prev) =>
                  prev.map((t) =>
                    t.id !== taskId
                      ? t
                      : {
                          ...t,
                          subtasks: (t.subtasks ?? []).map((s) =>
                            s.id === subId ? { ...s, done: previous } : s
                          ),
                        }
                  )
                );
              }
              onErrorRef.current(`Failed to update subtask: ${message}`);
              showNoticeToast(
                "Subtask update failed — change reverted.",
                "Could not save"
              );
              continue;
            }

            committed.set(subId, desired);
            const delta = awardSubtaskPoints(
              subId,
              desired,
              desired ? "Subtask completed" : "Subtask undone",
              getPriorityReward(task?.priority)
            );
            if (desired && delta > 0) {
              triggerCompanionReaction("Subtask complete! High paw! 🐾");
            }
          }
        }
      } finally {
        activeRef.current.delete(taskId);
      }
    },
    [sb]
  );

  const enqueueFlush = useCallback(
    (taskId: string) => {
      const previous = queuesRef.current.get(taskId) ?? Promise.resolve();
      const next = previous
        .then(() => flushTask(taskId))
        .catch((err) => {
          console.error("[Subtasks] Unexpected sync failure:", err);
        });
      queuesRef.current.set(taskId, next);
      void next.finally(() => {
        if (queuesRef.current.get(taskId) === next) {
          queuesRef.current.delete(taskId);
        }
      });
    },
    [flushTask]
  );

  useEffect(() => {
    return () => {
      for (const [taskId, timer] of timersRef.current) {
        clearTimeout(timer);
        enqueueFlush(taskId);
      }
      timersRef.current.clear();
    };
  }, [enqueueFlush]);

  const scheduleFlush = useCallback(
    (taskId: string) => {
      const existing = timersRef.current.get(taskId);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        timersRef.current.delete(taskId);
        enqueueFlush(taskId);
      }, FLUSH_DEBOUNCE_MS);
      timersRef.current.set(taskId, timer);
    },
    [enqueueFlush]
  );

  const toggleSubtask = useCallback(
    (taskId: string, subId: string) => {
      const task = getTasksRef.current().find((t) => t.id === taskId);
      const sub = task?.subtasks?.find((s) => s.id === subId);
      if (!sub) return;

      const currentDone = Boolean(sub.done);
      const nextDone = !currentDone;

      let committed = committedRef.current.get(taskId);
      if (!committed) {
        committed = new Map<string, boolean>();
        committedRef.current.set(taskId, committed);
      }
      if (!committed.has(subId)) committed.set(subId, currentDone);

      setTasksRef.current((prev) =>
        prev.map((t) =>
          t.id !== taskId
            ? t
            : {
                ...t,
                subtasks: (t.subtasks ?? []).map((s) =>
                  s.id === subId
                    ? {
                        ...s,
                        done: nextDone,
                        ...(nextDone ? { timer_started_at: null, timer_paused_at: null } : {}),
                      }
                    : s
                ),
              }
        )
      );
      if (nextDone) {
        void persistTiming("subtask", subId, {
          timer_started_at: null,
          timer_paused_at: null,
        });
      }

      let dirty = dirtyRef.current.get(taskId);
      if (!dirty) {
        dirty = new Set<string>();
        dirtyRef.current.set(taskId, dirty);
      }
      dirty.add(subId);
      scheduleFlush(taskId);
    },
    [scheduleFlush]
  );

  const waitForTaskIdle = useCallback(
    async (taskId: string) => {
      while (true) {
        const timer = timersRef.current.get(taskId);
        if (timer) {
          clearTimeout(timer);
          timersRef.current.delete(taskId);
          enqueueFlush(taskId);
        }
        const queued = queuesRef.current.get(taskId);
        if (queued) await queued;
        if (!isTaskPending(taskId)) return;
        if (!activeRef.current.has(taskId) && !timersRef.current.has(taskId)) {
          enqueueFlush(taskId);
        }
      }
    },
    [enqueueFlush, isTaskPending]
  );

  const startSubtaskTimer = useCallback(
    (taskId: string, subId: string) => {
      const task = getTasksRef.current().find((t) => t.id === taskId);
      const sub = task?.subtasks?.find((s) => s.id === subId);
      if (!task || !sub || sub.done) return;
      const startedAt = new Date().toISOString();
      setTasksRef.current((prev) =>
        prev.map((t) =>
          t.id !== taskId
            ? t
            : {
                ...t,
                subtasks: (t.subtasks ?? []).map((s) =>
                  s.id === subId
                    ? { ...s, timer_started_at: startedAt, timer_paused_at: null }
                    : s
                ),
              }
        )
      );
      void persistTiming("subtask", subId, {
        timer_started_at: startedAt,
        timer_paused_at: null,
      });
    },
    []
  );

  const pauseSubtaskTimer = useCallback((taskId: string, subId: string) => {
    const task = getTasksRef.current().find((t) => t.id === taskId);
    const sub = task?.subtasks?.find((s) => s.id === subId);
    if (!task || !sub || sub.done) return;
    const startedMs = sub.timer_started_at ? Date.parse(sub.timer_started_at) : NaN;
    if (!Number.isFinite(startedMs)) return;
    const existingPausedMs = sub.timer_paused_at ? Date.parse(sub.timer_paused_at) : NaN;
    if (Number.isFinite(existingPausedMs) && existingPausedMs >= startedMs) return;
    const pausedAt = new Date().toISOString();
    setTasksRef.current((prev) =>
      prev.map((t) =>
        t.id !== taskId
          ? t
          : {
              ...t,
              subtasks: (t.subtasks ?? []).map((s) =>
                s.id === subId ? { ...s, timer_paused_at: pausedAt } : s
              ),
            }
      )
    );
    void persistTiming("subtask", subId, { timer_paused_at: pausedAt });
  }, []);

  const resumeSubtaskTimer = useCallback((taskId: string, subId: string) => {
    const task = getTasksRef.current().find((t) => t.id === taskId);
    const sub = task?.subtasks?.find((s) => s.id === subId);
    if (!task || !sub || sub.done) return;
    const startedMs = sub.timer_started_at ? Date.parse(sub.timer_started_at) : NaN;
    const pausedMs = sub.timer_paused_at ? Date.parse(sub.timer_paused_at) : NaN;
    if (!Number.isFinite(startedMs) || !Number.isFinite(pausedMs) || pausedMs < startedMs) return;
    const elapsedMs = Math.max(0, pausedMs - startedMs);
    const resumedStartedAt = new Date(Date.now() - elapsedMs).toISOString();
    setTasksRef.current((prev) =>
      prev.map((t) =>
        t.id !== taskId
          ? t
          : {
              ...t,
              subtasks: (t.subtasks ?? []).map((s) =>
                s.id === subId
                  ? { ...s, timer_started_at: resumedStartedAt, timer_paused_at: null }
                  : s
              ),
            }
      )
    );
    void persistTiming("subtask", subId, {
      timer_started_at: resumedStartedAt,
      timer_paused_at: null,
    });
  }, []);

  const finishSubtaskTimer = useCallback(
    async (
      taskId: string,
      subId: string,
      completion: { reward: number; label: string; actualMinutes: number }
    ): Promise<{ ok: boolean; awarded: number; error: string | null }> => {
      const finishKey = `${taskId}:${subId}`;
      if (finishingRef.current.has(finishKey)) {
        return { ok: false, awarded: 0, error: null };
      }
      finishingRef.current.add(finishKey);
      try {
        await waitForTaskIdle(taskId);
        const latestTask = getTasksRef.current().find((t) => t.id === taskId);
        const latestSub = latestTask?.subtasks?.find((s) => s.id === subId);
        if (!latestTask || !latestSub || latestSub.done) {
          return { ok: false, awarded: 0, error: null };
        }

        const previousStarted = latestSub.timer_started_at ?? null;
        const previousPaused = latestSub.timer_paused_at ?? null;
        const previousActual = latestSub.actual_minutes ?? null;

        setTasksRef.current((prev) =>
          prev.map((t) =>
            t.id !== taskId
              ? t
              : {
                  ...t,
                  subtasks: (t.subtasks ?? []).map((s) =>
                    s.id === subId
                      ? {
                          ...s,
                          done: true,
                          timer_started_at: null,
                          timer_paused_at: null,
                          actual_minutes: completion.actualMinutes,
                        }
                      : s
                  ),
                }
          )
        );

        const { data: updatedRows, error } = await sb
          .from("subtasks")
          .update({ done: true })
          .eq("id", subId)
          .eq("task_id", taskId)
          .select("id");

        if (error || !updatedRows || updatedRows.length === 0) {
          const message =
            error?.message ?? "Subtask not found or permission denied.";
          console.error("[Subtasks] Failed to finish timed subtask:", error ?? message);
          setTasksRef.current((prev) =>
            prev.map((t) =>
              t.id !== taskId
                ? t
                : {
                    ...t,
                    subtasks: (t.subtasks ?? []).map((s) =>
                      s.id === subId
                        ? {
                            ...s,
                            done: false,
                            timer_started_at: previousStarted,
                            timer_paused_at: previousPaused,
                            actual_minutes: previousActual,
                          }
                        : s
                    ),
                  }
            )
          );
          return { ok: false, awarded: 0, error: message };
        }

        let committed = committedRef.current.get(taskId);
        if (!committed) {
          committed = new Map<string, boolean>();
          committedRef.current.set(taskId, committed);
        }
        committed.set(subId, true);

        void persistTiming("subtask", subId, {
          timer_started_at: null,
          timer_paused_at: null,
          actual_minutes: completion.actualMinutes,
        });
        const awarded = awardSubtaskPoints(
          subId,
          true,
          completion.label,
          completion.reward
        );
        if (awarded > 0) {
          triggerCompanionReaction("Subtask complete! High paw! 🐾");
        }
        return { ok: true, awarded, error: null };
      } catch (err) {
        const message = err instanceof Error ? err.message : "Could not finish subtask.";
        console.error("[Subtasks] Timed finish failed:", err);
        setTasksRef.current((prev) =>
          prev.map((t) =>
            t.id !== taskId
              ? t
              : {
                  ...t,
                  subtasks: (t.subtasks ?? []).map((s) =>
                    s.id === subId ? { ...s, done: false } : s
                  ),
                }
          )
        );
        return { ok: false, awarded: 0, error: message };
      } finally {
        finishingRef.current.delete(finishKey);
      }
    },
    [sb, waitForTaskIdle]
  );

  /**
   * Merges server data into local state without clobbering tasks that still
   * have local subtask writes pending. Returns the merged task list.
   */
  const applyServerTasks = useCallback(
    (serverTasks: T[]): T[] => {
      const current = getTasksRef.current();
      const merged = serverTasks.map((serverTask) => {
        if (isTaskPending(serverTask.id)) {
          const local = current.find((t) => t.id === serverTask.id);
          return local ?? serverTask;
        }
        setCommittedTask(serverTask.id, serverTask.subtasks ?? []);
        return serverTask;
      });

      // Only seed rewards from server-confirmed completed items.
      registerCompletedSubtasks(
        serverTasks.flatMap((task) =>
          (task.subtasks ?? [])
            .filter((sub) => sub.done && sub.id)
            .map((sub) => sub.id)
        )
      );
      registerCompletedTasks(
        serverTasks.filter((task) => task.status === "completed").map((task) => task.id)
      );

      setTasksRef.current(() => merged);
      return merged;
    },
    [isTaskPending, setCommittedTask]
  );

  const syncTaskSubtasks = useCallback(
    (taskId: string, subtasks: Subtask[]) => {
      setCommittedTask(taskId, subtasks);
    },
    [setCommittedTask]
  );

  return {
    toggleSubtask,
    startSubtaskTimer,
    pauseSubtaskTimer,
    resumeSubtaskTimer,
    finishSubtaskTimer,
    applyServerTasks,
    syncTaskSubtasks,
    waitForTaskIdle,
  };
}
