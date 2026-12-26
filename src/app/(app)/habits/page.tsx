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
  ChevronLeftIcon,
  ChevronRightIcon,
  BarChartIcon,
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
  weekdayShort: string;
  isToday: boolean;
  isFuture: boolean;
};

type StripDay = {
  dateStr: string;
  dayNum: number;
  weekdayShort: string;
  isToday: boolean;
  isFuture: boolean;
};

type HabitStat = {
  habit: Habit;
  color: string;
  completed: number;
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

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const iso = (d: Date) => d.toLocaleDateString("en-CA");
const pad2 = (n: number) => String(n).padStart(2, "0");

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
  const currentMonthKey = todayStr.slice(0, 7);

  const [year, setYear] = useState(() => new Date().getFullYear());
  const [month, setMonth] = useState(() => new Date().getMonth() + 1);

  const [habits, setHabits] = useState<Habit[] | null>(null);
  const [logs, setLogs] = useState<HabitLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(true);
  const [err, setErr] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  // Add / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"add" | "edit">("add");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formName, setFormName] = useState("");
  const [formFreq, setFormFreq] = useState<"daily" | "weekly">("daily");
  const [formSaving, setFormSaving] = useState(false);
  const [formErr, setFormErr] = useState("");

  // Delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<Habit | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Chart hover state
  const [hoveredChartDay, setHoveredChartDay] = useState<number | null>(null);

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
        weekdayShort: dt.toLocaleDateString("en-US", { weekday: "short" }),
        isToday: dateStr === todayStr,
        isFuture: dateStr > todayStr,
      });
    }
    return list;
  }, [year, month, monthKey, daysInMonth, todayStr]);

  // 7-day strip: last 7 days of the selected period (ending today for the
  // current month), or the first 7 days when browsing a future month.
  const stripDays = useMemo<StripDay[]>(() => {
    const list: StripDay[] = [];
    const isFutureMonth = monthKey > currentMonthKey;
    let base: Date;
    if (isFutureMonth) base = new Date(year, month - 1, 1);
    else if (monthKey === currentMonthKey) base = new Date(`${todayStr}T00:00:00`);
    else base = new Date(`${lastStr}T00:00:00`);

    for (let i = 0; i < 7; i++) {
      const dt = new Date(base);
      if (isFutureMonth) dt.setDate(base.getDate() + i);
      else dt.setDate(base.getDate() - (6 - i));
      const dateStr = iso(dt);
      list.push({
        dateStr,
        dayNum: dt.getDate(),
        weekdayShort: dt.toLocaleDateString("en-US", { weekday: "short" }),
        isToday: dateStr === todayStr,
        isFuture: dateStr > todayStr,
      });
    }
    return list;
  }, [year, month, monthKey, currentMonthKey, todayStr, lastStr]);

  const stripStart = stripDays[0]?.dateStr ?? firstStr;
  const stripEnd = stripDays[stripDays.length - 1]?.dateStr ?? lastStr;
  const fetchStart = firstStr < stripStart ? firstStr : stripStart;
  const fetchEnd = lastStr > stripEnd ? lastStr : stripEnd;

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

  // Load logs covering the selected month, the 7-day strip, and today's
  // summary (so the "Today" pill stays accurate on any month).
  useEffect(() => {
    let cancelled = false;
    const cacheKey = `habits-logs:v2:${monthKey}:${todayStr}`;
    const cached = readCache<HabitLog[]>(cacheKey);
    if (cached) {
      setLogs(cached);
      setLogsLoading(false);
    } else {
      setLogs([]);
      setLogsLoading(true);
    }
    setHoveredChartDay(null);

    (async () => {
      const { data, error } = await sb
        .from("habit_logs")
        .select("*")
        .gte("day", fetchStart)
        .lte("day", fetchEnd)
        .order("day", { ascending: true });
      if (cancelled) return;
      if (error) {
        console.error("[Habits] Failed to load habit logs:", error);
        setErr(error.message);
        setLogsLoading(false);
        return;
      }
      let merged = (data as HabitLog[]) ?? [];
      if (todayStr < fetchStart || todayStr > fetchEnd) {
        const { data: todayRows, error: todayErr } = await sb
          .from("habit_logs")
          .select("*")
          .eq("day", todayStr);
        if (cancelled) return;
        if (todayErr) {
          console.error("[Habits] Failed to load today's habit logs:", todayErr);
        } else if (todayRows) {
          merged = [...merged, ...(todayRows as HabitLog[])];
        }
      }
      setLogs(merged);
      writeCache(cacheKey, merged);
      setLogsLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [sb, monthKey, fetchStart, fetchEnd, todayStr]);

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

  const habitStats = useMemo<HabitStat[]>(() => {
    return activeHabits.map((h, idx) => {
      const doneDays = logMap.get(h.id) ?? new Set<string>();
      const completed = days.reduce(
        (sum, d) => sum + (doneDays.has(d.dateStr) ? 1 : 0),
        0
      );
      const pct =
        daysInMonth > 0 ? Math.min(100, Math.round((completed / daysInMonth) * 100)) : 0;
      return {
        habit: h,
        color: HABIT_COLORS[idx % HABIT_COLORS.length],
        completed,
        pct,
        currentStreak: calcCurrentStreak(doneDays, monthKey, firstStr, lastStr, todayStr),
        longestStreak: calcLongestStreak(days, doneDays),
      };
    });
  }, [activeHabits, logMap, days, daysInMonth, monthKey, firstStr, lastStr, todayStr]);

  const totalCompleted = useMemo(
    () => habitStats.reduce((sum, s) => sum + s.completed, 0),
    [habitStats]
  );
  const monthlyRate =
    activeHabits.length > 0 && daysInMonth > 0
      ? Math.min(100, Math.round((totalCompleted / (activeHabits.length * daysInMonth)) * 100))
      : 0;
  const bestStreak = useMemo(
    () => habitStats.reduce((best, s) => Math.max(best, s.longestStreak), 0),
    [habitStats]
  );
  const todayDone = useMemo(
    () => activeHabits.filter((h) => logMap.get(h.id)?.has(todayStr)).length,
    [activeHabits, logMap, todayStr]
  );

  const dailyData = useMemo(() => {
    return days.map((d) => {
      let count = 0;
      for (const h of activeHabits) {
        if (logMap.get(h.id)?.has(d.dateStr)) count++;
      }
      return { ...d, count };
    });
  }, [days, activeHabits, logMap]);

  const chartMax = Math.max(activeHabits.length, 1);
  const hoveredData =
    hoveredChartDay !== null ? dailyData[hoveredChartDay] : undefined;
  const tooltipLeftPct = hoveredData
    ? Math.min(88, Math.max(12, ((hoveredData.index + 0.5) / dailyData.length) * 100))
    : 50;

  function shiftMonth(delta: number) {
    let nextMonth = month + delta;
    let nextYear = year;
    if (nextMonth < 1) {
      nextMonth = 12;
      nextYear -= 1;
    } else if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    }
    setMonth(nextMonth);
    setYear(nextYear);
    setHoveredChartDay(null);
  }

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

  function openAddModal() {
    setModalMode("add");
    setEditingId(null);
    setFormName("");
    setFormFreq("daily");
    setFormErr("");
    setModalOpen(true);
  }

  function openEditModal(h: Habit) {
    setModalMode("edit");
    setEditingId(h.id);
    setFormName(h.name);
    setFormFreq(h.frequency);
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
    if (!name) {
      setFormErr("Habit name is required.");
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
    setDeleteTarget(null);
  }

  const stripLabel =
    monthKey === currentMonthKey
      ? "Last 7 days"
      : monthKey > currentMonthKey
      ? "First 7 days"
      : "Last 7 days of month";

  return (
    <div className="space-y-5 pb-8 sm:space-y-6">
      {err && (
        <div className="flex items-center gap-2 rounded-xl border border-bad/30 bg-bad/10 p-3 text-sm text-bad">
          <AlertTriangleIcon className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 break-words">{err}</span>
          <button
            onClick={() => setErr("")}
            className="shrink-0 text-bad hover:opacity-75"
            aria-label="Dismiss error"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* ── Section 1: Header, month switcher and summary pills ── */}
      <section className="space-y-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Habits
            </h1>
            <p className="mt-1 text-sm text-mute">
              Small steps, every single day.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-0.5 rounded-xl border border-white/10 bg-surface p-1">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-mute transition hover:bg-white/5 hover:text-white active:scale-90"
                aria-label="Previous month"
              >
                <ChevronLeftIcon className="h-4 w-4" />
              </button>
              <span className="min-w-[136px] px-1 text-center text-sm font-semibold text-white sm:min-w-[152px]">
                {MONTH_NAMES[month - 1]} {year}
              </span>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-mute transition hover:bg-white/5 hover:text-white active:scale-90"
                aria-label="Next month"
              >
                <ChevronRightIcon className="h-4 w-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={openAddModal}
              className="btn py-2.5 text-sm shadow-glow"
            >
              <PlusIcon className="h-4 w-4" />
              <span>New Habit</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          <div className="card min-w-0 p-3 sm:p-4">
            <div className="truncate text-[10px] font-medium uppercase tracking-wider text-mute sm:text-[11px]">
              Today
            </div>
            <div className="mt-1 truncate text-sm font-bold text-white sm:text-lg">
              {todayDone}
              <span className="font-medium text-mute">/{activeHabits.length}</span>
              <span className="ml-1 text-[10px] font-normal text-mute sm:text-xs">
                done
              </span>
            </div>
          </div>
          <div className="card min-w-0 p-3 sm:p-4">
            <div className="truncate text-[10px] font-medium uppercase tracking-wider text-mute sm:text-[11px]">
              Monthly Rate
            </div>
            <div className="mt-1 truncate text-sm font-bold text-accentLight sm:text-lg">
              {monthlyRate}%
            </div>
          </div>
          <div className="card min-w-0 p-3 sm:p-4">
            <div className="truncate text-[10px] font-medium uppercase tracking-wider text-mute sm:text-[11px]">
              Best Streak
            </div>
            <div className="mt-1 flex items-center gap-1 truncate text-sm font-bold text-warn sm:text-lg">
              {bestStreak}
              <span className="text-[10px] font-normal text-mute sm:text-xs">
                days
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* ── Section 2: Clean habit cards ── */}
      <section className="space-y-3">
        {habits === null ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="card h-[154px] animate-pulse bg-card/60" />
            ))}
          </div>
        ) : activeHabits.length === 0 ? (
          <div className="card flex flex-col items-center justify-center px-6 py-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent/15 text-accentLight">
              <FlameIcon className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-base font-semibold text-white">
              No habits yet
            </h2>
            <p className="mt-1 max-w-xs text-sm text-mute">
              Create your first habit and start building your streak.
            </p>
            <button
              onClick={openAddModal}
              className="btn mt-5 shadow-glow"
            >
              <PlusIcon className="h-4 w-4" />
              <span>New Habit</span>
            </button>
          </div>
        ) : (
          habitStats.map((s) => {
            const h = s.habit;
            const doneDays = logMap.get(h.id) ?? new Set<string>();
            const isExpanded = Boolean(expanded[h.id]);
            return (
              <article key={h.id} className="card min-w-0 p-4 sm:p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                    <span
                      className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: s.color }}
                    />
                    <div className="min-w-0">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <h3 className="truncate text-sm font-semibold text-white sm:text-base">
                          {h.name}
                        </h3>
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                            s.currentStreak > 0
                              ? "border-warn/25 bg-warn/10 text-warn"
                              : "border-white/10 bg-surface text-mute"
                          }`}
                        >
                          <FlameIcon className="h-3 w-3" />
                          {s.currentStreak}d
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-mute">
                        {s.completed} of {daysInMonth} days completed
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
                    <span className="mr-1 text-sm font-bold tabular-nums text-accentLight sm:text-base">
                      {s.pct}%
                    </span>
                    <button
                      type="button"
                      onClick={() => openEditModal(h)}
                      className="rounded-lg p-1.5 text-mute transition hover:bg-white/5 hover:text-white"
                      title="Edit habit"
                      aria-label={`Edit ${h.name}`}
                    >
                      <EditIcon className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(h)}
                      className="rounded-lg p-1.5 text-mute transition hover:bg-bad/10 hover:text-bad"
                      title="Delete habit"
                      aria-label={`Delete ${h.name}`}
                    >
                      <TrashIcon className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* 7-day toggle strip */}
                <div className="mt-4 grid grid-cols-7 gap-1 sm:gap-2">
                  {stripDays.map((d) => {
                    const done = doneDays.has(d.dateStr);
                    return (
                      <button
                        key={d.dateStr}
                        type="button"
                        onClick={() => toggleHabitDay(h.id, d.dateStr)}
                        aria-pressed={done}
                        aria-label={`${h.name} on ${d.weekdayShort} ${d.dayNum}: ${
                          done ? "Completed" : "Not completed"
                        }`}
                        title={`${d.weekdayShort} ${d.dayNum} — ${
                          done ? "Completed" : "Not completed"
                        }`}
                        className="group flex min-w-0 flex-col items-center gap-1"
                      >
                        <span
                          className={`text-[10px] font-medium ${
                            d.isToday ? "text-accentLight" : "text-mute"
                          }`}
                        >
                          {d.weekdayShort}
                        </span>
                        <span
                          className={`mx-auto flex aspect-square w-9 max-w-full items-center justify-center rounded-full border text-xs font-semibold transition-all active:scale-90 sm:w-10 ${
                            done
                              ? "border-accent bg-accent text-white shadow-glow"
                              : d.isToday
                              ? "border-accent/60 bg-accent/10 text-accentLight hover:border-accent"
                              : "border-white/10 bg-surface text-slate-300 group-hover:border-accent/50 group-hover:bg-surfaceHover"
                          }`}
                        >
                          {done ? <CheckIcon className="h-4 w-4" /> : d.dayNum}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/5 pt-2.5">
                  <span className="text-[10px] text-mute/80">{stripLabel}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setExpanded((prev) => ({ ...prev, [h.id]: !prev[h.id] }))
                    }
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-mute transition hover:bg-white/5 hover:text-white"
                    aria-expanded={isExpanded}
                  >
                    <ChevronRightIcon
                      className={`h-3 w-3 transition-transform ${
                        isExpanded ? "rotate-90" : ""
                      }`}
                    />
                    <span>{isExpanded ? "Hide full month" : "Show full month"}</span>
                  </button>
                </div>

                {isExpanded && (
                  <div className="mt-3 border-t border-white/5 pt-3">
                    <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
                      {days.map((d) => {
                        const done = doneDays.has(d.dateStr);
                        return (
                          <button
                            key={d.dateStr}
                            type="button"
                            onClick={() => toggleHabitDay(h.id, d.dateStr)}
                            aria-pressed={done}
                            aria-label={`${h.name} on ${d.dateStr}: ${
                              done ? "Completed" : "Not completed"
                            }`}
                            title={`${MONTH_NAMES[month - 1]} ${d.dayNum} — ${
                              done ? "Completed" : "Not completed"
                            }`}
                            className={`flex h-8 w-full min-w-0 items-center justify-center rounded-lg border text-[11px] font-medium transition active:scale-90 ${
                              done
                                ? "border-accent bg-accent text-white shadow-sm"
                                : d.isToday
                                ? "border-accent/60 bg-accent/10 text-accentLight"
                                : d.isFuture
                                ? "border-white/5 bg-surface/40 text-mute/50 hover:border-accent/40"
                                : "border-white/10 bg-surface text-slate-300 hover:border-accent/50"
                            }`}
                          >
                            {d.dayNum}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </article>
            );
          })
        )}
      </section>

      {/* ── Section 3: Single clean daily bar chart ── */}
      <section className="card min-w-0 p-4 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accentLight">
              <BarChartIcon className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-sm font-semibold text-white sm:text-base">
                  Daily Completions
                </h2>
                {logsLoading && (
                  <span className="shrink-0 text-[10px] text-mute">Syncing…</span>
                )}
              </div>
              <p className="truncate text-[11px] text-mute sm:text-xs">
                Completed habits per day · {MONTH_NAMES[month - 1]} {year}
              </p>
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className="text-lg font-bold tabular-nums text-white sm:text-xl">
              {totalCompleted}
            </div>
            <div className="text-[10px] text-mute">check-ins</div>
          </div>
        </div>

        <div className="relative mt-5">
          {/* Bars */}
          <div className="relative flex h-40 items-end gap-[2px] sm:h-48 sm:gap-1.5">
            {/* Gridlines */}
            <div className="pointer-events-none absolute inset-0">
              {[0, 50, 100].map((p) => (
                <div
                  key={p}
                  className="absolute inset-x-0 border-t border-white/5"
                  style={{ bottom: `${p}%` }}
                />
              ))}
            </div>

            {dailyData.map((d) => {
              const active = hoveredChartDay === d.index;
              const heightPct =
                d.count > 0
                  ? `${Math.max(6, (d.count / chartMax) * 100)}%`
                  : "3px";
              return (
                <button
                  key={d.dateStr}
                  type="button"
                  onPointerEnter={() => setHoveredChartDay(d.index)}
                  onPointerLeave={(e) => {
                    if (e.pointerType === "mouse") {
                      setHoveredChartDay((prev) =>
                        prev === d.index ? null : prev
                      );
                    }
                  }}
                  onFocus={() => setHoveredChartDay(d.index)}
                  onBlur={() =>
                    setHoveredChartDay((prev) =>
                      prev === d.index ? null : prev
                    )
                  }
                  onClick={() => setHoveredChartDay(d.index)}
                  aria-label={`${d.weekdayShort}, ${MONTH_NAMES[month - 1]} ${
                    d.dayNum
                  }: ${d.count} of ${activeHabits.length} habits completed`}
                  className={`group relative z-10 flex h-full min-w-0 flex-1 cursor-pointer flex-col justify-end rounded-t-md outline-none focus-visible:ring-1 focus-visible:ring-accent ${
                    d.isToday ? "bg-accent/[0.04]" : ""
                  }`}
                >
                  <div
                    className={`w-full rounded-t-[4px] transition-all duration-300 ${
                      d.count > 0
                        ? d.isToday
                          ? "bg-gradient-to-t from-accent to-accentLight shadow-glow"
                          : "bg-gradient-to-t from-accent/80 to-purple-400/90"
                        : "bg-white/[0.07]"
                    } ${active ? "brightness-110" : "opacity-90 group-hover:opacity-100"}`}
                    style={{ height: heightPct }}
                  />
                </button>
              );
            })}
          </div>

          {/* X labels */}
          <div className="mt-1.5 flex gap-[2px] sm:gap-1.5">
            {dailyData.map((d) => {
              const showLabel =
                d.dayNum === 1 ||
                (d.dayNum % 5 === 0 && daysInMonth - d.dayNum >= 3) ||
                d.dayNum === daysInMonth;
              return (
                <div
                  key={`label-${d.dateStr}`}
                  className="min-w-0 flex-1 text-center"
                >
                  {showLabel && (
                    <span
                      className={`text-[9px] tabular-nums sm:text-[10px] ${
                        d.isToday
                          ? "font-bold text-accentLight"
                          : "text-mute"
                      }`}
                    >
                      {d.dayNum}
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {/* Tooltip */}
          <div
            aria-hidden={!hoveredData}
            className="pointer-events-none absolute z-20 transition-opacity duration-150"
            style={{
              left: `clamp(5rem, ${tooltipLeftPct}%, calc(100% - 5rem))`,
              top: "0.25rem",
              transform: "translateX(-50%)",
              opacity: hoveredData ? 1 : 0,
            }}
          >
            <div className="whitespace-nowrap rounded-xl border border-white/10 bg-card/95 px-3 py-2 text-xs shadow-2xl backdrop-blur-md">
              {hoveredData && (
                <>
                  <div className="font-semibold text-white">
                    {hoveredData.weekdayShort}, {MONTH_NAMES[month - 1]}{" "}
                    {hoveredData.dayNum}
                  </div>
                  <div className="mt-0.5 text-[11px] text-mute">
                    {hoveredData.count}/{activeHabits.length} habits ·{" "}
                    <span className="font-semibold text-accentLight">
                      {Math.round(
                        (hoveredData.count / Math.max(1, activeHabits.length)) * 100
                      )}
                      %
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>

          {activeHabits.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <span className="rounded-full border border-white/10 bg-card/85 px-3 py-1.5 text-[11px] text-mute backdrop-blur-sm">
                Add a habit to start tracking
              </span>
            </div>
          )}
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
