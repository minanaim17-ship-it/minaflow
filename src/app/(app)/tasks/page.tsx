"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { readCache, writeCache } from "@/lib/cache";
import { awardTaskPoints, reverseTaskPoints } from "@/lib/gamification";
import { triggerCompanionReaction } from "@/lib/companion";
import { triggerSoloCompletionAvatar } from "@/lib/avatarEvents";
import { scheduleSocialSync } from "@/lib/social";
import { prefersReducedMotion } from "@/lib/automotiveFx";
import { announceRobotArm, announceTaskCreatedFx, taskRect } from "@/lib/mechFx";
import { EngineTempGauge, GearLoader } from "@/components/MechSuite";
import { useSubtaskSync } from "@/lib/subtaskSync";
import {
  LOCKED_PLACEHOLDER,
  decryptField,
  decryptNullable,
  encryptField,
  encryptNullable,
  initE2EE,
  isE2EEEnabled,
  isE2EELocked,
  useE2EE,
} from "@/lib/e2ee";
import SubtaskList, { type Subtask } from "@/components/SubtaskList";
import ProtectedText from "@/components/ProtectedText";
import RewardTimerButton from "@/components/RewardTimerButton";
import { EngineeringMiniGauge } from "@/components/EngineeringThemeUI";
import {
  calculateTimedReward,
  elapsedMinutesSince,
  getPriorityReward,
  getSubtaskEstimatedMinutes,
  getTaskEstimatedMinutes,
} from "@/lib/rewardsPolicy";
import {
  fetchSubtaskTimingMap,
  forgetTiming,
  persistTiming,
  resolveTiming,
} from "@/lib/taskTiming";
import {
  PlusIcon,
  SearchIcon,
  ListIcon,
  LayoutGridIcon,
  CalendarIcon,
  ClockIcon,
  CheckIcon,
  TrashIcon,
  EditIcon,
  XIcon,
  RepeatIcon,
  TagIcon,
  AlertTriangleIcon,
} from "@/components/Icons";

type Status = "todo" | "in_progress" | "completed";
type Prio = "low" | "medium" | "high" | "urgent";
type Sub = Subtask;
type Task = {
  id: string;
  title: string;
  description: string | null;
  notes: string | null;
  category: string | null;
  due_date: string | null;
  priority: Prio;
  status: Status;
  estimated_minutes: number | null;
  actual_minutes: number | null;
  timer_started_at?: string | null;
  recurrence: string | null;
  project_id: string | null;
  created_at: string;
  subtasks: Sub[];
};
type Project = { id: string; name: string };
type Draft = {
  id?: string;
  title: string;
  description: string;
  notes: string;
  category: string;
  due_date: string;
  priority: Prio;
  status: Status;
  est: string;
  act: string;
  recurrence: string;
  project_id: string;
  subtasks: Sub[];
};

const PRIO: Prio[] = ["low", "medium", "high", "urgent"];
const RANK: Record<Prio, number> = { low: 0, medium: 1, high: 2, urgent: 3 };
const STATUS: { id: Status; label: string; color: string }[] = [
  { id: "todo", label: "To Do", color: "bg-slate-400" },
  { id: "in_progress", label: "In Progress", color: "bg-accentLight" },
  { id: "completed", label: "Completed", color: "bg-ok" },
];
const PRIO_STYLES: Record<Prio, { label: string; badge: string }> = {
  low: { label: "Low", badge: "bg-slate-800/60 text-slate-400 border-white/5" },
  medium: { label: "Medium", badge: "bg-ok/10 text-ok border-ok/20" },
  high: { label: "High", badge: "bg-warn/10 text-warn border-warn/20" },
  urgent: { label: "Urgent", badge: "bg-bad/10 text-bad border-bad/20" },
};

const iso = (d: Date) => d.toLocaleDateString("en-CA");
const TODAY = () => iso(new Date());

