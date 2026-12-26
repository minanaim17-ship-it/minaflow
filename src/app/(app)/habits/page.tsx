"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { readCache, writeCache } from "@/lib/cache";
import { awardPoints } from "@/lib/gamification";
import {
  FlameIcon,
  PlusIcon,
  CheckIcon,
  TrashIcon,
  EditIcon,
  XIcon,
  AlertTriangleIcon,
  CalendarIcon,
  TrendingUpIcon,
  BarChartIcon,
  ActivityIcon,
} from "@/components/Icons";

type Habit = {
  id: string;
  name: string;
  frequency: "daily" | "weekly";
  archived: boolean;
  created_at: string;
};

type HabitLog = {
  id: string;
  habit_id: string;
  day: string;
};

type DayInfo = {
  index: number;
  dayNum: number;
  dateStr: string;
  weekday: string;
  weekdayShort: string;
  isToday: boolean;
  isFuture: boolean;
};

type HabitStat = {
  habit: Habit;
  color: string;
  goal: number;
  completed: number;
  left: number;
  pct: number;
  currentStreak: number;
  longestStreak: number;
};

const HABIT_COLORS = [
  "#8B5CF6", // Violet
  "#10B981", // Emerald
  "#06B6D4", // Cyan
  "#F59E0B", // Amber
  "#EC4899", // Pink
  "#3B82F6", // Blue
  "#14B8A6", // Teal
  "#A855F7", // Purple
  "#F43F5E", // Rose
  "#6366F1", // Indigo
];

const WEEK_COLORS = ["#8B5CF6", "#06B6D4", "#10B981", "#F59E0B", "#EC4899"];

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

// The habits table has no goal column yet; custom monthly goals are kept
// locally per habit and default to the number of days in the selected month.
const GOALS_KEY = "mf:habit-goals:v1";

const CH_W = 720;
const CH_H = 220;
const CH_PL = 34;
const CH_PR = 12;
const CH_PT = 16;
const CH_PB = 28;

const HABIT_COL_W = 176;
const GOAL_COL_W = 56;
const DAY_COL_W = 28;

const iso = (d: Date) => d.toLocaleDateString("en-CA");
const pad2 = (n: number) => String(n).padStart(2, "0");

