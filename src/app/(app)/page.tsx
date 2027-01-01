"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { supabaseBrowser } from "@/lib/supabase/client";
import { readCache, writeCache } from "@/lib/cache";
import {
  awardPoints,
  awardTaskPoints,
  openProfileModal,
  reverseTaskPoints,
  syncDisplayName,
  useGamification,
} from "@/lib/gamification";
import { triggerCompanionReaction } from "@/lib/companion";
import { triggerSoloCompletionAvatar } from "@/lib/avatarEvents";
import { useSubtaskSync } from "@/lib/subtaskSync";
import { scheduleSocialSync } from "@/lib/social";
import {
  LOCKED_PLACEHOLDER,
  decryptField,
  encryptField,
  initE2EE,
  isE2EEEnabled,
  isE2EELocked,
  useE2EE,
} from "@/lib/e2ee";
import Avatar from "@/components/Avatar";
import StudyToday from "@/components/StudyToday";
import { useEngineeringTheme } from "@/components/EngineeringThemeProvider";
import { EngineeringDailyMeter, EngineeringMiniGauge } from "@/components/EngineeringThemeUI";
import { ConveyorStrip, EngineTempGauge, GearLoader } from "@/components/MechSuite";
import { announceRobotArm, announceTaskCreatedFx, taskRect } from "@/lib/mechFx";
import SubtaskList, { type Subtask } from "@/components/SubtaskList";
import ProtectedText from "@/components/ProtectedText";
import RewardTimerButton from "@/components/RewardTimerButton";
import {
  calculateTimedReward,
  elapsedMinutesSince,
  getPriorityReward,
  getSubtaskEstimatedMinutes,
  getTaskEstimatedMinutes,
} from "@/lib/rewardsPolicy";
import {
  fetchSubtaskTimingMap,
  persistTiming,
  resolveTiming,
} from "@/lib/taskTiming";
import {
  CalendarIcon,
  CheckCircleIcon,
  ClockIcon,
  AlertTriangleIcon,
  ArrowRightIcon,
  PlusIcon,
  FlameIcon,
  CheckIcon,
  TrashIcon,
  XIcon,
  EditIcon,
} from "@/components/Icons";
import { BrandMark } from "@/components/PairBrand";

type Task = {
  id: string;
  title: string;
  status: "todo" | "in_progress" | "completed";
  priority: "low" | "medium" | "high" | "urgent";
  due_date: string | null;
  estimated_minutes: number | null;
  actual_minutes: number | null;
  timer_started_at: string | null;
  timer_paused_at?: string | null;
  subtasks: Subtask[];
};

function normalizeSubtasks(raw: unknown): Subtask[] {
  if (Array.isArray(raw)) {
    return raw
      .filter((s): s is Subtask => !!s && typeof s === "object" && typeof (s as Subtask).title === "string")
      .map((s) => ({ ...s, done: Boolean(s.done) }));
  }
  if (raw && typeof raw === "object") return [raw as Subtask];
  return [];
}

type TimeBlock = {
  id: string;
  title: string;
  start_time: string;
  end_time: string;
  day: string;
};

type Habit = {
  id: string;
  name: string;
  frequency: "daily" | "weekly";
};

const PRIO_STYLES = {
  low: { label: "Low", badge: "bg-slate-800/60 text-slate-400 border-white/5" },
  medium: { label: "Medium", badge: "bg-ok/10 text-ok border-ok/20" },
  high: { label: "High", badge: "bg-warn/10 text-warn border-warn/20" },
  urgent: { label: "Urgent", badge: "bg-bad/10 text-bad border-bad/20" },
};

const PRIO_RANK: Record<string, number> = { low: 0, medium: 1, high: 2, urgent: 3 };

const iso = (d: Date) => d.toLocaleDateString("en-CA");