function parseEstimateInput(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const n = parseInt(trimmed, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function uid() {
  if (typeof crypto !== "undefined") {
    if (typeof crypto.randomUUID === "function") {
      try { return crypto.randomUUID(); } catch { /* ignore */ }
    }
    if (typeof crypto.getRandomValues === "function") {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function nextDue(due: string, rec: string) {
  const d = new Date(due + "T00:00:00");
  if (rec === "daily") d.setDate(d.getDate() + 1);
  else if (rec === "weekly") d.setDate(d.getDate() + 7);
  else d.setMonth(d.getMonth() + 1);
  return iso(d);
}

const blank = (): Draft => ({
  title: "",
  description: "",
  notes: "",
  category: "",
  due_date: "",
  priority: "medium",
  status: "todo",
  est: "",
  act: "",
  recurrence: "",
  project_id: "",
  subtasks: [],
});

function TaskSkeleton() {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2 px-1 text-xs text-mute">
        <GearLoader size={26} />
        <span>Loading tasks...</span>
      </div>
      {[1, 2, 3, 4].map((i) => (
        <div key={i} className="card p-3.5 flex items-center gap-3">
          <div className="skeleton h-5 w-5 rounded-lg shrink-0" />
          <div className="flex-1 space-y-2">
            <div className="skeleton h-4 w-3/4 rounded" />
            <div className="skeleton h-3 w-1/3 rounded" />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function Tasks() {
  const sb = useMemo(() => supabaseBrowser(), []);
  const e2ee = useE2EE();
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [err, setErr] = useState("");
  const [quick, setQuick] = useState("");
  const [view, setView] = useState<"list" | "board">("list");
  const [q, setQ] = useState("");
  const [fPrio, setFPrio] = useState("");
  const [taskTab, setTaskTab] = useState<"all" | "active" | "done">("all");
  const [fCat, setFCat] = useState("");
  const [fDate, setFDate] = useState("");
  const [sort, setSort] = useState("created");
  const [removingIds, setRemovingIds] = useState<Set<string>>(() => new Set());
  const [removingSubIdx, setRemovingSubIdx] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [newSub, setNewSub] = useState("");
  const [newSubEst, setNewSubEst] = useState("");
  const [quickEst, setQuickEst] = useState("");
  const [saving, setSaving] = useState(false);
  const [, startTransition] = useTransition();
  const finishingTaskRef = useRef<Set<string>>(new Set());
  const finishHandledRef = useRef(false);

  const tasksRef = useRef<Task[]>([]);
  const applyTasks = useCallback(
    (updater: Task[] | ((prev: Task[]) => Task[])) => {
      const prev = tasksRef.current;
      const next = typeof updater === "function" ? updater(prev) : updater;
      tasksRef.current = next;
      setTasks(next);
    },
    []
  );
  useEffect(() => {
    tasksRef.current = tasks ?? [];
  }, [tasks]);

  // Finish an active task/subtask timer handed off by the floating timer island.
  useEffect(() => {
    if (finishHandledRef.current || !tasks) return;
    const params = new URLSearchParams(window.location.search);
    const finish = params.get("finish");
    if (!finish) return;
    finishHandledRef.current = true;
    window.history.replaceState({}, "", window.location.pathname);
    if (finish.startsWith("task:")) {
      const id = finish.slice(5);
      const t = tasks.find((x) => x.id === id);
      if (t?.timer_started_at) void finishTaskTimer(t);
    } else if (finish.startsWith("subtask:")) {
      const id = finish.slice(8);
      for (const t of tasks) {
        const sub = t.subtasks.find((s) => s.id === id);
        if (sub) {
          if (sub.timer_started_at) void handleFinishSubtask(t, sub);
          break;
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks]);

  const {
    toggleSubtask,
    startSubtaskTimer,
    pauseSubtaskTimer,
    resumeSubtaskTimer,
    finishSubtaskTimer,
    applyServerTasks,
    syncTaskSubtasks,
    waitForTaskIdle,
  } = useSubtaskSync<Task>({
    getTasks: () => tasksRef.current,
    setTasks: (updater) => applyTasks(updater),
    onError: (message) => setErr(message),
  });

  // Load once; mutations update state optimistically instead of re-fetching
  const load = useCallback(async () => {
    await initE2EE();
    const [t, p, subTiming] = await Promise.all([
      sb.from("tasks").select("*, subtasks(id,title,done)").order("created_at", { ascending: false }),
      sb.from("projects").select("id,name").order("name"),
      fetchSubtaskTimingMap(),
    ]);
    if (t.error) { setErr(t.error.message); return; }
    const decrypted = await Promise.all(
      ((t.data as Task[]) ?? []).map(async (task) => {
        const timing = resolveTiming("task", task.id, task);
        const subtasks = await Promise.all(
          (task.subtasks ?? []).map(async (sub) => ({
            ...sub,
            ...(sub.id
              ? resolveTiming("subtask", sub.id, subTiming.get(sub.id) ?? sub)
              : {}),
            title: await decryptField(sub.title),
          }))
        );
        return {
          ...task,
          ...timing,
          title: await decryptField(task.title),
          description: await decryptNullable(task.description),
          notes: await decryptNullable(task.notes),
          subtasks,
        };
      })
    );
    const merged = applyServerTasks(decrypted);
    if (!isE2EEEnabled()) writeCache("tasks", merged);
    if (p.data) setProjects(p.data);
  }, [applyServerTasks, sb]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await initE2EE();
      if (cancelled) return;
      if (isE2EELocked()) {
        setTasks(null);
      } else if (!isE2EEEnabled()) {
        const cached = readCache<Task[]>("tasks");
        if (cached) setTasks(cached);
      }
      if (!cancelled) await load();
    })();
    return () => {
      cancelled = true;
    };
  }, [load, e2ee.epoch]);

  // ── Quick Add ─────────────────────────────────────────────────────────────
  async function quickAdd(e: React.FormEvent) {
    e.preventDefault();
    const title = quick.trim();
    if (!title) return;
    if (isE2EELocked()) {
      setErr("Unlock Privacy Lock in Edit Profile to add encrypted tasks.");
      return;
    }
    let dbTitle: string;
    try {
      dbTitle = await encryptField(title);
    } catch (err) {
      setErr(err instanceof Error ? err.message : "Could not encrypt task title.");
      return;
    }
    const tempId = uid();
    const estimatedMinutes = parseEstimateInput(quickEst);
    const optimistic: Task = {
      id: tempId,
      title,
      description: null,
      notes: null,
      category: null,
      due_date: null,
      priority: "medium",
      status: "todo",
      estimated_minutes: estimatedMinutes,
      actual_minutes: null,
      timer_started_at: null,
      recurrence: null,
      project_id: null,
      created_at: new Date().toISOString(),
      subtasks: [],
    };
    startTransition(() => setTasks((prev) => [optimistic, ...(prev ?? [])]));
    announceTaskCreatedFx(tempId);
    setQuick("");
    setQuickEst("");
    const { data, error } = await sb
      .from("tasks")
      .insert({ title: dbTitle, estimated_minutes: estimatedMinutes })
      .select("id,created_at")
      .single();
    if (error) {
      setErr(error.message);
      setTasks((prev) => prev?.filter((t) => t.id !== tempId) ?? null);
      setQuick(title);
      return;
    }
    setTasks((prev) =>
      prev?.map((t) =>
        t.id === tempId
          ? {
              ...t,
              id: data.id,
              created_at: data.created_at,
              ...resolveTiming("task", data.id, { estimated_minutes: estimatedMinutes }),
            }
          : t
      ) ?? null
    );
    scheduleSocialSync({ stats: true });
  }

  // ── Recurrence helper ─────────────────────────────────────────────────────
  async function createNextRecurrence(t: Task) {
    if (!t.recurrence || !t.due_date) return;
    const hasLockedFields =
      t.title === LOCKED_PLACEHOLDER ||
      t.description === LOCKED_PLACEHOLDER ||
      t.notes === LOCKED_PLACEHOLDER ||
      t.subtasks.some((sub) => sub.title === LOCKED_PLACEHOLDER);
    if (isE2EELocked() || hasLockedFields) {
      setErr("Unlock Privacy Lock to create the next recurring task.");
      return;
    }
    try {
      const { data } = await sb
        .from("tasks")
        .insert({
          title: await encryptField(t.title),
          description: await encryptNullable(t.description),
          notes: await encryptNullable(t.notes),
          category: t.category,
          priority: t.priority,
          project_id: t.project_id,
          estimated_minutes: t.estimated_minutes,
          recurrence: t.recurrence,
          due_date: nextDue(t.due_date, t.recurrence),
        })
        .select("*, subtasks(title,done)")
        .single();
      if (data) {
        const inserted = data as Task;
        const nextSubtasks: Sub[] = [];
        if (t.subtasks.length) {
          const encryptedSubs = await Promise.all(
            t.subtasks.map(async (sub) => {
              const subId = uid();
              return {
                row: {
                  id: subId,
                  task_id: inserted.id,
                  title: await encryptField(sub.title),
                  done: false,
                },
                plain: {
                  id: subId,
                  title: sub.title,
                  done: false,
                  estimated_minutes: sub.estimated_minutes ?? null,
                },
              };
            })
          );
          const { error: subErr } = await sb
            .from("subtasks")
            .insert(encryptedSubs.map((item) => item.row));
          if (subErr) throw new Error(subErr.message);
          for (const item of encryptedSubs) {
            void persistTiming("subtask", item.plain.id, {
              estimated_minutes: item.plain.estimated_minutes,
            });
          }
          nextSubtasks.push(...encryptedSubs.map((item) => item.plain));
        }
        const insertedTiming = resolveTiming("task", inserted.id, inserted);
        const nextTask: Task = {
          ...inserted,
          ...insertedTiming,
          title: await decryptField(inserted.title),
          description: await decryptNullable(inserted.description),
          notes: await decryptNullable(inserted.notes),
          subtasks: nextSubtasks,
        };
        setTasks((prev) => [nextTask, ...(prev ?? [])]);
      }
    } catch (err) {
      setErr(err instanceof Error ? err.message : "Could not create recurring task.");
    }
  }

  // ── Status toggle ─────────────────────────────────────────────────────────
  async function setStatus(t: Task, s: Status) {
    if (t.status === s) return;
    const done = s === "completed";
    const wasCompleted = t.status === "completed";
    const clearTimer = done || wasCompleted;
    // Optimistic
    setTasks((prev) =>
      prev?.map((x) =>
        x.id === t.id
          ? { ...x, status: s, ...(clearTimer ? { timer_started_at: null } : {}) }
          : x
      ) ?? null
    );
    const { error } = await sb
      .from("tasks")
      .update({ status: s, completed_at: done ? new Date().toISOString() : null })
      .eq("id", t.id);
    if (error) {
      setErr(error.message);
      setTasks((prev) =>
        prev?.map((x) =>
          x.id === t.id
            ? { ...x, status: t.status, timer_started_at: t.timer_started_at ?? null }
            : x
        ) ?? null
      );
      return;
    }
    if (clearTimer) {
      void persistTiming("task", t.id, { timer_started_at: null });
    }
    if (done && !wasCompleted) {
      awardTaskPoints(t.id, getPriorityReward(t.priority), "Task completed");
      triggerCompanionReaction("Task complete! You did it! 🎉");
      triggerSoloCompletionAvatar("task");
    } else if (!done && wasCompleted) {
      reverseTaskPoints(t.id, "Task undone");
    }
    if (done && t.recurrence && t.due_date) {
      await createNextRecurrence(t);
    }
    scheduleSocialSync({ stats: true });
  }

  // ── Timed task / subtask actions ──────────────────────────────────────────
  function startTaskTimer(t: Task) {
    if (t.status === "completed" || !t.id) return;
    const startedAt = new Date().toISOString();
    setTasks((prev) =>
      prev?.map((x) => (x.id === t.id ? { ...x, timer_started_at: startedAt } : x)) ?? null
    );
    void persistTiming("task", t.id, { timer_started_at: startedAt });
  }

  async function finishTaskTimer(t: Task) {
    const startedAt = t.timer_started_at;
    if (!startedAt || t.status === "completed" || !t.id) return;
    if (finishingTaskRef.current.has(t.id)) return;
    finishingTaskRef.current.add(t.id);
    const elapsedMinutes = elapsedMinutesSince(startedAt);
    const estimatedMinutes = getTaskEstimatedMinutes(t.estimated_minutes);
    const result = calculateTimedReward(
      getPriorityReward(t.priority),
      estimatedMinutes,
      elapsedMinutes
    );
    const actualMinutes = Math.max(1, Math.round(elapsedMinutes));
    const previous = t;

    setTasks((prev) =>
      prev?.map((x) =>
        x.id === t.id
          ? {
              ...x,
              status: "completed",
              timer_started_at: null,
              actual_minutes: actualMinutes,
            }
          : x
      ) ?? null
    );

    try {
      const { error } = await sb
        .from("tasks")
        .update({
          status: "completed",
          completed_at: new Date().toISOString(),
          actual_minutes: actualMinutes,
        })
        .eq("id", t.id);
      if (error) {
        setErr(error.message);
        setTasks((prev) =>
          prev?.map((x) => (x.id === t.id ? previous : x)) ?? null
        );
        return;
      }
      void persistTiming("task", t.id, {
        timer_started_at: null,
        actual_minutes: actualMinutes,
      });
      const awarded = awardTaskPoints(t.id, result.reward, result.label);
      if (awarded > 0) {
        triggerCompanionReaction("Task complete! You did it! 🎉");
        triggerSoloCompletionAvatar("task");
      }
      if (t.recurrence && t.due_date) {
        await createNextRecurrence({
          ...t,
          status: "completed",
          timer_started_at: null,
          actual_minutes: actualMinutes,
        });
      }
      scheduleSocialSync({ stats: true });
    } finally {
      finishingTaskRef.current.delete(t.id);
    }
  }

  function handleStartSubtask(t: Task, sub: Sub) {
    if (!sub.id || sub.done) return;
    startSubtaskTimer(t.id, sub.id);
  }

  function handlePauseSubtask(t: Task, sub: Sub) {
    if (!sub.id || sub.done || !sub.timer_started_at) return;
    pauseSubtaskTimer(t.id, sub.id);
  }

  function handleResumeSubtask(t: Task, sub: Sub) {
    if (!sub.id || sub.done || !sub.timer_started_at || !sub.timer_paused_at) return;
    resumeSubtaskTimer(t.id, sub.id);
  }

  async function handleFinishSubtask(t: Task, sub: Sub) {
    if (!sub.id || sub.done || !sub.timer_started_at) return;
    const startedMs = Date.parse(sub.timer_started_at);
    const pausedMs = sub.timer_paused_at ? Date.parse(sub.timer_paused_at) : NaN;
    const elapsedUntil =
      Number.isFinite(pausedMs) && Number.isFinite(startedMs) && pausedMs >= startedMs
        ? pausedMs
        : Date.now();
    const elapsedMinutes = elapsedMinutesSince(sub.timer_started_at, elapsedUntil);
    const estimatedMinutes = getSubtaskEstimatedMinutes(sub.estimated_minutes);
    const result = calculateTimedReward(
      getPriorityReward(t.priority),
      estimatedMinutes,
      elapsedMinutes
    );
    const res = await finishSubtaskTimer(t.id, sub.id, {
      reward: result.reward,
      label: result.label,
      actualMinutes: Math.max(1, Math.round(elapsedMinutes)),
    });
    if (res.error) setErr(res.error);
  }

  // ── Delete ────────────────────────────────────────────────────────────────
  async function remove(t: Task) {
    if (!confirm(`Delete "${t.title}" and its subtasks? This cannot be undone.`)) return;
    announceRobotArm("sweep", taskRect(t.id));
    setDraft(null);
    setRemovingIds((prev) => new Set(prev).add(t.id));
    await new Promise((resolve) =>
      window.setTimeout(resolve, prefersReducedMotion() ? 0 : 280)
    );
    setTasks((prev) => prev?.filter((x) => x.id !== t.id) ?? null);
    setRemovingIds((prev) => {
      const next = new Set(prev);
      next.delete(t.id);
      return next;
    });
    const { error } = await sb.from("tasks").delete().eq("id", t.id);
    if (error) {
      setErr(error.message);
      load(); // restore on failure
      return;
    }
    scheduleSocialSync({ stats: true });
  }

  function removeDraftSub(index: number) {
    if (removingSubIdx !== null) return;
    if (prefersReducedMotion()) {
      setDraft((d) => (d ? { ...d, subtasks: d.subtasks.filter((_, j) => j !== index) } : d));
      return;
    }
    setRemovingSubIdx(index);
    window.setTimeout(() => {
      setDraft((d) => (d ? { ...d, subtasks: d.subtasks.filter((_, j) => j !== index) } : d));
      setRemovingSubIdx(null);
    }, 240);
  }

  // ── Edit modal ────────────────────────────────────────────────────────────
  function edit(t: Task) {
    const hasLockedFields =
      t.title === LOCKED_PLACEHOLDER ||
      t.description === LOCKED_PLACEHOLDER ||
      t.notes === LOCKED_PLACEHOLDER ||
      t.subtasks.some((sub) => sub.title === LOCKED_PLACEHOLDER);
    if (hasLockedFields) {
      setErr("Unlock Privacy Lock in Edit Profile to edit this task.");
      return;
    }
    setDraft({
      id: t.id,
      title: t.title,
      description: t.description ?? "",
      notes: t.notes ?? "",
      category: t.category ?? "",
      due_date: t.due_date ?? "",
      priority: t.priority,
      status: t.status,
      est: t.estimated_minutes?.toString() ?? "",
      act: t.actual_minutes?.toString() ?? "",
      recurrence: t.recurrence ?? "",
      project_id: t.project_id ?? "",
      subtasks: t.subtasks.map((s) => ({ ...s })),
    });
  }

  // ── Save (create or update) ───────────────────────────────────────────────
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    if (!draft.title.trim()) return setErr("Task title is required.");
    if (draft.recurrence && !draft.due_date) return setErr("A recurring task needs a due date.");
    if (isE2EELocked()) return setErr("Unlock Privacy Lock in Edit Profile to save encrypted tasks.");
    const est = draft.est ? parseInt(draft.est) : null;
    const act = draft.act ? parseInt(draft.act) : null;
    if ((est !== null && (isNaN(est) || est < 0)) || (act !== null && (isNaN(act) || act < 0))) {
      return setErr("Durations must be positive numbers of minutes.");
    }
    setSaving(true);
    const plainRow = {
      title: draft.title.trim(),
      description: draft.description || null,
      notes: draft.notes || null,
      category: draft.category.trim() || null,
      due_date: draft.due_date || null,
      priority: draft.priority,
      status: draft.status,
      estimated_minutes: est,
      actual_minutes: act,
      recurrence: draft.recurrence || null,
      project_id: draft.project_id || null,
      completed_at: draft.status === "completed" ? new Date().toISOString() : null,
    };
    let dbRow: typeof plainRow;
    try {
      dbRow = {
        ...plainRow,
        title: await encryptField(plainRow.title),
        description: await encryptNullable(plainRow.description),
        notes: await encryptNullable(plainRow.notes),
      };
    } catch (err) {
      setSaving(false);
      setErr(err instanceof Error ? err.message : "Could not encrypt task.");
      return;
    }

    let id = draft.id;
    let error: { message: string } | null = null;
    const prevTask = draft.id ? tasks?.find((t) => t.id === draft.id) ?? null : null;
    const prevStatus = prevTask?.status ?? null;
    const clearingTimer = draft.status === "completed" || prevStatus === "completed";
    const draftSubs: Sub[] = draft.subtasks.map((s) => ({
      ...s,
      id: s.id ?? uid(),
      estimated_minutes:
        s.estimated_minutes != null && Number.isFinite(Number(s.estimated_minutes)) && Number(s.estimated_minutes) > 0
          ? Math.round(Number(s.estimated_minutes))
          : null,
    }));

    // Optimistic update for edits
    if (id) {
      await waitForTaskIdle(id);
      applyTasks((prev) =>
        prev.map((t) =>
          t.id === id
            ? {
                ...t,
                ...plainRow,
                timer_started_at: clearingTimer ? null : prevTask?.timer_started_at ?? null,
                subtasks: draftSubs,
              }
            : t
        )
      );
      const res = await sb.from("tasks").update(dbRow).eq("id", id);
      error = res.error;
      if (!error && clearingTimer) {
        void persistTiming("task", id, { timer_started_at: null });
      }
    } else {
      // For new tasks, insert first then patch in real id
      const tempId = uid();
      const optimistic: Task = {
        id: tempId,
        ...plainRow,
        timer_started_at: null,
        project_id: plainRow.project_id ?? null,
        created_at: new Date().toISOString(),
        subtasks: draftSubs,
      };
      applyTasks((prev) => [optimistic, ...prev]);
      announceTaskCreatedFx(tempId);
      setDraft(null);
      setSaving(false);
      setErr("");

      const r = await sb.from("tasks").insert(dbRow).select("id,created_at").single();
      error = r.error;
      const realId: string | undefined = r.data?.id;
      id = realId;
      if (!error && realId) {
        applyTasks((prev) =>
          prev.map((t) =>
            t.id === tempId ? { ...t, id: realId, created_at: r.data!.created_at } : t
          )
        );
      } else if (error) {
        applyTasks((prev) => prev.filter((t) => t.id !== tempId));
        setErr(error.message);
        setSaving(false);
        return;
      }
    }

    if (!error && id) {
      const taskId = id;
      const { data: existingRows, error: existingErr } = await sb
        .from("subtasks")
        .select("id")
        .eq("task_id", taskId);
      if (existingErr) {
        error = existingErr;
      } else {
        const existingIds = new Set(
          ((existingRows as { id: string }[] | null) ?? []).map((row) => row.id)
        );
        const draftIds = new Set(draftSubs.map((s) => s.id as string));
        const toDelete = Array.from(existingIds).filter((subId) => !draftIds.has(subId));
        try {
          const encryptedSubs = await Promise.all(
            draftSubs.map(async (s) => ({
              sub: s,
              title: await encryptField(s.title),
            }))
          );
          for (const { sub, title } of encryptedSubs) {
            const subId = sub.id as string;
            if (existingIds.has(subId)) {
              const { error: upErr } = await sb
                .from("subtasks")
                .update({ title, done: sub.done })
                .eq("id", subId)
                .eq("task_id", taskId);
              if (upErr) { error = upErr; break; }
              void persistTiming("subtask", subId, {
                estimated_minutes: sub.estimated_minutes ?? null,
                ...(sub.done ? { timer_started_at: null } : {}),
              });
            } else {
              const { error: insErr } = await sb
                .from("subtasks")
                .insert({ id: subId, task_id: taskId, title, done: sub.done });
              if (insErr) { error = insErr; break; }
              void persistTiming("subtask", subId, {
                estimated_minutes: sub.estimated_minutes ?? null,
                timer_started_at: null,
              });
            }
          }
          if (!error && toDelete.length) {
            const { error: delErr } = await sb
              .from("subtasks")
              .delete()
              .in("id", toDelete)
              .eq("task_id", taskId);
            if (delErr) error = delErr;
            else for (const deletedId of toDelete) forgetTiming("subtask", deletedId);
          }
        } catch (err) {
          error = { message: err instanceof Error ? err.message : "Could not encrypt subtasks." };
        }
        if (!error) syncTaskSubtasks(taskId, draftSubs);
      }
    }

    setSaving(false);
    if (error) { setErr(error.message); return; }
    if (id && prevStatus === "completed" && plainRow.status !== "completed") {
      reverseTaskPoints(id, "Task undone");
    } else if (id && prevStatus !== "completed" && plainRow.status === "completed") {
      awardTaskPoints(id, getPriorityReward(plainRow.priority), "Task completed");
      triggerCompanionReaction("Task complete! You did it! 🎉");
      triggerSoloCompletionAvatar("task");
    }
    scheduleSocialSync({ stats: true });
    setErr("");
    setDraft(null);
  }

  const cats = useMemo(
    () => [...new Set((tasks ?? []).map((t) => t.category).filter(Boolean))] as string[],
    [tasks]
  );

  const shown = useMemo(() => {
    const today = TODAY();
    const s = q.toLowerCase();
    const list = (tasks ?? []).filter(
      (t) =>
        (!s || t.title.toLowerCase().includes(s) || (t.description ?? "").toLowerCase().includes(s)) &&
        (!fPrio || t.priority === fPrio) &&
        (taskTab === "all" ||
          (taskTab === "done" ? t.status === "completed" : t.status !== "completed")) &&
        (!fCat || t.category === fCat) &&
        (!fDate ||
          (fDate === "today"
            ? t.due_date === today
            : fDate === "overdue"
            ? !!t.due_date && t.due_date < today && t.status !== "completed"
            : fDate === "upcoming"
            ? !!t.due_date && t.due_date > today
            : !t.due_date))
    );
    return list.sort((a, b) =>
      sort === "priority"
        ? RANK[b.priority] - RANK[a.priority]
        : sort === "created"
        ? b.created_at.localeCompare(a.created_at)
        : (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999")
    );
  }, [tasks, q, fPrio, taskTab, fCat, fDate, sort]);

  const today = TODAY();
  const shownCompleted = useMemo(
    () => shown.filter((t) => t.status === "completed").length,
    [shown]
  );

  const Card = ({ t }: { t: Task }) => {
    const overdue = !!t.due_date && t.due_date < today && t.status !== "completed";
    const dueToday = t.due_date === today;
    const subDone = t.subtasks.filter((s) => s.done).length;
    const prioInfo = PRIO_STYLES[t.priority];
    const isRemoving = removingIds.has(t.id);

    return (
      <div className={`mf-task-collapse ${isRemoving ? "is-removing" : ""}`}>
        <div className="mf-task-collapse-inner">
          <div
            draggable
            data-mf-task-card={t.id}
            data-mf-stamp
            onDragStart={(e) => e.dataTransfer.setData("id", t.id)}
            className={`group card card-hover mf-eng-hover relative flex flex-col gap-2.5 p-3.5 transition-all ${
              overdue ? "border-bad/40 bg-bad/[0.03]" : ""
            }`}
          >
            {overdue && (
              <span className="mf-temp-corner">
                <EngineTempGauge overdue />
              </span>
            )}
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => setStatus(t, t.status === "completed" ? "todo" : "completed")}
            className={`mf-check-box mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-lg border transition-all ${
              t.status === "completed"
                ? "is-checked border-accent bg-accent text-white"
                : "border-white/20 bg-surface hover:border-accent"
            }`}
            aria-label={`Toggle completion for ${t.title}`}
          >
            {t.status === "completed" && <CheckIcon className="mf-check-mark h-3.5 w-3.5" />}
          </button>

          <div className="flex-1 cursor-pointer" onClick={() => edit(t)}>
            <p
              className={`font-medium text-sm text-slate-100 transition ${
                t.status === "completed" ? "text-mute line-through" : "group-hover:text-accentLight"
              }`}
            >
              <ProtectedText text={t.title} />
            </p>
            {t.description && t.description !== LOCKED_PLACEHOLDER && (
              <p className="mt-0.5 line-clamp-1 text-xs text-mute/80">{t.description}</p>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <RewardTimerButton
              startedAt={t.timer_started_at}
              estimatedMinutes={getTaskEstimatedMinutes(t.estimated_minutes)}
              disabled={t.status === "completed"}
              onStart={() => startTaskTimer(t)}
              onFinish={() => void finishTaskTimer(t)}
            />
            <button
              onClick={() => edit(t)}
              className="opacity-0 group-hover:opacity-100 transition-opacity p-1 text-mute hover:text-white rounded-lg hover:bg-white/5"
              title="Edit task"
            >
              <EditIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs">
          <span className={`badge ${prioInfo.badge}`}>{prioInfo.label}</span>

          {t.due_date && (
            <span
              className={`badge ${
                overdue
                  ? "bg-bad/15 text-bad border-bad/30"
                  : dueToday
                  ? "bg-warn/15 text-warn border-warn/30"
                  : "bg-surface text-mute border-white/5"
              }`}
            >
              {overdue ? <AlertTriangleIcon className="h-3 w-3" /> : <CalendarIcon className="h-3 w-3" />}
              <span>{overdue ? "Overdue: " : ""}{t.due_date}</span>
            </span>
          )}

          {t.category && (
            <span className="badge bg-surface text-slate-300 border-white/5">
              <TagIcon className="h-3 w-3 text-mute" />
              <span>{t.category}</span>
            </span>
          )}

          {t.subtasks.length > 0 && (
            <span className="badge bg-surface text-mute border-white/5">
              <CheckIcon className="h-3 w-3" />
              <span>{subDone}/{t.subtasks.length}</span>
            </span>
          )}

          {t.recurrence && (
            <span className="badge bg-surface text-accentLight border-accent/20">
              <RepeatIcon className="h-3 w-3" />
              <span>{t.recurrence}</span>
            </span>
          )}

          <div className="ml-auto">
            <select
              aria-label="Status"
              className="rounded-lg border border-white/10 bg-surface px-2 py-0.5 text-[11px] text-mute outline-none hover:border-white/20 focus:border-accent"
              value={t.status}
              onChange={(e) => setStatus(t, e.target.value as Status)}
            >
              {STATUS.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
          </div>
        </div>

        <SubtaskList
          subtasks={t.subtasks}
          onToggle={(sub) => {
            if (sub.id) toggleSubtask(t.id, sub.id);
          }}
          onStartTimer={(sub) => handleStartSubtask(t, sub)}
          onFinishTimer={(sub) => void handleFinishSubtask(t, sub)}
          onPauseTimer={(sub) => handlePauseSubtask(t, sub)}
          onResumeTimer={(sub) => handleResumeSubtask(t, sub)}
        />
          </div>
        </div>
      </div>
    );
  };

  const set = (p: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...p } : d));

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-3">
            <span>Tasks</span>
            {shown.length > 0 && (
              <EngineeringMiniGauge
                value={Math.round((shownCompleted / shown.length) * 100)}
                label="Tasks"
                className="mf-eng-header-gauge"
              />
            )}
            {tasks !== null && (
              <span className="rounded-full bg-surface border border-white/10 px-2.5 py-0.5 text-xs font-medium text-mute">
                {shown.length} {shown.length === 1 ? "task" : "tasks"}
              </span>
            )}
          </h1>
          <p className="text-xs text-mute mt-0.5">Organize, prioritize, and track your daily work.</p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded-xl border border-white/10 bg-surface p-1">
            <button
              onClick={() => setView("list")}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition ${
                view === "list" ? "bg-accent text-white shadow-sm" : "text-mute hover:text-slate-200"
              }`}
            >
              <ListIcon className="h-3.5 w-3.5" />
              <span>List</span>
            </button>
            <button
              onClick={() => setView("board")}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition ${
                view === "board" ? "bg-accent text-white shadow-sm" : "text-mute hover:text-slate-200"
              }`}
            >
              <LayoutGridIcon className="h-3.5 w-3.5" />
              <span>Board</span>
            </button>
          </div>

          <button
            className="btn shadow-glow"
            onClick={() => {
              if (isE2EELocked()) {
                setErr("Unlock Privacy Lock in Edit Profile to create encrypted tasks.");
                return;
              }
              setDraft(blank());
            }}
          >
            <PlusIcon className="h-4 w-4" />
            <span>New Task</span>
          </button>
        </div>
      </div>

      {/* Quick Add */}
      <form onSubmit={quickAdd} className="relative flex items-center">
        <div className="pointer-events-none absolute left-3.5 text-mute">
          <PlusIcon className="h-4 w-4 text-accentLight" />
        </div>
        <input
          className="input pl-10 pr-48 py-3 bg-surface/80 shadow-sm"
          placeholder="Quick add: Type task title and press Enter..."
          value={quick}
          onChange={(e) => setQuick(e.target.value)}
        />
        <div className="absolute right-2 flex items-center gap-1">
          <input
            type="number"
            min={1}
            inputMode="numeric"
            value={quickEst}
            onChange={(e) => setQuickEst(e.target.value)}
            placeholder="30m"
            aria-label="Estimated minutes"
            className="w-16 rounded-lg border border-white/10 bg-card px-2 py-1.5 text-center text-xs text-mute outline-none focus:border-accent"
          />
          <kbd className="hidden sm:inline-block rounded border border-white/10 bg-card px-2 py-0.5 text-[10px] font-mono text-mute">↵ Enter</kbd>
          <button type="submit" className="btn py-1.5 px-3 text-xs">Add</button>
        </div>
      </form>

      {/* Filters */}
      <div className="space-y-2">
        <div
          className="mf-pill-tabs mf-pill-tabs-3 text-xs"
          role="tablist"
          aria-label="Filter tasks"
          style={
            {
              "--mf-pill-index": String(
                taskTab === "all" ? 0 : taskTab === "active" ? 1 : 2
              ),
            } as React.CSSProperties
          }
        >
          <span className="mf-pill-indicator" aria-hidden="true" />
          {(
            [
              { id: "all", label: "All" },
              { id: "active", label: "Active" },
              { id: "done", label: "Done" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={taskTab === t.id}
              onClick={() => setTaskTab(t.id)}
              className={`mf-pill-tab ${taskTab === t.id ? "is-active" : ""}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <div className="relative col-span-2">
            <div className="pointer-events-none absolute left-3 top-3 text-mute">
              <SearchIcon className="h-4 w-4" />
            </div>
            <input
              className="input pl-9"
              placeholder="Search tasks..."
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <select className="input" value={fPrio} onChange={(e) => setFPrio(e.target.value)} aria-label="Filter priority">
            <option value="">Priority: All</option>
            {PRIO.map((p) => <option key={p} value={p}>{p.charAt(0).toUpperCase() + p.slice(1)}</option>)}
          </select>
          <select className="input" value={fCat} onChange={(e) => setFCat(e.target.value)} aria-label="Filter category">
            <option value="">Category: All</option>
            {cats.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select className="input" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
            <option value="due">Sort: Due date</option>
            <option value="priority">Sort: Priority</option>
            <option value="created">Sort: Newest</option>
          </select>
        </div>
      </div>

      {err && (
        <div className="rounded-xl border border-bad/30 bg-bad/10 p-3 text-sm text-bad flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangleIcon className="h-4 w-4 shrink-0" />
            <span>{err}</span>
          </div>
          <button onClick={() => setErr("")} className="text-bad hover:opacity-75">
            <XIcon className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Task list / board */}
      {tasks === null ? (
        <TaskSkeleton />
      ) : tasks.length === 0 ? (
        <div className="card flex flex-col items-center justify-center py-12 text-center text-mute space-y-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface border border-white/5">
            <CheckIcon className="h-6 w-6" />
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-200">No tasks yet</p>
            <p className="text-xs text-mute mt-0.5">Use the quick add bar above to create your first task.</p>
          </div>
        </div>
      ) : shown.length === 0 ? (
        <div className="card py-8 text-center text-mute space-y-2">
          <p className="text-sm font-medium text-slate-300">No tasks match your filters</p>
          <button
            onClick={() => { setQ(""); setFPrio(""); setTaskTab("all"); setFCat(""); setFDate(""); }}
            className="text-xs text-accentLight hover:underline"
          >
            Clear all filters
          </button>
        </div>
      ) : view === "list" ? (
        <div className="space-y-2.5">
          {shown.map((t) => <Card key={t.id} t={t} />)}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          {STATUS.map((col) => {
            const colTasks = shown.filter((t) => t.status === col.id);
            return (
              <div
                key={col.id}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  const id = e.dataTransfer.getData("id");
                  const t = tasks.find((x) => x.id === id);
                  if (t) setStatus(t, col.id);
                }}
                className="flex flex-col rounded-2xl border border-white/5 bg-surface/50 p-3 min-h-[350px]"
              >
                <div className="flex items-center justify-between pb-3 px-1 border-b border-white/5 mb-3">
                  <div className="flex items-center gap-2">
                    <span className={`h-2.5 w-2.5 rounded-full ${col.color}`} />
                    <h2 className="text-sm font-semibold text-slate-200">{col.label}</h2>
                  </div>
                  <span className="rounded-full bg-card px-2 py-0.5 text-xs font-medium text-mute border border-white/5">{colTasks.length}</span>
                </div>
                <div className="flex-1 space-y-2.5 overflow-y-auto">
                  {colTasks.map((t) => <Card key={t.id} t={t} />)}
                  {colTasks.length === 0 && (
                    <div className="rounded-xl border border-dashed border-white/10 p-6 text-center text-xs text-mute/60">Drop tasks here</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Edit / New Task Modal */}
      {draft && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-[2px] md:items-center p-0 md:p-4 animate-in fade-in duration-150"
          onClick={() => setDraft(null)}
        >
          <form
            onSubmit={save}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-t-3xl border border-white/10 bg-card p-6 shadow-2xl md:rounded-3xl"
          >
            <div className="flex items-center justify-between border-b border-white/5 pb-3">
              <h2 className="text-lg font-bold text-white">
                {draft.id ? "Edit Task" : "Create New Task"}
              </h2>
              <button type="button" onClick={() => setDraft(null)} className="rounded-lg p-1 text-mute hover:bg-white/5 hover:text-white">
                <XIcon className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-medium text-mute block mb-1">Title *</label>
                <input
                  className="input"
                  placeholder="What needs to be done?"
                  value={draft.title}
                  onChange={(e) => set({ title: e.target.value })}
                  autoFocus
                />
              </div>
              <div>
                <label className="text-xs font-medium text-mute block mb-1">Description</label>
                <textarea
                  className="input resize-none"
                  rows={2}
                  placeholder="Add details, instructions or context..."
                  value={draft.description}
                  onChange={(e) => set({ description: e.target.value })}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-mute block mb-1">Due Date</label>
                <input type="date" className="input" value={draft.due_date} onChange={(e) => set({ due_date: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium text-mute block mb-1">Priority</label>
                <select className="input" value={draft.priority} onChange={(e) => set({ priority: e.target.value as Prio })}>
                  {PRIO.map((p) => <option key={p} value={p}>{p.charAt(0).toUpperCase() + p.slice(1)}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-mute block mb-1">Status</label>
                <select className="input" value={draft.status} onChange={(e) => set({ status: e.target.value as Status })}>
                  {STATUS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-mute block mb-1">Category</label>
                <input
                  className="input"
                  list="modal-cats"
                  placeholder="e.g. Work, Health, Personal"
                  value={draft.category}
                  onChange={(e) => set({ category: e.target.value })}
                />
                <datalist id="modal-cats">
                  {cats.map((c) => <option key={c} value={c} />)}
                </datalist>
              </div>
              <div>
                <label className="text-xs font-medium text-mute block mb-1">Project</label>
                <select className="input" value={draft.project_id} onChange={(e) => set({ project_id: e.target.value })}>
                  <option value="">No Project</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-mute block mb-1">Repeat</label>
                <select className="input" value={draft.recurrence} onChange={(e) => set({ recurrence: e.target.value })}>
                  <option value="">Does not repeat</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-mute block mb-1">Estimated (min)</label>
                <input className="input" inputMode="numeric" placeholder="30" value={draft.est} onChange={(e) => set({ est: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium text-mute block mb-1">Actual (min)</label>
                <input className="input" inputMode="numeric" placeholder="45" value={draft.act} onChange={(e) => set({ act: e.target.value })} />
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-mute block mb-1">Notes</label>
              <textarea className="input resize-none" rows={2} placeholder="Personal notes..." value={draft.notes} onChange={(e) => set({ notes: e.target.value })} />
            </div>

            {/* Subtasks */}
            <div className="space-y-2 rounded-2xl border border-white/5 bg-surface/50 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">Subtasks</span>
                <span className="text-[11px] text-mute">{draft.subtasks.length} items</span>
              </div>
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {draft.subtasks.map((s, i) => (
                  <div
                    key={i}
                    className={`mf-subtask-collapse ${
                      removingSubIdx === i ? "is-removing" : ""
                    }`}
                  >
                    <div className="mf-subtask-collapse-inner">
                      <div className="flex items-center gap-2 rounded-lg bg-card px-3 py-2 border border-white/5">
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded accent-accent"
                          checked={s.done}
                          onChange={() =>
                            set({ subtasks: draft.subtasks.map((x, j) => j === i ? { ...x, done: !x.done } : x) })
                          }
                          aria-label={`Done: ${s.title}`}
                        />
                        <span className={`flex-1 text-xs text-slate-200 ${s.done ? "line-through text-mute" : ""}`}>{s.title}</span>
                        <input
                          className="w-14 rounded-md border border-white/10 bg-surface px-1.5 py-1 text-center text-[11px] text-mute outline-none focus:border-accent"
                          inputMode="numeric"
                          placeholder="15m"
                          aria-label={`Estimated minutes for ${s.title}`}
                          value={s.estimated_minutes != null ? String(s.estimated_minutes) : ""}
                          onChange={(e) =>
                            set({
                              subtasks: draft.subtasks.map((x, j) =>
                                j === i ? { ...x, estimated_minutes: parseEstimateInput(e.target.value) } : x
                              ),
                            })
                          }
                        />
                        <button
                          type="button"
                          className="text-mute hover:text-bad p-0.5 rounded"
                          aria-label={`Delete subtask: ${s.title}`}
                          onClick={() => removeDraftSub(i)}
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex gap-2 pt-1">
                <input
                  className="input py-2 text-xs"
                  placeholder="Add a subtask..."
                  value={newSub}
                  onChange={(e) => setNewSub(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (newSub.trim()) {
                        set({
                          subtasks: [
                            ...draft.subtasks,
                            { title: newSub.trim(), done: false, estimated_minutes: parseEstimateInput(newSubEst) },
                          ],
                        });
                        setNewSub("");
                        setNewSubEst("");
                      }
                    }
                  }}
                />
                <input
                  className="w-16 rounded-xl border border-white/10 bg-surface px-2 py-2 text-center text-xs text-mute outline-none focus:border-accent"
                  inputMode="numeric"
                  placeholder="15m"
                  aria-label="New subtask estimated minutes"
                  value={newSubEst}
                  onChange={(e) => setNewSubEst(e.target.value)}
                />
                <button
                  type="button"
                  className="btn-secondary py-2 px-3 text-xs"
                  onClick={() => {
                    if (newSub.trim()) {
                      set({
                        subtasks: [
                          ...draft.subtasks,
                          { title: newSub.trim(), done: false, estimated_minutes: parseEstimateInput(newSubEst) },
                        ],
                      });
                      setNewSub("");
                      setNewSubEst("");
                    }
                  }}
                >
                  Add
                </button>
              </div>
            </div>

            {err && <p role="alert" className="text-xs text-bad">{err}</p>}

            <div className="flex items-center gap-2 pt-2 border-t border-white/5">
              <button className="btn flex-1 shadow-glow" disabled={saving}>
                {saving ? (
                  <>
                    <GearLoader size={16} className="mf-gear-loader-sm" />
                    <span>Saving...</span>
                  </>
                ) : (
                  "Save Task"
                )}
              </button>
              <button type="button" className="btn-secondary" onClick={() => { setDraft(null); setErr(""); }}>
                Cancel
              </button>
              {draft.id && (
                <button type="button" className="btn-danger" onClick={() => remove(tasks!.find((t) => t.id === draft.id)!)}>
                  <TrashIcon className="h-4 w-4" />
                </button>
              )}
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