function readGoals(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(GOALS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, number> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (typeof val === "number" && Number.isFinite(val) && val >= 1) {
        out[key] = Math.round(val);
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeGoals(map: Record<string, number>) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(GOALS_KEY, JSON.stringify(map));
  } catch {
    /* quota or private mode */
  }
}

function buildSmoothPath(points: { x: number; y: number }[]) {
  if (points.length === 0) return "";
  if (points.length === 1) {
    return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  }
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

function calcCurrentStreak(
  doneDays: Set<string>,
  monthPrefix: string,
  firstStr: string,
  lastStr: string,
  todayStr: string
) {
  const todayPrefix = todayStr.slice(0, 7);
  if (monthPrefix > todayPrefix) return 0;
  const cursor = new Date(`${lastStr}T00:00:00`);
  if (monthPrefix === todayPrefix) {
    cursor.setTime(new Date(`${todayStr}T00:00:00`).getTime());
    // Today not logged yet should not break an ongoing streak.
    if (!doneDays.has(todayStr)) cursor.setDate(cursor.getDate() - 1);
  }
  let streak = 0;
  while (true) {
    const s = iso(cursor);
    if (s < firstStr || s > lastStr) break;
    if (doneDays.has(s)) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }
  return streak;
}

function calcLongestStreak(days: DayInfo[], doneDays: Set<string>) {
  let best = 0;
  let cur = 0;
  for (const d of days) {
    if (doneDays.has(d.dateStr)) {
      cur++;
      if (cur > best) best = cur;
    } else {
      cur = 0;
    }
  }
  return best;
}

export default function HabitsPage() {
  const sb = useMemo(() => supabaseBrowser(), []);
  const todayStr = useMemo(() => iso(new Date()), []);

  const todayDate = new Date();
  const [year, setYear] = useState(todayDate.getFullYear());
  const [month, setMonth] = useState(todayDate.getMonth() + 1);

  const yearOptions = useMemo(() => {
    const cur = new Date().getFullYear();
    const list: number[] = [];
    for (let y = cur - 3; y <= cur + 2; y++) list.push(y);
    if (!list.includes(year)) list.push(year);
    return list.sort((a, b) => a - b);
  }, [year]);

  const [habits, setHabits] = useState<Habit[] | null>(null);
  const [logs, setLogs] = useState<HabitLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(true);
  const [err, setErr] = useState("");
  const [goals, setGoals] = useState<Record<string, number> | null>(null);

  // Add / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"add" | "edit">("add");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formName, setFormName] = useState("");
  const [formFreq, setFormFreq] = useState<"daily" | "weekly">("daily");
  const [formGoal, setFormGoal] = useState("");
  const [formSaving, setFormSaving] = useState(false);
  const [formErr, setFormErr] = useState("");

  // Delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<Habit | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Chart hover state
  const [hoveredDay, setHoveredDay] = useState<number | null>(null);

  const monthKey = `${year}-${pad2(month)}`;
  const daysInMonth = new Date(year, month, 0).getDate();
  const firstStr = `${monthKey}-01`;
  const lastStr = `${monthKey}-${pad2(daysInMonth)}`;

  const days = useMemo<DayInfo[]>(() => {
    const list: DayInfo[] = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${monthKey}-${pad2(d)}`;
      const dt = new Date(year, month - 1, d);
      list.push({
        index: d - 1,
        dayNum: d,
        dateStr,
        weekday: dt.toLocaleDateString("en-US", { weekday: "narrow" }),
        weekdayShort: dt.toLocaleDateString("en-US", { weekday: "short" }),
        isToday: dateStr === todayStr,
        isFuture: dateStr > todayStr,
      });
    }
    return list;
  }, [year, month, monthKey, daysInMonth, todayStr]);

  const weeks = useMemo(() => {
    const out: { index: number; days: DayInfo[] }[] = [];
    for (let i = 0; i < days.length; i += 7) {
      out.push({ index: out.length, days: days.slice(i, i + 7) });
    }
    return out;
  }, [days]);

  // Load goals from localStorage once mounted
  useEffect(() => {
    setGoals(readGoals());
  }, []);

  // Load habits
  const loadHabits = useCallback(async () => {
    const { data, error } = await sb
      .from("habits")
      .select("*")
      .order("created_at", { ascending: true });
    if (error) {
      console.error("[Habits] Failed to load habits:", error);
      setErr(error.message);
      return;
    }
    setHabits((data as Habit[]) ?? []);
    writeCache("habits:v2", data);
  }, [sb]);

  useEffect(() => {
    const cached = readCache<Habit[]>("habits:v2");
    if (cached) setHabits(cached);
    loadHabits();
  }, [loadHabits]);

  // Load logs for the selected month (reloads when month/year changes)
  useEffect(() => {
    let cancelled = false;
    const cacheKey = `habits-logs:${monthKey}`;
    const cached = readCache<HabitLog[]>(cacheKey);
    if (cached) {
      setLogs(cached);
      setLogsLoading(false);
    } else {
      setLogs([]);
      setLogsLoading(true);
    }
    setHoveredDay(null);

    (async () => {
      const { data, error } = await sb
        .from("habit_logs")
        .select("*")
        .gte("day", firstStr)
        .lte("day", lastStr)
        .order("day", { ascending: true });
      if (cancelled) return;
      if (error) {
        console.error("[Habits] Failed to load habit logs:", error);
        setErr(error.message);
      } else {
        setLogs((data as HabitLog[]) ?? []);
        writeCache(cacheKey, data);
      }
      setLogsLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [sb, monthKey, firstStr, lastStr]);

  const activeHabits = useMemo(
    () => (habits ?? []).filter((h) => !h.archived),
    [habits]
  );

  const logMap = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const l of logs) {
      let set = map.get(l.habit_id);
      if (!set) {
        set = new Set<string>();
        map.set(l.habit_id, set);
      }
      set.add(l.day);
    }
    return map;
  }, [logs]);

  const dailyData = useMemo(() => {
    return days.map((d) => {
      let count = 0;
      for (const h of activeHabits) {
        if (logMap.get(h.id)?.has(d.dateStr)) count++;
      }
      const pct = activeHabits.length > 0 ? (count / activeHabits.length) * 100 : 0;
      return { ...d, count, pct };
    });
  }, [days, activeHabits, logMap]);

  const habitStats = useMemo<HabitStat[]>(() => {
    return activeHabits.map((h, idx) => {
      const doneDays = logMap.get(h.id) ?? new Set<string>();
      const rawGoal = goals?.[h.id] ?? daysInMonth;
      const goal = Math.max(1, Math.min(31, Math.round(rawGoal)));
      const completed = days.reduce(
        (sum, d) => sum + (doneDays.has(d.dateStr) ? 1 : 0),
        0
      );
      const left = Math.max(0, goal - completed);
      const pct = goal > 0 ? Math.min(100, Math.round((completed / goal) * 100)) : 0;
      return {
        habit: h,
        color: HABIT_COLORS[idx % HABIT_COLORS.length],
        goal,
        completed,
        left,
        pct,
        currentStreak: calcCurrentStreak(doneDays, monthKey, firstStr, lastStr, todayStr),
        longestStreak: calcLongestStreak(days, doneDays),
      };
    });
  }, [activeHabits, logMap, goals, days, daysInMonth, monthKey, firstStr, lastStr, todayStr]);

  const totalCompleted = useMemo(
    () => habitStats.reduce((sum, s) => sum + s.completed, 0),
    [habitStats]
  );
  const totalGoal = useMemo(
    () => habitStats.reduce((sum, s) => sum + s.goal, 0),
    [habitStats]
  );
  const totalLeft = Math.max(0, totalGoal - totalCompleted);
  const overallPct =
    totalGoal > 0 ? Math.min(100, Math.round((totalCompleted / totalGoal) * 100)) : 0;

  const weeklyData = useMemo(() => {
    return weeks.map((w) => {
      const startIdx = w.days[0].index;
      const endIdx = w.days[w.days.length - 1].index + 1;
      const completed = w.days.reduce(
        (sum, d) => sum + (dailyData[d.index]?.count ?? 0),
        0
      );
      let goal = 0;
      for (const h of activeHabits) {
        const rawGoal = goals?.[h.id] ?? daysInMonth;
        const g = Math.max(1, Math.min(31, Math.round(rawGoal)));
        goal +=
          Math.round((g * endIdx) / daysInMonth) -
          Math.round((g * startIdx) / daysInMonth);
      }
      const left = Math.max(0, goal - completed);
      const pct = goal > 0 ? Math.round((completed / goal) * 100) : 0;
      return {
        ...w,
        color: WEEK_COLORS[w.index % WEEK_COLORS.length],
        completed,
        goal,
        left,
        pct,
        progressWidth: Math.min(100, pct),
        dayBars: w.days.map((d) => dailyData[d.index]),
      };
    });
  }, [weeks, activeHabits, goals, daysInMonth, dailyData]);

  const topHabits = useMemo(
    () =>
      [...habitStats]
        .sort(
          (a, b) =>
            b.pct - a.pct ||
            b.completed - a.completed ||
            a.habit.name.localeCompare(b.habit.name)
        )
        .slice(0, 10),
    [habitStats]
  );

  const dailyChart = useMemo(() => {
    const chartW = CH_W - CH_PL - CH_PR;
    const chartH = CH_H - CH_PT - CH_PB;
    const n = dailyData.length;
    const points = dailyData.map((d, i) => {
      const x = CH_PL + (n > 1 ? (i / (n - 1)) * chartW : chartW / 2);
      const y = CH_PT + chartH - (Math.min(100, d.pct) / 100) * chartH;
      return { ...d, x, y };
    });
    const linePath = buildSmoothPath(points);
    const baselineY = CH_PT + chartH;
    const areaPath =
      points.length > 0
        ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${points[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`
        : "";
    const labelIdx = new Set<number>();
    [0, 4, 9, 14, 19, 24, 29, n - 1].forEach((i) => {
      if (i >= 0 && i < n) labelIdx.add(i);
    });
    return { points, linePath, areaPath, chartW, chartH, baselineY, labelIdx };
  }, [dailyData]);

  const hoveredPoint =
    hoveredDay !== null ? dailyChart.points[hoveredDay] : undefined;

  // Toggle a habit/day cell: optimistic + rollback on failure
  async function toggleHabitDay(habitId: string, dayStr: string) {
    setErr("");
    const existing = logs.find((l) => l.habit_id === habitId && l.day === dayStr);
    if (existing) {
      setLogs((prev) =>
        prev.filter((l) => !(l.habit_id === habitId && l.day === dayStr))
      );
      const { error } = await sb
        .from("habit_logs")
        .delete()
        .match({ habit_id: habitId, day: dayStr });
      if (error) {
        console.error("[Habits] Failed to remove habit log:", error);
        setErr(`Failed to update habit: ${error.message}`);
        setLogs((prev) =>
          prev.some((l) => l.habit_id === habitId && l.day === dayStr)
            ? prev
            : [...prev, existing]
        );
        return;
      }
      awardPoints(-2, "Habit undone");
      return;
    }
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setLogs((prev) => [...prev, { id: tempId, habit_id: habitId, day: dayStr }]);
    const { data, error } = await sb
      .from("habit_logs")
      .insert({ habit_id: habitId, day: dayStr })
      .select("id")
      .single();
    if (error) {
      console.error("[Habits] Failed to save habit log:", error);
      setErr(`Failed to update habit: ${error.message}`);
      setLogs((prev) => prev.filter((l) => l.id !== tempId));
    } else if (data) {
      const newId = (data as { id: string }).id;
      setLogs((prev) =>
        prev.map((l) => (l.id === tempId ? { ...l, id: newId } : l))
      );
      awardPoints(2, "Habit completed");
    }
  }

  function saveGoal(habitId: string, custom: number | null) {
    const next = { ...(goals ?? {}) };
    if (custom === null) delete next[habitId];
    else next[habitId] = custom;
    writeGoals(next);
    setGoals(next);
  }

  function openAddModal() {
    setModalMode("add");
    setEditingId(null);
    setFormName("");
    setFormFreq("daily");
    setFormGoal(String(daysInMonth));
    setFormErr("");
    setModalOpen(true);
  }

  function openEditModal(h: Habit) {
    setModalMode("edit");
    setEditingId(h.id);
    setFormName(h.name);
    setFormFreq(h.frequency);
    setFormGoal(String(goals?.[h.id] ?? daysInMonth));
    setFormErr("");
    setModalOpen(true);
  }

  function closeModal() {
    if (formSaving) return;
    setModalOpen(false);
    setFormErr("");
  }

  async function handleSaveHabit(e: FormEvent) {
    e.preventDefault();
    const name = formName.trim();
    const goalNum = Number(formGoal);
    if (!name) {
      setFormErr("Habit name is required.");
      return;
    }
    if (!Number.isInteger(goalNum) || goalNum < 1 || goalNum > 31) {
      setFormErr("Monthly goal must be a whole number between 1 and 31.");
      return;
    }
    setFormSaving(true);
    setFormErr("");

    if (modalMode === "add") {
      const { data, error } = await sb
        .from("habits")
        .insert({ name, frequency: formFreq })
        .select("id,name,frequency,archived,created_at")
        .single();
      if (error) {
        console.error("[Habits] Failed to create habit:", error);
        setFormErr(error.message);
        setFormSaving(false);
        return;
      }
      const created = data as Habit;
      setHabits((prev) => [...(prev ?? []), created]);
      if (goalNum !== daysInMonth) saveGoal(created.id, goalNum);
    } else if (editingId) {
      const { error } = await sb
        .from("habits")
        .update({ name, frequency: formFreq })
        .eq("id", editingId);
      if (error) {
        console.error("[Habits] Failed to update habit:", error);
        setFormErr(error.message);
        setFormSaving(false);
        return;
      }
      setHabits((prev) =>
        prev?.map((h) =>
          h.id === editingId ? { ...h, name, frequency: formFreq } : h
        ) ?? null
      );
      saveGoal(editingId, goalNum === daysInMonth ? null : goalNum);
    }

    setFormSaving(false);
    setModalOpen(false);
  }

  async function confirmDeleteHabit() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleting(true);
    const { error } = await sb.from("habits").delete().eq("id", target.id);
    setDeleting(false);
    if (error) {
      console.error("[Habits] Failed to delete habit:", error);
      setErr(error.message);
      setDeleteTarget(null);
      return;
    }
    setHabits((prev) => prev?.filter((h) => h.id !== target.id) ?? []);
    setLogs((prev) => prev.filter((l) => l.habit_id !== target.id));
    saveGoal(target.id, null);
    setDeleteTarget(null);
  }

  const donutR = 48;
  const donutC = 2 * Math.PI * donutR;
  const donutDash = (overallPct / 100) * donutC;
  const fillerRows =
    activeHabits.length > 0 ? Math.max(0, 10 - activeHabits.length) : 0;

  return (
    <div className="space-y-4 pb-8 sm:space-y-5">
      {err && (
        <div className="flex items-center gap-2 rounded-xl border border-bad/30 bg-bad/10 p-3 text-sm text-bad">
          <AlertTriangleIcon className="h-4 w-4 shrink-0" />
          <span className="flex-1">{err}</span>
          <button
            onClick={() => setErr("")}
            className="text-bad hover:opacity-75"
            aria-label="Dismiss error"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* ── ROW 1: Title & calendar, daily completion chart, overall donut ── */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Title & Calendar Settings */}
        <div className="card flex flex-col justify-between gap-4 lg:col-span-3">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-accent/15 text-accentLight">
                <CalendarIcon className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-sm font-bold tracking-[0.16em] text-white">
                  HABIT TRACKER
                </h1>
                <p className="text-[11px] text-mute">Monthly matrix & streaks</p>
              </div>
            </div>
            <div className="mt-4 rounded-xl border border-white/5 bg-surface/60 px-3 py-2.5">
              <div className="text-[10px] uppercase tracking-wider text-mute">
                Selected Period
              </div>
              <div className="mt-0.5 text-lg font-bold text-white">
                {MONTH_NAMES[month - 1]} {year}
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="mb-1 block text-[10px] uppercase tracking-wider text-mute">
                  Month
                </span>
                <select
                  value={month}
                  onChange={(e) => setMonth(Number(e.target.value))}
                  className="w-full rounded-lg border border-white/10 bg-surface px-2.5 py-2 text-xs text-slate-100 outline-none transition focus:border-accent"
                >
                  {MONTH_NAMES.map((name, i) => (
                    <option key={name} value={i + 1}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-[10px] uppercase tracking-wider text-mute">
                  Year
                </span>
                <select
                  value={year}
                  onChange={(e) => setYear(Number(e.target.value))}
                  className="w-full rounded-lg border border-white/10 bg-surface px-2.5 py-2 text-xs text-slate-100 outline-none transition focus:border-accent"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <button
              onClick={openAddModal}
              className="btn w-full py-2.5 text-xs shadow-glow"
            >
              <PlusIcon className="h-3.5 w-3.5" />
              <span>New Habit</span>
            </button>
          </div>
        </div>

        {/* Daily Completion Area Chart */}
        <div className="card min-w-0 lg:col-span-6">
          <div className="flex items-center justify-between gap-2 border-b border-white/5 pb-3">
            <div className="flex items-center gap-2">
              <TrendingUpIcon className="h-4 w-4 text-accentLight" />
              <div>
                <h2 className="text-sm font-semibold text-white">
                  Daily Completion
                </h2>
                <p className="text-[11px] text-mute">
                  Completion % per day in {MONTH_NAMES[month - 1]} {year}
                </p>
              </div>
            </div>
            <span className="badge border-accent/25 bg-accent/15 text-accentLight">
              {overallPct}%
            </span>
          </div>

          <div className="relative mt-3">
            <svg
              viewBox={`0 0 ${CH_W} ${CH_H}`}
              className="h-auto w-full select-none overflow-visible"
            >
              <defs>
                <linearGradient id="habitAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#8B5CF6" stopOpacity="0.45" />
                  <stop offset="100%" stopColor="#8B5CF6" stopOpacity="0.02" />
                </linearGradient>
              </defs>

              {/* Y gridlines */}
              {[0, 25, 50, 75, 100].map((v) => {
                const y =
                  CH_PT +
                  dailyChart.chartH -
                  (v / 100) * dailyChart.chartH;
                return (
                  <g key={v}>
                    <line
                      x1={CH_PL}
                      y1={y}
                      x2={CH_PL + dailyChart.chartW}
                      y2={y}
                      stroke="rgba(255,255,255,0.07)"
                      strokeDasharray={v === 0 ? "none" : "3,3"}
                    />
                    <text
                      x={CH_PL - 6}
                      y={y + 3.5}
                      textAnchor="end"
                      fontSize="9"
                      fill="#64748B"
                      fontFamily="monospace"
                    >
                      {v}%
                    </text>
                  </g>
                );
              })}

              {/* Area fill + line */}
              {dailyChart.areaPath && (
                <path d={dailyChart.areaPath} fill="url(#habitAreaGrad)" />
              )}
              {dailyChart.linePath && (
                <path
                  d={dailyChart.linePath}
                  fill="none"
                  stroke="#8B5CF6"
                  strokeWidth="2.4"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )}

              {/* Hover guide */}
              {hoveredPoint && (
                <line
                  x1={hoveredPoint.x}
                  y1={CH_PT}
                  x2={hoveredPoint.x}
                  y2={dailyChart.baselineY}
                  stroke="rgba(167,139,250,0.45)"
                  strokeDasharray="3,3"
                />
              )}

              {/* Data point dots */}
              {dailyChart.points.map((p) => {
                const isHovered = hoveredDay === p.index;
                return (
                  <circle
                    key={p.dateStr}
                    cx={p.x}
                    cy={p.y}
                    r={isHovered ? 4.5 : 2.3}
                    fill={isHovered ? "#A78BFA" : "#8B5CF6"}
                    stroke="#0B0F19"
                    strokeWidth={isHovered ? 1.5 : 0.8}
                  />
                );
              })}

              {/* X labels */}
              {dailyChart.points.map((p) =>
                dailyChart.labelIdx.has(p.index) ? (
                  <text
                    key={`x-${p.dateStr}`}
                    x={p.x}
                    y={CH_H - 8}
                    textAnchor="middle"
                    fontSize="9"
                    fill={p.isToday ? "#A78BFA" : "#64748B"}
                    fontWeight={p.isToday ? "bold" : "normal"}
                    fontFamily="monospace"
                  >
                    {p.dayNum}
                  </text>
                ) : null
              )}

              {/* Hover hit areas */}
              {dailyChart.points.map((p, i) => {
                const n = dailyChart.points.length;
                const stepW =
                  n > 1 ? dailyChart.chartW / (n - 1) : dailyChart.chartW;
                const x = Math.max(
                  CH_PL,
                  Math.min(CH_PL + dailyChart.chartW - stepW, p.x - stepW / 2)
                );
                return (
                  <rect
                    key={`hit-${p.dateStr}`}
                    x={x}
                    y={CH_PT}
                    width={stepW}
                    height={dailyChart.chartH}
                    fill="transparent"
                    className="cursor-pointer"
                    onPointerEnter={() => setHoveredDay(i)}
                    onPointerDown={() => setHoveredDay(i)}
                    onMouseLeave={() => setHoveredDay(null)}
                  />
                );
              })}
            </svg>

            {activeHabits.length === 0 && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <span className="rounded-full border border-white/10 bg-card/85 px-3 py-1.5 text-[11px] text-mute backdrop-blur-sm">
                  Add a habit to start tracking
                </span>
              </div>
            )}

            {hoveredPoint && (
              <div
                style={{
                  left: `${(hoveredPoint.x / CH_W) * 100}%`,
                  top: `${(hoveredPoint.y / CH_H) * 100}%`,
                  transform: "translate(-50%, -130%)",
                }}
                className="pointer-events-none absolute z-30 whitespace-nowrap rounded-xl border border-white/10 bg-card/95 px-3 py-2 text-xs shadow-2xl backdrop-blur-md"
              >
                <div className="font-semibold text-white">
                  {hoveredPoint.weekdayShort}, {MONTH_NAMES[month - 1]}{" "}
                  {hoveredPoint.dayNum}
                </div>
                <div className="mt-0.5 text-[11px] text-mute">
                  {hoveredPoint.count}/{activeHabits.length} habits ·{" "}
                  <span className="font-mono text-accentLight">
                    {Math.round(hoveredPoint.pct)}%
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Overall Daily Progress Donut */}
        <div className="card flex flex-col lg:col-span-3">
          <div className="flex items-center gap-2 border-b border-white/5 pb-3">
            <ActivityIcon className="h-4 w-4 text-accentLight" />
            <div>
              <h2 className="text-sm font-semibold text-white">
                Overall Daily Progress
              </h2>
              <p className="text-[11px] text-mute">Completed vs left</p>
            </div>
          </div>

          <div className="flex flex-1 flex-col items-center justify-center py-4">
            <svg viewBox="0 0 120 120" className="h-36 w-36">
              <circle
                cx="60"
                cy="60"
                r={donutR}
                fill="none"
                stroke="#182132"
                strokeWidth="11"
              />
              <circle
                cx="60"
                cy="60"
                r={donutR}
                fill="none"
                stroke="#8B5CF6"
                strokeWidth="11"
                strokeLinecap={overallPct > 0 ? "round" : "butt"}
                strokeDasharray={`${donutDash} ${donutC}`}
                transform="rotate(-90 60 60)"
                className="transition-all duration-300"
              />
              <text
                x="60"
                y="58"
                textAnchor="middle"
                fontSize="22"
                fontWeight="700"
                fill="#FFFFFF"
              >
                {overallPct}%
              </text>
              <text
                x="60"
                y="73"
                textAnchor="middle"
                fontSize="7.5"
                fill="#94A3B8"
                letterSpacing="0.08em"
              >
                COMPLETED
              </text>
            </svg>
          </div>

          <div className="mt-1 grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-xl border border-white/5 bg-surface/40 px-3 py-2">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-mute">
                <span className="h-2 w-2 rounded-full bg-accent" />
                Completed
              </div>
              <div className="mt-0.5 text-sm font-bold text-white">
                {totalCompleted}{" "}
                <span className="text-[10px] font-normal text-mute">
                  ({overallPct}%)
                </span>
              </div>
            </div>
            <div className="rounded-xl border border-white/5 bg-surface/40 px-3 py-2">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-mute">
                <span className="h-2 w-2 rounded-full bg-white/20" />
                Left
              </div>
              <div className="mt-0.5 text-sm font-bold text-slate-200">
                {totalLeft}{" "}
                <span className="text-[10px] font-normal text-mute">
                  ({100 - overallPct}%)
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── ROW 2: Weekly overview & Top 10 habits ── */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Weekly Overview */}
        <div className="card min-w-0 xl:col-span-8">
          <div className="flex items-center gap-2 border-b border-white/5 pb-3">
            <BarChartIcon className="h-4 w-4 text-accentLight" />
            <div>
              <h2 className="text-sm font-semibold text-white">Weekly Overview</h2>
              <p className="text-[11px] text-mute">
                Daily completed counts & weekly progress
              </p>
            </div>
          </div>

          <div className="mt-3 flex flex-col gap-4 lg:flex-row">
            {/* Global progress summary */}
            <div className="flex shrink-0 flex-col justify-center rounded-xl border border-white/5 bg-surface/50 p-3 lg:w-32">
              <span className="text-[10px] uppercase tracking-wider text-mute">
                Global Progress
              </span>
              <div className="mt-1 text-xl font-bold text-white">
                {totalCompleted}
                <span className="text-xs font-normal text-mute">
                  /{totalGoal}
                </span>
              </div>
              <div className="mt-1 text-2xl font-bold text-accentLight">
                {overallPct}%
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/5">
                <div
                  className="h-full rounded-full bg-accent transition-all"
                  style={{ width: `${overallPct}%` }}
                />
              </div>
            </div>

            {/* Week columns */}
            <div className="min-w-0 flex-1 overflow-x-auto pb-1">
              <div
                className="grid min-w-[640px] items-center gap-x-2 gap-y-1"
                style={{
                  gridTemplateColumns: `92px repeat(${weeklyData.length}, minmax(0, 1fr))`,
                }}
              >
                {/* Week headers */}
                <div />
                {weeklyData.map((w) => (
                  <div
                    key={`wh-${w.index}`}
                    className="rounded-lg border border-white/5 bg-surface/50 py-1 text-center text-[10px] font-semibold uppercase tracking-wider"
                    style={{ color: w.color }}
                  >
                    Week {w.index + 1}
                  </div>
                ))}

                {/* Bar chart row */}
                <div className="pr-1 text-right text-[10px] uppercase tracking-wider text-mute">
                  Daily
                </div>
                {weeklyData.map((w) => (
                  <div
                    key={`wb-${w.index}`}
                    className="flex h-28 items-end gap-1 rounded-xl border border-white/5 bg-surface/30 px-1.5 pb-1 pt-2"
                  >
                    {w.dayBars.map((d) => {
                      const hPct =
                        activeHabits.length > 0
                          ? (d.count / activeHabits.length) * 100
                          : 0;
                      return (
                        <div
                          key={d.dateStr}
                          className="relative flex h-full flex-1 items-end"
                          title={`${d.weekdayShort} ${MONTH_NAMES[month - 1]} ${d.dayNum}: ${d.count}/${activeHabits.length} habits (${Math.round(d.pct)}%)`}
                        >
                          {d.count > 0 && (
                            <span className="absolute inset-x-0 top-0 text-center font-mono text-[8px] text-mute">
                              {d.count}
                            </span>
                          )}
                          <div
                            className="w-full rounded-t-[3px] transition-all duration-200"
                            style={{
                              height: hPct > 0 ? `${Math.max(4, hPct)}%` : "0%",
                              backgroundColor: w.color,
                            }}
                          />
                        </div>
                      );
                    })}
                  </div>
                ))}

                {/* Day labels row */}
                <div />
                {weeklyData.map((w) => (
                  <div key={`wl-${w.index}`} className="flex gap-1 px-1.5 pb-1">
                    {w.dayBars.map((d) => (
                      <div key={d.dateStr} className="flex-1 text-center leading-tight">
                        <div className="text-[8px] text-mute">{d.weekday}</div>
                        <div
                          className={`font-mono text-[9px] ${
                            d.isToday
                              ? "font-bold text-accentLight"
                              : "text-slate-400"
                          }`}
                        >
                          {d.dayNum}
                        </div>
                      </div>
                    ))}
                  </div>
                ))}

                {/* Summary rows */}
                <div className="pr-1 text-right text-[9px] font-semibold uppercase tracking-wider text-mute">
                  Completed
                </div>
                {weeklyData.map((w) => (
                  <div
                    key={`wc-${w.index}`}
                    className="text-center text-xs font-semibold text-white"
                  >
                    {w.completed}
                  </div>
                ))}

                <div className="pr-1 text-right text-[9px] font-semibold uppercase tracking-wider text-mute">
                  Goal
                </div>
                {weeklyData.map((w) => (
                  <div
                    key={`wg-${w.index}`}
                    className="text-center font-mono text-xs text-slate-300"
                  >
                    {w.goal}
                  </div>
                ))}

                <div className="pr-1 text-right text-[9px] font-semibold uppercase tracking-wider text-mute">
                  Left
                </div>
                {weeklyData.map((w) => (
                  <div
                    key={`wleft-${w.index}`}
                    className="text-center font-mono text-xs text-mute"
                  >
                    {w.left}
                  </div>
                ))}

                <div className="pr-1 text-right text-[9px] font-semibold uppercase tracking-wider text-mute">
                  Weekly Progress
                </div>
                {weeklyData.map((w) => (
                  <div key={`wp-${w.index}`} className="px-0.5">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/5">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${w.progressWidth}%`,
                          backgroundColor: w.color,
                        }}
                      />
                    </div>
                    <div className="mt-0.5 text-center font-mono text-[9px] text-slate-300">
                      {w.completed}/{w.goal} · {w.pct}%
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Top 10 Daily Habits */}
        <div className="card min-w-0 xl:col-span-4">
          <div className="flex items-center gap-2 border-b border-white/5 pb-3">
            <FlameIcon className="h-4 w-4 text-warn" />
            <div>
              <h2 className="text-sm font-semibold text-white">
                Top 10 Daily Habits
              </h2>
              <p className="text-[11px] text-mute">
                Ranked by completion % in {MONTH_NAMES[month - 1]}
              </p>
            </div>
          </div>

          <div className="mt-3 space-y-1.5">
            {habits === null ? (
              <div className="py-8 text-center text-xs text-mute">
                Loading habits...
              </div>
            ) : activeHabits.length === 0 ? (
              <div className="py-8 text-center text-xs text-mute">
                No habits yet. Add one to see the ranking.
              </div>
            ) : (
              Array.from({ length: 10 }).map((_, i) => {
                const s = topHabits[i];
                if (!s) {
                  return (
                    <div
                      key={`top-empty-${i}`}
                      className="flex items-center gap-2.5 rounded-xl border border-white/5 bg-surface/15 px-2.5 py-2"
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-white/5 bg-surface text-[11px] font-bold text-mute/60">
                        {i + 1}
                      </span>
                      <span className="text-xs text-mute/40">—</span>
                    </div>
                  );
                }
                return (
                  <div
                    key={s.habit.id}
                    className="flex items-center gap-2.5 rounded-xl border border-white/5 bg-surface/40 px-2.5 py-2 transition hover:border-white/10"
                  >
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold ${
                        i < 3
                          ? "bg-accent text-white"
                          : "border border-white/5 bg-surface text-mute"
                      }`}
                    >
                      {i + 1}
                    </span>
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: s.color }}
                    />
                    <span className="flex-1 truncate text-xs font-medium text-slate-200">
                      {s.habit.name}
                    </span>
                    <span className="text-xs font-bold text-accentLight">
                      {s.pct}%
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </section>

      {/* ── ROW 3: Monthly checkbox matrix & per-habit progress ── */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Daily Habits Matrix */}
        <div className="card min-w-0 xl:col-span-8">
          <div className="flex min-h-[52px] items-center justify-between gap-2 border-b border-white/5 pb-3">
            <div className="flex items-center gap-2">
              <CheckIcon className="h-4 w-4 text-accentLight" />
              <div>
                <h2 className="text-sm font-semibold text-white">
                  Daily Habits Matrix
                </h2>
                <p className="text-[11px] text-mute">
                  Tap a checkbox to toggle · scroll sideways on mobile
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {logsLoading && (
                <span className="text-[10px] text-mute">Syncing…</span>
              )}
              <button
                onClick={openAddModal}
                className="inline-flex items-center gap-1 rounded-lg border border-accent/30 bg-accent/15 px-2.5 py-1.5 text-[11px] font-medium text-accentLight transition hover:bg-accent/25"
              >
                <PlusIcon className="h-3 w-3" />
                Add
              </button>
            </div>
          </div>

          <div className="mt-3">
            {habits === null ? (
              <div className="py-10 text-center text-xs text-mute">
                Loading habits...
              </div>
            ) : activeHabits.length === 0 ? (
              <div className="py-10 text-center text-mute">
                <p className="text-sm font-medium text-slate-200">
                  No active habits yet
                </p>
                <p className="mt-1 text-xs">
                  Create your first habit to start filling the monthly matrix.
                </p>
                <button
                  onClick={openAddModal}
                  className="btn mt-3 py-1.5 text-xs shadow-glow"
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                  <span>New Habit</span>
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto overscroll-x-contain pb-1">
                <table
                  className="table-fixed border-separate border-spacing-0 text-xs"
                  style={{
                    width: HABIT_COL_W + GOAL_COL_W + daysInMonth * DAY_COL_W,
                    minWidth: HABIT_COL_W + GOAL_COL_W + daysInMonth * DAY_COL_W,
                  }}
                >
                  <colgroup>
                    <col style={{ width: HABIT_COL_W }} />
                    <col style={{ width: GOAL_COL_W }} />
                    {days.map((d) => (
                      <col key={`col-${d.dateStr}`} style={{ width: DAY_COL_W }} />
                    ))}
                  </colgroup>
                  <thead>
                    <tr>
                      <th
                        rowSpan={2}
                        className="sticky left-0 z-30 h-[56px] border-b border-r border-white/10 bg-card px-2 text-left align-middle text-[10px] font-semibold uppercase tracking-wider text-mute"
                        style={{ width: HABIT_COL_W, minWidth: HABIT_COL_W }}
                      >
                        Habit
                      </th>
                      <th
                        rowSpan={2}
                        className="sticky z-30 h-[56px] border-b border-r border-white/10 bg-card px-1 text-center align-middle text-[10px] font-semibold uppercase tracking-wider text-mute"
                        style={{
                          left: HABIT_COL_W,
                          width: GOAL_COL_W,
                          minWidth: GOAL_COL_W,
                        }}
                      >
                        Goals
                      </th>
                      {weeks.map((w) => (
                        <th
                          key={`mwh-${w.index}`}
                          colSpan={w.days.length}
                          className="h-[22px] border-b border-l border-white/10 bg-card px-1 text-center text-[9px] font-semibold uppercase tracking-wider"
                          style={{ color: WEEK_COLORS[w.index % WEEK_COLORS.length] }}
                        >
                          Week {w.index + 1}
                        </th>
                      ))}
                    </tr>
                    <tr>
                      {days.map((d) => (
                        <th
                          key={`mdh-${d.dateStr}`}
                          className={`h-[34px] border-b border-white/10 bg-card px-0 text-center align-middle ${
                            d.index % 7 === 0 ? "border-l" : ""
                          }`}
                          style={{ width: DAY_COL_W, minWidth: DAY_COL_W }}
                        >
                          <div
                            className={`font-mono text-[10px] leading-none ${
                              d.isToday
                                ? "font-bold text-accentLight"
                                : "text-slate-400"
                            }`}
                          >
                            {d.dayNum}
                          </div>
                          <div className="mt-0.5 text-[8px] leading-none text-mute">
                            {d.weekday}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {habitStats.map((s) => {
                      const h = s.habit;
                      const doneDays = logMap.get(h.id) ?? new Set<string>();
                      return (
                        <tr key={h.id} className="group">
                          <td
                            className="sticky left-0 z-20 h-9 border-b border-r border-white/5 bg-card px-2 transition-colors group-hover:bg-[#151E30]"
                            style={{ width: HABIT_COL_W, minWidth: HABIT_COL_W }}
                          >
                            <div className="flex items-center gap-1.5">
                              <span
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{ backgroundColor: s.color }}
                              />
                              <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-100">
                                {h.name}
                              </span>
                              <button
                                onClick={() => openEditModal(h)}
                                className="shrink-0 rounded p-0.5 text-mute transition hover:text-white sm:opacity-0 sm:group-hover:opacity-100"
                                title="Edit habit"
                                aria-label={`Edit ${h.name}`}
                              >
                                <EditIcon className="h-3 w-3" />
                              </button>
                              <button
                                onClick={() => setDeleteTarget(h)}
                                className="shrink-0 rounded p-0.5 text-mute transition hover:text-bad sm:opacity-0 sm:group-hover:opacity-100"
                                title="Delete habit"
                                aria-label={`Delete ${h.name}`}
                              >
                                <TrashIcon className="h-3 w-3" />
                              </button>
                            </div>
                          </td>
                          <td
                            className="sticky z-20 h-9 border-b border-r border-white/5 bg-card px-1 text-center font-mono text-xs text-slate-300 transition-colors group-hover:bg-[#151E30]"
                            style={{
                              left: HABIT_COL_W,
                              width: GOAL_COL_W,
                              minWidth: GOAL_COL_W,
                            }}
                          >
                            {s.goal}
                          </td>
                          {days.map((d) => {
                            const isDone = doneDays.has(d.dateStr);
                            return (
                              <td
                                key={`${h.id}-${d.dateStr}`}
                                className={`h-9 border-b border-white/5 px-0 text-center ${
                                  d.index % 7 === 0 ? "border-l border-white/5" : ""
                                } ${d.isToday ? "bg-accent/[0.04]" : ""}`}
                                style={{ width: DAY_COL_W, minWidth: DAY_COL_W }}
                              >
                                <button
                                  onClick={() => toggleHabitDay(h.id, d.dateStr)}
                                  aria-pressed={isDone}
                                  aria-label={`${h.name} on ${d.dateStr}`}
                                  title={`${h.name} — ${d.dateStr}: ${
                                    isDone ? "Completed" : "Not completed"
                                  }`}
                                  className={`mx-auto flex h-5 w-5 items-center justify-center rounded-md border transition-all active:scale-90 ${
                                    isDone
                                      ? "border-accent bg-accent text-white shadow-glow"
                                      : "border-white/10 bg-surface hover:border-accent/60"
                                  }`}
                                >
                                  {isDone && <CheckIcon className="h-3 w-3" />}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                    {Array.from({ length: fillerRows }).map((_, r) => (
                      <tr key={`filler-${r}`}>
                        <td
                          className="sticky left-0 z-20 h-9 border-b border-r border-white/5 bg-card px-2"
                          style={{ width: HABIT_COL_W, minWidth: HABIT_COL_W }}
                        />
                        <td
                          className="sticky z-20 h-9 border-b border-r border-white/5 bg-card px-1"
                          style={{
                            left: HABIT_COL_W,
                            width: GOAL_COL_W,
                            minWidth: GOAL_COL_W,
                          }}
                        />
                        {days.map((d) => (
                          <td
                            key={`filler-${r}-${d.dateStr}`}
                            className={`h-9 border-b border-white/5 px-0 ${
                              d.index % 7 === 0 ? "border-l border-white/5" : ""
                            }`}
                            style={{ width: DAY_COL_W, minWidth: DAY_COL_W }}
                          />
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Per-Habit Progress Table */}
        <div className="card min-w-0 xl:col-span-4">
          <div className="flex min-h-[52px] items-center gap-2 border-b border-white/5 pb-3">
            <FlameIcon className="h-4 w-4 text-accentLight" />
            <div>
              <h2 className="text-sm font-semibold text-white">
                Per-Habit Progress
              </h2>
              <p className="text-[11px] text-mute">Monthly totals & streaks</p>
            </div>
          </div>

          <div className="mt-3 overflow-x-auto overscroll-x-contain pb-1">
            {habits === null || activeHabits.length === 0 ? (
              <div className="flex h-[56px] items-center justify-center text-xs text-mute">
                No habit data
              </div>
            ) : (
              <div className="min-w-[300px]">
                <div className="grid h-[56px] grid-cols-[minmax(34px,0.7fr)_minmax(26px,0.55fr)_minmax(84px,1.6fr)_minmax(44px,0.9fr)_minmax(44px,0.9fr)] items-center gap-1 border-b border-white/10 px-1 pb-1 text-[8px] font-semibold uppercase leading-tight tracking-wider text-mute">
                  <span>Completed</span>
                  <span>Left</span>
                  <span>Progress</span>
                  <span>Current Streak</span>
                  <span>Longest Streak</span>
                </div>
                {habitStats.map((s) => (
                  <div
                    key={s.habit.id}
                    className="grid h-9 grid-cols-[minmax(34px,0.7fr)_minmax(26px,0.55fr)_minmax(84px,1.6fr)_minmax(44px,0.9fr)_minmax(44px,0.9fr)] items-center gap-1 border-b border-white/5 px-1 text-xs"
                  >
                    <span className="font-semibold text-white">{s.completed}</span>
                    <span className="font-mono text-mute">{s.left}</span>
                    <div className="flex items-center gap-1.5">
                      <div className="h-1.5 min-w-[24px] flex-1 overflow-hidden rounded-full bg-surface">
                        <div
                          className="h-full rounded-full bg-accent transition-all"
                          style={{ width: `${s.pct}%` }}
                        />
                      </div>
                      <span className="w-8 shrink-0 text-right font-mono text-[10px] text-slate-300">
                        {s.pct}%
                      </span>
                    </div>
                    <span
                      className={`inline-flex items-center gap-0.5 font-mono ${
                        s.currentStreak > 0 ? "text-warn" : "text-mute"
                      }`}
                    >
                      <FlameIcon className="h-3 w-3 shrink-0" />
                      {s.currentStreak}
                    </span>
                    <span className="font-mono text-slate-300">
                      {s.longestStreak}
                    </span>
                  </div>
                ))}
                {Array.from({ length: fillerRows }).map((_, r) => (
                  <div
                    key={`pfiller-${r}`}
                    className="grid h-9 grid-cols-[minmax(34px,0.7fr)_minmax(26px,0.55fr)_minmax(84px,1.6fr)_minmax(44px,0.9fr)_minmax(44px,0.9fr)] items-center gap-1 border-b border-white/5 px-1"
                  >
                    {Array.from({ length: 5 }).map((_, c) => (
                      <span
                        key={c}
                        className="font-mono text-[10px] text-mute/20"
                      >
                        —
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ── Add / Edit Habit Modal ── */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={closeModal}
        >
          <form
            onSubmit={handleSaveHabit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-3xl border border-white/10 bg-card p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/5 pb-3">
              <h2 className="flex items-center gap-2 text-lg font-bold text-white">
                <FlameIcon className="h-5 w-5 text-accentLight" />
                <span>{modalMode === "add" ? "New Habit" : "Edit Habit"}</span>
              </h2>
              <button
                type="button"
                onClick={closeModal}
                className="rounded-lg p-1 text-mute transition hover:bg-white/5 hover:text-white"
                aria-label="Close"
              >
                <XIcon className="h-5 w-5" />
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-mute">
                Habit Name *
              </label>
              <input
                className="input"
                placeholder="e.g. Read 20 pages, Gym Workout, Meditate"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                autoFocus
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-mute">
                Tracking Frequency
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setFormFreq("daily")}
                  className={`rounded-xl border py-2.5 text-xs font-semibold transition ${
                    formFreq === "daily"
                      ? "border-accent bg-accent/20 text-white"
                      : "border-white/10 bg-surface text-mute hover:text-white"
                  }`}
                >
                  Daily Habit
                </button>
                <button
                  type="button"
                  onClick={() => setFormFreq("weekly")}
                  className={`rounded-xl border py-2.5 text-xs font-semibold transition ${
                    formFreq === "weekly"
                      ? "border-accent bg-accent/20 text-white"
                      : "border-white/10 bg-surface text-mute hover:text-white"
                  }`}
                >
                  Weekly Habit
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-mute">
                Monthly Goal (days)
              </label>
              <input
                type="number"
                min={1}
                max={31}
                className="input"
                value={formGoal}
                onChange={(e) => setFormGoal(e.target.value)}
              />
              <p className="mt-1 text-[11px] text-mute">
                Default for {MONTH_NAMES[month - 1]} {year} is {daysInMonth} days.
              </p>
            </div>

            {formErr && (
              <p className="flex items-center gap-1.5 text-xs text-bad">
                <AlertTriangleIcon className="h-3.5 w-3.5 shrink-0" />
                {formErr}
              </p>
            )}

            <div className="flex items-center gap-2 border-t border-white/5 pt-4">
              <button
                type="submit"
                className="btn flex-1 shadow-glow"
                disabled={formSaving}
              >
                {formSaving
                  ? "Saving..."
                  : modalMode === "add"
                  ? "Save Habit"
                  : "Save Changes"}
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={closeModal}
                disabled={formSaving}
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ── Delete Confirmation Modal ── */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!deleting) setDeleteTarget(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm space-y-4 rounded-3xl border border-white/10 bg-card p-6 shadow-2xl"
          >
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-bad/15 text-bad">
                <AlertTriangleIcon className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-white">Delete habit?</h2>
                <p className="text-xs text-mute">This action cannot be undone.</p>
              </div>
            </div>
            <p className="text-sm text-slate-300">
              Permanently delete{" "}
              <span className="font-semibold text-white">
                &ldquo;{deleteTarget.name}&rdquo;
              </span>{" "}
              and all of its check-ins?
            </p>
            <div className="flex items-center justify-end gap-2 border-t border-white/5 pt-4">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-danger"
                onClick={confirmDeleteHabit}
                disabled={deleting}
              >
                <TrashIcon className="h-4 w-4" />
                {deleting ? "Deleting..." : "Delete Habit"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