function parseEstimateInput(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const n = parseInt(trimmed, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export default function TodayDashboard() {
  const sb = useMemo(() => supabaseBrowser(), []);
  const today = useMemo(() => iso(new Date()), []);
  const profile = useGamification();
  const e2ee = useE2EE();
  const { theme } = useEngineeringTheme();

  const [loading, setLoading] = useState(true);
  const [userName, setUserName] = useState("User");
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState("");
  // One-time username prompt: shown until username_updated_v2 flag is set
  const [showNameModal, setShowNameModal] = useState(false);
  const [modalInput, setModalInput] = useState("");
  const [modalSaving, setModalSaving] = useState(false);
  const [modalErr, setModalErr] = useState("");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [timeBlocks, setTimeBlocks] = useState<TimeBlock[]>([]);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [habitCompletedIds, setHabitCompletedIds] = useState<string[]>([]);
  const [err, setErr] = useState("");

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
    tasksRef.current = tasks;
  }, [tasks]);

  const {
    toggleSubtask,
    startSubtaskTimer,
    pauseSubtaskTimer,
    resumeSubtaskTimer,
    finishSubtaskTimer,
    applyServerTasks,
  } = useSubtaskSync<Task>({
      getTasks: () => tasksRef.current,
      setTasks: (updater) => applyTasks(updater),
      onError: (message) => setErr(message),
    });
  const finishingTaskRef = useRef<Set<string>>(new Set());

  // Quick Add Task State
  const [quickTaskTitle, setQuickTaskTitle] = useState("");
  const [quickTaskPrio, setQuickTaskPrio] = useState<"low" | "medium" | "high" | "urgent">("medium");
  const [quickTaskEst, setQuickTaskEst] = useState("");

  // Time Block Modal State
  const [showBlockModal, setShowBlockModal] = useState(false);
  const [blockTitle, setBlockTitle] = useState("");
  const [blockStart, setBlockStart] = useState("09:00");
  const [blockEnd, setBlockEnd] = useState("10:00");

  // Task Filter Tab for Today: "all" | "pending" | "done"
  const [taskFilter, setTaskFilter] = useState<"all" | "pending" | "done">("all");

  // ── Username prompt: runs once on mount, uses getUser() for fresh metadata ──
  // getSession() returns stale cached metadata from sign-in time and would miss
  // username_updated_v2 for existing users. getUser() hits the Supabase Auth
  // server and always returns the current metadata.
  useEffect(() => {
    (async () => {
      const { data, error } = await sb.auth.getUser();
      if (error || !data.user) return;
      const meta = data.user.user_metadata ?? {};
      // Strict check: flag must be boolean true — missing or any other value triggers modal
      if (meta.username_updated_v2 === true) return;
      const existing = (meta.full_name || meta.name || data.user.email?.split("@")[0] || "") as string;
      setModalInput(existing.charAt(0).toUpperCase() + existing.slice(1));
      setModalErr("");
      setShowNameModal(true);
    })();
  }, [sb]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load Today's Data
  const loadDay = useCallback(async () => {
    setErr("");
    await initE2EE();
    const [userRes, tasksRes, blocksRes, habitsRes, logsRes, subTiming] = await Promise.all([
      sb.auth.getSession(),
      // Fetch tasks that are:
      //   (a) due today or overdue  — due_date <= today
      //   (b) have no due_date yet and are not completed  — null due_date, still active
      // Using or() because .lte() on a nullable column excludes NULL rows in PostgreSQL.
      sb.from("tasks")
        .select("*, subtasks(id,title,done)")
        .or(`due_date.lte.${today},and(due_date.is.null,status.neq.completed)`)
        .order("due_date", { ascending: true, nullsFirst: false }),
      sb.from("time_blocks").select("id,title,start_time,end_time,day").eq("day", today).order("start_time"),
      sb.from("habits").select("id,name,frequency").eq("archived", false).order("created_at"),
      sb.from("habit_logs").select("habit_id").eq("day", today),
      fetchSubtaskTimingMap(),
    ]);

    let nextName = "User";
    const u = userRes.data.session?.user;
    if (u) {
      const raw = u.user_metadata?.full_name || u.user_metadata?.name || u.email?.split("@")[0] || "User";
      nextName = raw.charAt(0).toUpperCase() + raw.slice(1);
      setUserName(nextName);
    }

    const rawTasks = (tasksRes.data as Task[]) ?? [];
    let nextTasks: Task[] = await Promise.all(
      rawTasks.map(async (t) => {
        const timing = resolveTiming("task", t.id, t);
        return {
          ...t,
          ...timing,
          title: await decryptField(t.title),
          subtasks: await Promise.all(
            normalizeSubtasks(t.subtasks).map(async (sub) => ({
              ...sub,
              ...(sub.id ? resolveTiming("subtask", sub.id, subTiming.get(sub.id) ?? sub) : {}),
              title: await decryptField(sub.title),
            }))
          ),
        };
      })
    );
    const nextBlocks = (blocksRes.data as TimeBlock[]) ?? [];
    const rawHabits = (habitsRes.data as Habit[]) ?? [];
    const nextHabits = await Promise.all(
      rawHabits.map(async (h) => ({
        ...h,
        name: await decryptField(h.name),
      }))
    );
    const nextLogs = logsRes.data ? logsRes.data.map((l: { habit_id: string }) => l.habit_id) : [];

    if (tasksRes.error) {
      console.error("[Dashboard] Failed to load tasks/subtasks:", tasksRes.error);
      setErr(tasksRes.error.message);
    } else {
      nextTasks = applyServerTasks(nextTasks);
    }

    if (blocksRes.error) {
      console.error("[Dashboard] Failed to load time blocks:", blocksRes.error);
      setErr(blocksRes.error.message);
    } else {
      setTimeBlocks(nextBlocks);
    }

    if (habitsRes.data) setHabits(nextHabits);
    if (logsRes.data) setHabitCompletedIds(nextLogs);

    if (!tasksRes.error && !blocksRes.error && !isE2EEEnabled()) {
      writeCache("today:v2:" + today, {
        tasks: nextTasks,
        blocks: nextBlocks,
        habits: nextHabits,
        logs: nextLogs,
        userName: nextName,
      });
    }

    setLoading(false);
  }, [applyServerTasks, sb, today]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await initE2EE();
      if (cancelled) return;
      if (isE2EELocked()) {
        setTasks([]);
        setHabits([]);
      } else if (!isE2EEEnabled()) {
        const cached = readCache<{
          tasks: Task[];
          blocks: TimeBlock[];
          habits: Habit[];
          logs: string[];
          userName?: string;
        }>("today:v2:" + today);
        if (cached) {
          setTasks(
            (cached.tasks ?? []).map((t) => ({
              ...t,
              ...resolveTiming("task", t.id, t),
              subtasks: normalizeSubtasks(t.subtasks).map((sub) => ({
                ...sub,
                ...(sub.id ? resolveTiming("subtask", sub.id, sub) : {}),
              })),
            }))
          );
          setTimeBlocks(cached.blocks);
          setHabits(cached.habits);
          setHabitCompletedIds(cached.logs);
          if (cached.userName) setUserName(cached.userName);
          setLoading(false);
        }
      }
      if (!cancelled) await loadDay();
    })();
    return () => {
      cancelled = true;
    };
  }, [loadDay, today, e2ee.epoch]);

  // todaysTasks: due today, overdue (already filtered server-side), OR no due_date + not completed
  // The server query already excludes completed null-due_date tasks, so this is a client-side mirror.
  const todaysTasks = useMemo(
    () =>
      tasks.filter(
        (t) =>
          t.due_date === today ||          // due exactly today
          t.due_date === null ||            // no due date yet (always show if not completed)
          (t.due_date !== null && t.due_date < today && t.status !== "completed") // overdue
      ),
    [tasks, today]
  );
  // overdueTasks: not completed, has a due_date, and that date is before today
  const overdueTasks = useMemo(
    () =>
      tasks.filter(
        (t) => t.status !== "completed" && t.due_date !== null && t.due_date < today
      ),
    [tasks, today]
  );
  const doneCount = todaysTasks.filter((t) => t.status === "completed").length;
  const remainingCount = Math.max(0, todaysTasks.length - doneCount);
  const progressPercent = todaysTasks.length > 0 ? Math.round((doneCount / todaysTasks.length) * 100) : 0;

  const displayedTasks = useMemo(() => {
    let list: Task[];
    if (taskFilter === "pending") list = todaysTasks.filter((t) => t.status !== "completed");
    else if (taskFilter === "done") list = todaysTasks.filter((t) => t.status === "completed");
    else list = [...todaysTasks];
    // Guard: use 0 as fallback so null/undefined priority never produces NaN in sort
    return list.sort(
      (a, b) =>
        (PRIO_RANK[b.priority] ?? 0) - (PRIO_RANK[a.priority] ?? 0)
    );
  }, [todaysTasks, taskFilter]);

  // Keep the greeting in sync when the name is changed from the profile modal
  useEffect(() => {
    if (!profile.loaded || editingName) return;
    if (profile.name && profile.name !== userName) setUserName(profile.name);
  }, [profile.loaded, profile.name, editingName, userName]);

  // Save edited name to Supabase and cache (inline edit)
  async function saveName() {
    const trimmed = nameInput.trim();
    setEditingName(false);
    if (!trimmed || trimmed === userName) return;
    const { error } = await sb.auth.updateUser({ data: { full_name: trimmed } });
    if (error) {
      setErr(error.message);
      return;
    }
    setUserName(trimmed);
    syncDisplayName(trimmed);
    scheduleSocialSync({ profile: true });
    if (!isE2EEEnabled()) {
      writeCache("today:v2:" + today, {
        tasks,
        blocks: timeBlocks,
        habits,
        logs: habitCompletedIds,
        userName: trimmed,
      });
    }
  }

  // Save name from one-time modal — also sets username_updated_v2 flag
  async function saveNameModal(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = modalInput.trim();
    if (!trimmed) { setModalErr("Please enter a display name."); return; }
    setModalSaving(true);
    setModalErr("");
    const { error } = await sb.auth.updateUser({
      data: { full_name: trimmed, username_updated_v2: true },
    });
    setModalSaving(false);
    if (error) { setModalErr(error.message); return; }
    const capitalized = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
    setUserName(capitalized);
    syncDisplayName(capitalized);
    scheduleSocialSync({ profile: true });
    setShowNameModal(false);
    if (!isE2EEEnabled()) {
      writeCache("today:v2:" + today, {
        tasks,
        blocks: timeBlocks,
        habits,
        logs: habitCompletedIds,
        userName: capitalized,
      });
    }
  }

  // Quick Add Task for Today — fully optimistic
  async function handleQuickAddTask(e: React.FormEvent) {
    e.preventDefault();
    const title = quickTaskTitle.trim();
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
    const tempId = `temp-${Date.now()}`;
    const estimatedMinutes = parseEstimateInput(quickTaskEst);
    const optimistic: Task = {
      id: tempId,
      title,
      due_date: today,
      priority: quickTaskPrio,
      status: "todo",
      estimated_minutes: estimatedMinutes,
      actual_minutes: null,
      timer_started_at: null,
      subtasks: [],
    };
    setTasks((prev) => [optimistic, ...prev]);
    announceTaskCreatedFx(tempId);
    setQuickTaskTitle("");
    setQuickTaskEst("");
    const { data, error } = await sb
      .from("tasks")
      .insert({
        title: dbTitle,
        due_date: today,
        priority: quickTaskPrio,
        status: "todo",
        estimated_minutes: estimatedMinutes,
      })
      .select("*, subtasks(id,title,done)")
      .single();
    if (error) {
      console.error("[Dashboard] Failed to create task:", error);
      setErr(error.message);
      setTasks((prev) => prev.filter((t) => t.id !== tempId));
      setQuickTaskTitle(title);
      return;
    }
    if (data) {
      const created = data as Task;
      setTasks((prev) =>
        prev.map((t) =>
          t.id === tempId
            ? {
                ...created,
                ...resolveTiming("task", created.id, created),
                title,
                subtasks: normalizeSubtasks(created.subtasks).map((sub) => ({
                  ...sub,
                  ...(sub.id ? resolveTiming("subtask", sub.id, sub) : {}),
                })),
              }
            : t
        )
      );
      scheduleSocialSync({ stats: true });
    }
  }

  // Toggle Task Completion (Optimistic)
  async function toggleTask(t: Task) {
    const nextStatus = t.status === "completed" ? "todo" : "completed";
    const done = nextStatus === "completed";
    const clearTimer = done || t.status === "completed";
    setTasks((prev) =>
      prev.map((x) =>
        x.id === t.id
          ? {
              ...x,
              status: nextStatus,
              ...(clearTimer ? { timer_started_at: null } : {}),
            }
          : x
      )
    );
    const { error } = await sb
      .from("tasks")
      .update({
        status: nextStatus,
        completed_at: done ? new Date().toISOString() : null,
      })
      .eq("id", t.id);
    if (error) {
      console.error("[Dashboard] Failed to update task:", error);
      setErr(error.message);
      loadDay();
      return;
    }
    if (clearTimer) void persistTiming("task", t.id, { timer_started_at: null });
    if (done) {
      awardTaskPoints(t.id, getPriorityReward(t.priority), "Task completed");
      triggerCompanionReaction("Task complete! You did it! 🎉");
      triggerSoloCompletionAvatar("task");
    } else {
      reverseTaskPoints(t.id, "Task undone");
    }
    scheduleSocialSync({ stats: true });
  }

  // ── Timed task / subtask actions ──────────────────────────────────────────
  function startTaskTimer(t: Task) {
    if (t.status === "completed" || !t.id) return;
    const startedAt = new Date().toISOString();
    setTasks((prev) =>
      prev.map((x) => (x.id === t.id ? { ...x, timer_started_at: startedAt } : x))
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
      prev.map((x) =>
        x.id === t.id
          ? {
              ...x,
              status: "completed",
              timer_started_at: null,
              actual_minutes: actualMinutes,
            }
          : x
      )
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
        setTasks((prev) => prev.map((x) => (x.id === t.id ? previous : x)));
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
      scheduleSocialSync({ stats: true });
    } finally {
      finishingTaskRef.current.delete(t.id);
    }
  }

  function handleStartSubtask(t: Task, sub: Subtask) {
    if (!sub.id || sub.done) return;
    startSubtaskTimer(t.id, sub.id);
  }

  function handlePauseSubtask(t: Task, sub: Subtask) {
    if (!sub.id || sub.done || !sub.timer_started_at) return;
    pauseSubtaskTimer(t.id, sub.id);
  }

  function handleResumeSubtask(t: Task, sub: Subtask) {
    if (!sub.id || sub.done || !sub.timer_started_at || !sub.timer_paused_at) return;
    resumeSubtaskTimer(t.id, sub.id);
  }

  async function handleFinishSubtask(t: Task, sub: Subtask) {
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

  // Delete Task — optimistic with rollback
  async function deleteTask(id: string) {
    const removed = tasks.find((x) => x.id === id);
    announceRobotArm("sweep", taskRect(id));
    setTasks((prev) => prev.filter((x) => x.id !== id));
    const { error } = await sb.from("tasks").delete().eq("id", id);
    if (error) {
      setErr(error.message);
      if (removed) setTasks((prev) => [removed, ...prev]);
      return;
    }
    scheduleSocialSync({ stats: true });
  }

  // Move Overdue Task to Today
  async function moveTaskToToday(t: Task) {
    setTasks((prev) =>
      prev.map((x) => (x.id === t.id ? { ...x, due_date: today } : x))
    );
    const { error } = await sb.from("tasks").update({ due_date: today }).eq("id", t.id);
    if (!error) scheduleSocialSync({ stats: true });
  }

  // Toggle Habit on Today (Optimistic)
  async function toggleHabit(habitId: string) {
    const isDone = habitCompletedIds.includes(habitId);
    if (isDone) {
      setHabitCompletedIds((prev) => prev.filter((id) => id !== habitId));
      const { error } = await sb
        .from("habit_logs")
        .delete()
        .match({ habit_id: habitId, day: today });
      if (error) {
        console.error("[Dashboard] Failed to undo habit:", error);
        setErr(`Failed to undo habit: ${error.message}`);
        setHabitCompletedIds((prev) => (prev.includes(habitId) ? prev : [...prev, habitId]));
        return;
      }
      awardPoints(-2, "Habit undone");
      scheduleSocialSync({ stats: true });
    } else {
      setHabitCompletedIds((prev) => [...prev, habitId]);
      const { error } = await sb
        .from("habit_logs")
        .insert({ habit_id: habitId, day: today });
      if (error) {
        console.error("[Dashboard] Failed to complete habit:", error);
        setErr(`Failed to complete habit: ${error.message}`);
        setHabitCompletedIds((prev) => prev.filter((id) => id !== habitId));
        return;
      }
      awardPoints(2, "Habit completed");
      triggerCompanionReaction("Habit done! Keep the streak alive! 🔥");
      triggerSoloCompletionAvatar("habit");
      scheduleSocialSync({ stats: true });
    }
  }

  // Add Time Block — optimistic with temp ID, swap on confirmation
  async function handleAddTimeBlock(e: React.FormEvent) {
    e.preventDefault();
    if (!blockTitle.trim()) return;
    if (blockEnd <= blockStart) {
      return setErr("End time must be after start time.");
    }
    const tempId = `temp-block-${Date.now()}`;
    const optimistic: TimeBlock = {
      id: tempId,
      title: blockTitle.trim(),
      day: today,
      start_time: blockStart,
      end_time: blockEnd,
    };
    setTimeBlocks((prev) =>
      [...prev, optimistic].sort((a, b) => a.start_time.localeCompare(b.start_time))
    );
    setBlockTitle("");
    setShowBlockModal(false);
    const { data, error } = await sb
      .from("time_blocks")
      .insert({ title: optimistic.title, day: today, start_time: blockStart, end_time: blockEnd })
      .select("id,title,start_time,end_time,day")
      .single();
    if (error) {
      setErr(error.message);
      setTimeBlocks((prev) => prev.filter((b) => b.id !== tempId));
      return;
    }
    if (data) {
      setTimeBlocks((prev) =>
        prev.map((b) => (b.id === tempId ? (data as TimeBlock) : b))
      );
    }
  }

  // Delete Time Block — optimistic with rollback
  async function deleteTimeBlock(id: string) {
    const removed = timeBlocks.find((b) => b.id === id);
    setTimeBlocks((prev) => prev.filter((b) => b.id !== id));
    const { error } = await sb.from("time_blocks").delete().eq("id", id);
    if (error) {
      setErr(error.message);
      if (removed) setTimeBlocks((prev) => [...prev, removed].sort((a, b) => a.start_time.localeCompare(b.start_time)));
    }
  }

  const currentHour = new Date().getHours();
  const greeting = currentHour < 12 ? "Good morning" : currentHour < 18 ? "Good afternoon" : "Good evening";
  const formattedDate = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });

  return (
    <div className="space-y-6">
      {/* ── One-time username prompt modal ─────────────────────────────────── */}
      {showNameModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-[2px] p-4">
          <form
            onSubmit={saveNameModal}
            className="w-full max-w-sm space-y-5 rounded-3xl border border-white/10 bg-card p-7 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Icon + heading */}
            <div className="flex flex-col items-center gap-3 text-center">
              <BrandMark size="modal" />
              <div>
                <h2 className="text-xl font-bold text-white">What should we call you?</h2>
                <p className="mt-1 text-xs text-mute">
                  Set your display name. You can change it anytime from the dashboard.
                </p>
              </div>
            </div>

            {/* Input */}
            <div>
              <label className="block text-xs font-medium text-mute mb-1.5">Your display name</label>
              <input
                className="input text-base text-center tracking-wide"
                placeholder="e.g. Mina, Alex, Sarah…"
                value={modalInput}
                onChange={(e) => { setModalInput(e.target.value); setModalErr(""); }}
                autoFocus
                maxLength={40}
              />
              {modalErr && (
                <p className="mt-1.5 text-xs text-bad flex items-center gap-1">
                  <AlertTriangleIcon className="h-3.5 w-3.5 shrink-0" />
                  {modalErr}
                </p>
              )}
            </div>

            {/* Actions */}
            <button
              type="submit"
              disabled={modalSaving || !modalInput.trim()}
              className="btn w-full shadow-glow py-3 text-sm"
            >
              {modalSaving ? (
                <>
                  <GearLoader size={16} className="mf-gear-loader-sm" />
                  <span>Saving…</span>
                </>
              ) : (
                "Save & Continue →"
              )}
            </button>
          </form>
        </div>
      )}

      {/* Welcome Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3.5 sm:gap-4">
          <button
            type="button"
            onClick={openProfileModal}
            className="mt-0.5 shrink-0 rounded-full transition hover:scale-105 active:scale-95"
            title="Edit profile photo"
            aria-label="Edit profile photo"
          >
            <Avatar src={profile.avatarUrl} name={profile.name || userName} size={54} />
          </button>
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-surface px-3 py-1 text-xs text-mute mb-2">
              <CalendarIcon className="h-3.5 w-3.5 text-accentLight" />
              <span>{formattedDate}</span>
            </div>
            <h1 className="text-3xl font-bold tracking-tight text-white">
              {greeting},{" "}
              {editingName ? (
                <input
                  className="bg-transparent border-b border-accentLight/50 outline-none text-transparent bg-gradient-to-r from-accentLight via-purple-300 to-indigo-200 bg-clip-text text-3xl font-bold tracking-tight w-40"
                  value={nameInput}
                  autoFocus
                  onChange={(e) => setNameInput(e.target.value)}
                  onBlur={saveName}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") { e.currentTarget.blur(); }
                    if (e.key === "Escape") { setEditingName(false); }
                  }}
                />
              ) : (
                <span
                  className="group/name relative cursor-pointer bg-gradient-to-r from-accentLight via-purple-300 to-indigo-200 bg-clip-text text-transparent"
                  onClick={() => { setNameInput(userName); setEditingName(true); }}
                  title="Click to edit your name"
                >
                  {userName}
                  <EditIcon className="inline-block ml-1.5 h-4 w-4 text-accentLight opacity-0 group-hover/name:opacity-60 transition align-middle" />
                </span>
              )}
            </h1>
            <p className="mt-1 text-sm text-mute">Your live daily cockpit for tasks, habits, and schedule.</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => { setModalInput(userName); setModalErr(""); setShowNameModal(true); }}
            className="btn-secondary py-2 text-xs"
            title="Change display name"
          >
            <EditIcon className="h-3.5 w-3.5" />
            <span>Edit Name</span>
          </button>
          <Link href="/tasks" className="btn-secondary py-2 text-xs">
            <span>All Tasks</span>
            <ArrowRightIcon className="h-3.5 w-3.5" />
          </Link>
          <button
            onClick={() => setShowBlockModal(true)}
            className="btn shadow-glow py-2 text-xs"
          >
            <ClockIcon className="h-3.5 w-3.5" />
            <span>+ Time Block</span>
          </button>
        </div>
      </div>

      {err && (
        <div className="rounded-xl border border-bad/30 bg-bad/10 p-3 text-sm text-bad flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangleIcon className="h-4 w-4 shrink-0" />
            <span>{err}</span>
          </div>
          <button onClick={() => setErr("")} className="text-bad hover:opacity-75">
            <XIcon className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* QUICK ADD TASK FOR TODAY (خانة الإضافة المباشرة لليوم) */}
      <form onSubmit={handleQuickAddTask} className="card p-3 shadow-lg border border-accent/20 bg-surface/90">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1 flex items-center">
            <div className="pointer-events-none absolute left-3.5 text-accentLight">
              <PlusIcon className="h-4 w-4" />
            </div>
            <input
              className="input pl-10 pr-4 py-2.5 bg-card/80 border-white/10 text-sm focus:border-accent"
              placeholder="What do you need to do today? Type here and press Enter ↵"
              value={quickTaskTitle}
              onChange={(e) => setQuickTaskTitle(e.target.value)}
            />
          </div>

          <div className="flex items-center gap-2 justify-end">
            <input
              type="number"
              min={1}
              inputMode="numeric"
              value={quickTaskEst}
              onChange={(e) => setQuickTaskEst(e.target.value)}
              placeholder="Est. 30m"
              aria-label="Estimated minutes"
              className="w-24 rounded-xl border border-white/10 bg-card px-2.5 py-2 text-xs text-mute outline-none focus:border-accent"
            />
            <select
              value={quickTaskPrio}
              onChange={(e) => setQuickTaskPrio(e.target.value as any)}
              className="rounded-xl border border-white/10 bg-card px-3 py-2 text-xs text-mute outline-none focus:border-accent"
              aria-label="Task Priority"
            >
              <option value="low">Low Priority</option>
              <option value="medium">Medium Priority</option>
              <option value="high">High Priority</option>
              <option value="urgent">Urgent</option>
            </select>

            <button type="submit" disabled={!quickTaskTitle.trim()} className="btn py-2 px-4 text-xs shadow-glow">
              Add to Today
            </button>
          </div>
        </div>
      </form>

      {/* Daily Productivity Meter */}
      {todaysTasks.length > 0 && (
        <EngineeringDailyMeter
          done={doneCount}
          total={todaysTasks.length}
          remaining={remainingCount}
          percent={progressPercent}
          mascotSrc={
            theme === "mech_blossom" ? "/themes/blossom/cute-robot.png" : "/themes/robotics/robot-m.png"
          }
        />
      )}

      <StudyToday />

      {/* 3 Metric Cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="card card-hover flex items-center justify-between border-l-4 border-l-accent">
          <div>
            <div className="text-xs font-medium uppercase tracking-wider text-mute">Due Today</div>
            <div className="mt-1 text-3xl font-bold text-white">{todaysTasks.length}</div>
            <div className="mt-0.5 text-xs text-mute/80">Tasks scheduled for today</div>
          </div>
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent/10 text-accentLight">
            <CalendarIcon className="h-6 w-6" />
          </div>
        </div>

        <div className="card card-hover flex items-center justify-between border-l-4 border-l-ok">
          <div>
            <div className="text-xs font-medium uppercase tracking-wider text-mute">Completed</div>
            <div className="mt-1 text-3xl font-bold text-ok">{doneCount}</div>
            <div className="mt-0.5 text-xs text-mute/80">Finished today</div>
          </div>
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-ok/10 text-ok">
            <CheckCircleIcon className="h-6 w-6" />
          </div>
        </div>

        <div className="card card-hover flex items-center justify-between border-l-4 border-l-warn">
          <div>
            <div className="text-xs font-medium uppercase tracking-wider text-mute">Remaining</div>
            <div className="mt-1 text-3xl font-bold text-warn">{remainingCount}</div>
            <div className="mt-0.5 text-xs text-mute/80">Pending tasks</div>
          </div>
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-warn/10 text-warn">
            <ClockIcon className="h-6 w-6" />
          </div>
        </div>
      </section>

      {/* Overdue Tasks Alert (with quick 'Move to Today' action) */}
      {overdueTasks.length > 0 && (
        <section className="card relative border border-bad/30 bg-bad/5 space-y-3">
          <span className="mf-temp-corner">
            <EngineTempGauge overdue />
          </span>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-bad">
              <AlertTriangleIcon className="h-5 w-5" />
              <h2 className="font-semibold text-sm">Overdue Tasks ({overdueTasks.length})</h2>
            </div>
            <Link href="/tasks" className="text-xs font-medium text-bad hover:underline flex items-center gap-1">
              <span>View in Tasks</span>
              <ArrowRightIcon className="h-3 w-3" />
            </Link>
          </div>

          <div className="divide-y divide-white/5">
            {overdueTasks.map((t) => {
              const subtasks = normalizeSubtasks(t.subtasks);
              return (
                <div
                  key={t.id}
                  data-mf-today-task={t.id}
                  data-mf-stamp
                  className="py-2.5 text-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <button
                        onClick={() => toggleTask(t)}
                        className={`mf-check-box flex h-5 w-5 shrink-0 items-center justify-center rounded border border-white/20 bg-surface hover:border-accent ${
                          t.status === "completed" ? "is-checked" : ""
                        }`}
                        title="Mark done"
                      >
                        {t.status === "completed" && <CheckIcon className="mf-check-mark h-3.5 w-3.5" />}
                      </button>
                      <span className="font-medium text-slate-200"><ProtectedText text={t.title} /></span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <RewardTimerButton
                        startedAt={t.timer_started_at}
                        estimatedMinutes={getTaskEstimatedMinutes(t.estimated_minutes)}
                        disabled={t.status === "completed"}
                        onStart={() => startTaskTimer(t)}
                        onFinish={() => void finishTaskTimer(t)}
                      />
                      <span className="rounded-md bg-bad/15 px-2 py-0.5 text-xs font-medium text-bad">
                        Due {t.due_date}
                      </span>
                      <button
                        onClick={() => moveTaskToToday(t)}
                        className="rounded-lg border border-accent/30 bg-accent/15 px-2 py-1 text-[11px] font-medium text-accentLight hover:bg-accent/25 transition"
                        title="Reschedule task to today"
                      >
                        Move to Today
                      </button>
                    </div>
                  </div>
                  <SubtaskList
                    subtasks={subtasks}
                    onToggle={(sub) => {
                      if (sub.id) toggleSubtask(t.id, sub.id);
                    }}
                    onStartTimer={(sub) => handleStartSubtask(t, sub)}
                    onFinishTimer={(sub) => void handleFinishSubtask(t, sub)}
                    onPauseTimer={(sub) => handlePauseSubtask(t, sub)}
                    onResumeTimer={(sub) => handleResumeSubtask(t, sub)}
                    className="ml-8"
                  />
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* TODAY'S TASK CHECKLIST (قائمة مهام اليوم التفاعلية المباشرة) */}
      <section className="card space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-white/5 pb-3">
          <div className="flex items-center gap-2">
            <CheckCircleIcon className="h-5 w-5 text-accentLight" />
            <div>
              <h2 className="text-sm font-semibold text-white">Today's Tasks Checklist</h2>
              <p className="text-[11px] text-mute">Check off tasks directly as you complete them</p>
            </div>
          </div>

          {/* Filter Tabs */}
          <div className="flex rounded-lg border border-white/10 bg-surface p-0.5 text-xs">
            <button
              onClick={() => setTaskFilter("all")}
              className={`rounded px-2.5 py-1 font-medium transition ${
                taskFilter === "all" ? "bg-accent text-white" : "text-mute hover:text-white"
              }`}
            >
              All ({todaysTasks.length})
            </button>
            <button
              onClick={() => setTaskFilter("pending")}
              className={`rounded px-2.5 py-1 font-medium transition ${
                taskFilter === "pending" ? "bg-accent text-white" : "text-mute hover:text-white"
              }`}
            >
              Pending ({remainingCount})
            </button>
            <button
              onClick={() => setTaskFilter("done")}
              className={`rounded px-2.5 py-1 font-medium transition ${
                taskFilter === "done" ? "bg-accent text-white" : "text-mute hover:text-white"
              }`}
            >
              Done ({doneCount})
            </button>
          </div>
        </div>

        {loading ? (
          <div className="flex flex-col items-center justify-center gap-2 py-8 text-center text-xs text-mute">
            <GearLoader size={32} />
            <span>Loading today's tasks...</span>
          </div>
        ) : displayedTasks.length === 0 ? (
          <div className="py-10 text-center text-mute space-y-2">
            <p className="text-sm font-medium text-slate-300">
              {taskFilter === "done"
                ? "No completed tasks yet today."
                : "No tasks scheduled for today."}
            </p>
            <p className="text-xs text-mute">
              Use the input above to quickly add what you plan to accomplish today!
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/5">
            {displayedTasks.map((t) => {
              const isDone = t.status === "completed";
              const prio = PRIO_STYLES[t.priority];
              const subtasks = normalizeSubtasks(t.subtasks);
              const subDone = subtasks.filter((s) => s.done).length;
              return (
                <div
                  key={t.id}
                  data-mf-today-task={t.id}
                  data-mf-stamp
                  className="py-3 hover:bg-surface/30 px-2 rounded-xl transition"
                >
                  <div className="group flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      <button
                        onClick={() => toggleTask(t)}
                        className={`mf-check-box flex h-5 w-5 shrink-0 items-center justify-center rounded-lg border transition-all ${
                          isDone
                            ? "is-checked border-accent bg-accent text-white shadow-glow"
                            : "border-white/20 bg-surface hover:border-accent"
                        }`}
                        aria-label="Toggle completion"
                      >
                        {isDone && <CheckIcon className="mf-check-mark h-3.5 w-3.5" />}
                      </button>
                      <span
                        className={`text-sm font-medium transition ${
                          t.title === LOCKED_PLACEHOLDER ? "whitespace-normal" : "truncate"
                        } ${isDone ? "text-mute line-through" : "text-slate-100"}`}
                      >
                        <ProtectedText text={t.title} />
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <RewardTimerButton
                        startedAt={t.timer_started_at}
                        estimatedMinutes={getTaskEstimatedMinutes(t.estimated_minutes)}
                        disabled={isDone}
                        onStart={() => startTaskTimer(t)}
                        onFinish={() => void finishTaskTimer(t)}
                      />
                      {subtasks.length > 0 && (
                        <span
                          className="badge bg-surface text-mute border-white/5"
                          title="Completed subtasks"
                        >
                          <span>{subDone}/{subtasks.length}</span>
                        </span>
                      )}
                      <span className={`badge ${prio.badge}`}>{prio.label}</span>
                      <button
                        onClick={() => deleteTask(t.id)}
                        className="opacity-0 group-hover:opacity-100 text-mute hover:text-bad p-1 rounded transition"
                        title="Delete task"
                      >
                        <TrashIcon className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <SubtaskList
                    subtasks={subtasks}
                    onToggle={(sub) => {
                      if (sub.id) toggleSubtask(t.id, sub.id);
                    }}
                    onStartTimer={(sub) => handleStartSubtask(t, sub)}
                    onFinishTimer={(sub) => void handleFinishSubtask(t, sub)}
                    onPauseTimer={(sub) => handlePauseSubtask(t, sub)}
                    onResumeTimer={(sub) => handleResumeSubtask(t, sub)}
                    className="ml-8"
                  />
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* TODAY'S HABITS SECTION */}
      <section className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 pb-3">
          <div className="flex items-center gap-2">
            <FlameIcon className="h-5 w-5 text-warn" />
            <div>
              <h2 className="text-sm font-semibold text-white">Today's Habits</h2>
              <p className="text-[11px] text-mute">One-click daily habit check-in</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3">
            {habits.length > 0 && (
              <EngineeringMiniGauge
                value={Math.round((habitCompletedIds.filter((id) => habits.some((h) => h.id === id)).length / habits.length) * 100)}
                label="Habits"
              />
            )}
            <span className="text-xs text-mute font-medium">
              {habitCompletedIds.length}/{habits.length} Done
            </span>
            <Link
              href="/habits"
              className="text-xs font-medium text-accentLight hover:underline flex items-center gap-1"
            >
              <span>Habits & Chart</span>
              <ArrowRightIcon className="h-3 w-3" />
            </Link>
          </div>
        </div>

        {habits.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-6 text-center text-mute space-y-2">
            <p className="text-xs text-slate-300">No habits added yet.</p>
            <Link href="/habits" className="btn py-1.5 px-3 text-xs shadow-glow">
              <PlusIcon className="h-3.5 w-3.5" />
              <span>Add Habits</span>
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {habits.map((h) => {
              const isDone = habitCompletedIds.includes(h.id);
              return (
                <div
                  key={h.id}
                  onClick={() => toggleHabit(h.id)}
                  className={`mf-eng-hover flex items-center gap-3 rounded-xl border p-3 cursor-pointer transition-all duration-200 ${
                    isDone
                      ? "border-accent/40 bg-accent/10"
                      : "border-white/5 bg-surface/60 hover:border-white/15 hover:bg-surface"
                  }`}
                >
                  <button
                    type="button"
                    className={`mf-check-box flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-all ${
                      isDone
                        ? "is-checked bg-gradient-to-tr from-accent to-purple-500 text-white shadow-glow"
                        : "border border-white/20 bg-card hover:border-accent"
                    }`}
                  >
                    {isDone && <CheckIcon className="mf-check-mark h-3.5 w-3.5" />}
                  </button>
                  <div className="flex-1 min-w-0">
                    <p
                      className={`text-sm font-medium transition ${
                        h.name === LOCKED_PLACEHOLDER ? "whitespace-normal" : "truncate"
                      } ${isDone ? "text-mute line-through" : "text-slate-100"}`}
                    >
                      <ProtectedText text={h.name} />
                    </p>
                    <p className="text-[10px] text-mute capitalize">{h.frequency}</p>
                    <ConveyorStrip done={isDone} className="mf-conveyor-habit" />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* TIME BLOCKS TODAY SECTION */}
      <section className="card space-y-4">
        <div className="flex items-center justify-between border-b border-white/5 pb-3">
          <div className="flex items-center gap-2">
            <ClockIcon className="h-5 w-5 text-accentLight" />
            <div>
              <h2 className="text-sm font-semibold text-white">Time Blocks Today</h2>
              <p className="text-[11px] text-mute">Scheduled focus sessions and blocks</p>
            </div>
          </div>
          <button
            onClick={() => setShowBlockModal(true)}
            className="btn-secondary py-1.5 px-3 text-xs"
          >
            <PlusIcon className="h-3.5 w-3.5" />
            <span>Add Block</span>
          </button>
        </div>

        {timeBlocks.length > 0 ? (
          <div className="space-y-2.5">
            {timeBlocks.map((b) => (
              <div
                key={b.id}
                className="group flex items-center justify-between rounded-xl border border-white/5 bg-surface/60 p-3 hover:border-white/10 transition"
              >
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-1 rounded-lg bg-surface px-2.5 py-1 text-xs font-mono font-medium text-accentLight border border-white/5">
                    <span>{b.start_time.slice(0, 5)}</span>
                    <span className="text-mute">-</span>
                    <span>{b.end_time.slice(0, 5)}</span>
                  </div>
                  <p className="text-sm font-medium text-slate-200">{b.title}</p>
                </div>

                <button
                  onClick={() => deleteTimeBlock(b.id)}
                  className="opacity-0 group-hover:opacity-100 text-mute hover:text-bad p-1 rounded transition"
                  title="Delete time block"
                >
                  <TrashIcon className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center py-8 text-center text-mute space-y-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface border border-white/5 text-mute">
              <ClockIcon className="h-6 w-6" />
            </div>
            <div>
              <p className="text-sm font-medium text-slate-300">Nothing planned for today</p>
              <p className="text-xs max-w-sm text-mute mt-0.5">
                Schedule your focus blocks to stay intentional with your hours.
              </p>
            </div>
            <button
              onClick={() => setShowBlockModal(true)}
              className="btn py-1.5 px-3.5 text-xs shadow-glow"
            >
              <PlusIcon className="h-3.5 w-3.5" />
              <span>Schedule First Block</span>
            </button>
          </div>
        )}
      </section>

      {/* ADD TIME BLOCK MODAL */}
      {showBlockModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-[2px] p-4 animate-in fade-in duration-150"
          onClick={() => setShowBlockModal(false)}
        >
          <form
            onSubmit={handleAddTimeBlock}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-3xl border border-white/10 bg-card p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/5 pb-3">
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                <ClockIcon className="h-5 w-5 text-accentLight" />
                <span>Plan Time Block for Today</span>
              </h2>
              <button
                type="button"
                onClick={() => setShowBlockModal(false)}
                className="rounded-lg p-1 text-mute hover:bg-white/5 hover:text-white"
              >
                <XIcon className="h-5 w-5" />
              </button>
            </div>

            <div>
              <label className="text-xs font-medium text-mute block mb-1">Block Title *</label>
              <input
                className="input"
                placeholder="e.g. Deep Work, Study, Project Review, Gym"
                value={blockTitle}
                onChange={(e) => setBlockTitle(e.target.value)}
                autoFocus
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-mute block mb-1">Start Time</label>
                <input
                  type="time"
                  className="input"
                  value={blockStart}
                  onChange={(e) => setBlockStart(e.target.value)}
                  required
                />
              </div>

              <div>
                <label className="text-xs font-medium text-mute block mb-1">End Time</label>
                <input
                  type="time"
                  className="input"
                  value={blockEnd}
                  onChange={(e) => setBlockEnd(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2 border-t border-white/5">
              <button className="btn flex-1 shadow-glow">
                Save Time Block
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setShowBlockModal(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
