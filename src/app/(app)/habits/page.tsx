"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { readCache, writeCache } from "@/lib/cache";
import { awardPoints } from "@/lib/gamification";
import { triggerCompanionReaction } from "@/lib/companion";
import { triggerSoloCompletionAvatar } from "@/lib/avatarEvents";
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
import ProtectedText from "@/components/ProtectedText";
import { ConveyorStrip, GearLoader } from "@/components/MechSuite";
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
  TrendingUpIcon,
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

type MiniDay = {
  dateStr: string;
  dayNum: number;
  monthShort: string;
  isToday: boolean;
};

type HabitStat = {
  habit: Habit;
  color: string;
  completed: number;
  pct: number;
  currentStreak: number;
};

type HeatCell =
  | { key: string; empty: true }
  | { key: string; empty: false; day: DayInfo; count: number };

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

const CH_W = 600;
const CH_H = 280;
const CH_PL = 52;
const CH_PR = 16;
const CH_PT = 18;
const CH_PB = 36;

const iso = (d: Date) => d.toLocaleDateString("en-CA");
const pad2 = (n: number) => String(n).padStart(2, "0");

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

function calcCurrentStreak(doneDays: Set<string>, todayStr: string) {
  const cursor = new Date(`${todayStr}T00:00:00`);
  // Today not logged yet should not break an ongoing streak.
  if (!doneDays.has(todayStr)) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (doneDays.has(iso(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

function heatCellStyle(count: number, total: number) {
  if (count <= 0 || total <= 0) {
    return {
      backgroundColor: "rgba(255,255,255,0.06)",
      borderColor: "rgba(255,255,255,0.06)",
    };
  }
  const ratio = count / total;
  const alpha = ratio <= 0.25 ? 0.3 : ratio <= 0.5 ? 0.5 : ratio <= 0.75 ? 0.72 : 0.92;
  return {
    backgroundColor: `rgba(139,92,246,${alpha})`,
    borderColor: `rgba(167,139,250,${Math.min(1, alpha + 0.2)})`,
  };
}

export default function HabitsPage() {
  const sb = useMemo(() => supabaseBrowser(), []);
  const e2ee = useE2EE();
  const todayStr = useMemo(() => iso(new Date()), []);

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

  // Chart / heatmap hover state
  const [hoveredChartDay, setHoveredChartDay] = useState<number | null>(null);
  const [hoveredHeatDay, setHoveredHeatDay] = useState<number | null>(null);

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

  // Quick check-in strip: the last 7 real days ending today.
  const stripDays = useMemo<StripDay[]>(() => {
    const list: StripDay[] = [];
    const base = new Date(`${todayStr}T00:00:00`);
    for (let i = 6; i >= 0; i--) {
      const dt = new Date(base);
      dt.setDate(base.getDate() - i);
      const dateStr = iso(dt);
      list.push({
        dateStr,
        dayNum: dt.getDate(),
        weekdayShort: dt.toLocaleDateString("en-US", { weekday: "short" }),
        isToday: dateStr === todayStr,
        isFuture: false,
      });
    }
    return list;
  }, [todayStr]);

  // Mini habit heatmaps: the last 30 real days ending today.
  const last30Days = useMemo<MiniDay[]>(() => {
    const list: MiniDay[] = [];
    const base = new Date(`${todayStr}T00:00:00`);
    for (let i = 29; i >= 0; i--) {
      const dt = new Date(base);
      dt.setDate(base.getDate() - i);
      const dateStr = iso(dt);
      list.push({
        dateStr,
        dayNum: dt.getDate(),
        monthShort: dt.toLocaleDateString("en-US", { month: "short" }),
        isToday: dateStr === todayStr,
      });
    }
    return list;
  }, [todayStr]);

  const last30Start = last30Days[0]?.dateStr ?? todayStr;
  const streakStart = useMemo(() => {
    const dt = new Date(`${todayStr}T00:00:00`);
    dt.setDate(dt.getDate() - 180);
    return iso(dt);
  }, [todayStr]);

  // Load habits
  const loadHabits = useCallback(async () => {
    await initE2EE();
    const { data, error } = await sb
      .from("habits")
      .select("*")
      .order("created_at", { ascending: true });
    if (error) {
      console.error("[Habits] Failed to load habits:", error);
      setErr(error.message);
      return;
    }
    const decrypted = await Promise.all(
      ((data as Habit[]) ?? []).map(async (habit) => ({
        ...habit,
        name: await decryptField(habit.name),
      }))
    );
    setHabits(decrypted);
    if (!isE2EEEnabled()) writeCache("habits:v2", decrypted);
  }, [sb]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await initE2EE();
      if (cancelled) return;
      if (isE2EELocked()) {
        setHabits(null);
      } else if (!isE2EEEnabled()) {
        const cached = readCache<Habit[]>("habits:v2");
        if (cached) setHabits(cached);
      }
      if (!cancelled) await loadHabits();
    })();
    return () => {
      cancelled = true;
    };
  }, [loadHabits, e2ee.epoch]);

  // Load logs for the selected month, recent 30-day window, and streak history.
  useEffect(() => {
    let cancelled = false;
    const cacheKey = `habits-logs:v4:${monthKey}:${todayStr}`;
    const cached = readCache<HabitLog[]>(cacheKey);
    if (cached) {
      setLogs(cached);
      setLogsLoading(false);
    } else {
      setLogs([]);
      setLogsLoading(true);
    }
    setHoveredChartDay(null);
    setHoveredHeatDay(null);

    (async () => {
      const [monthRes, recentRes, streakRes] = await Promise.all([
        sb
          .from("habit_logs")
          .select("*")
          .gte("day", firstStr)
          .lte("day", lastStr)
          .order("day", { ascending: true }),
        sb
          .from("habit_logs")
          .select("*")
          .gte("day", last30Start)
          .lte("day", todayStr)
          .order("day", { ascending: true }),
        sb
          .from("habit_logs")
          .select("*")
          .gte("day", streakStart)
          .lte("day", todayStr)
          .order("day", { ascending: false })
          .limit(1000),
      ]);
      if (cancelled) return;

      const rows: HabitLog[] = [];
      let loadError: string | null = null;
      if (monthRes.error) {
        console.error("[Habits] Failed to load habit logs:", monthRes.error);
        loadError = monthRes.error.message;
      } else if (monthRes.data) {
        rows.push(...(monthRes.data as HabitLog[]));
      }
      if (recentRes.error) {
        console.error("[Habits] Failed to load recent habit logs:", recentRes.error);
        loadError = loadError ?? recentRes.error.message;
      } else if (recentRes.data) {
        rows.push(...(recentRes.data as HabitLog[]));
      }
      if (streakRes.error) {
        console.error("[Habits] Failed to load streak history:", streakRes.error);
        loadError = loadError ?? streakRes.error.message;
      } else if (streakRes.data) {
        rows.push(...(streakRes.data as HabitLog[]));
      }

      if (loadError) setErr(loadError);
      const merged = Array.from(new Map(rows.map((r) => [r.id, r])).values());
      setLogs(merged);
      writeCache(cacheKey, merged);
      setLogsLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [sb, monthKey, firstStr, lastStr, last30Start, streakStart, todayStr]);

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
        currentStreak: calcCurrentStreak(doneDays, todayStr),
      };
    });
  }, [activeHabits, logMap, days, daysInMonth, todayStr]);

  const totalCompleted = useMemo(
    () => habitStats.reduce((sum, s) => sum + s.completed, 0),
    [habitStats]
  );
  const monthlyRate =
    activeHabits.length > 0 && daysInMonth > 0
      ? Math.min(100, Math.round((totalCompleted / (activeHabits.length * daysInMonth)) * 100))
      : 0;
  const activeStreak = useMemo(
    () => habitStats.reduce((best, s) => Math.max(best, s.currentStreak), 0),
    [habitStats]
  );
  const todayDone = useMemo(
    () => activeHabits.filter((h) => logMap.get(h.id)?.has(todayStr)).length,
    [activeHabits, logMap, todayStr]
  );
  const todayPct =
    activeHabits.length > 0 ? Math.round((todayDone / activeHabits.length) * 100) : 0;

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
    days.forEach((d, i) => {
      if (
        d.dayNum === 1 ||
        (d.dayNum % 5 === 0 && daysInMonth - d.dayNum >= 3) ||
        d.dayNum === daysInMonth
      ) {
        labelIdx.add(i);
      }
    });
    return { points, linePath, areaPath, chartW, chartH, baselineY, labelIdx };
  }, [dailyData, days, daysInMonth]);

  const hoveredPoint =
    hoveredChartDay !== null ? dailyChart.points[hoveredChartDay] : undefined;
  const chartTooltipLeft = hoveredPoint
    ? Math.min(88, Math.max(12, ((hoveredPoint.index + 0.5) / dailyData.length) * 100))
    : 50;
  const avgDailyPct =
    dailyData.length > 0
      ? Math.round(dailyData.reduce((sum, d) => sum + d.pct, 0) / dailyData.length)
      : 0;
  const bestDay = useMemo(() => {
    if (dailyData.length === 0) return null;
    return dailyData.reduce((best, d) => (d.count > best.count ? d : best), dailyData[0]);
  }, [dailyData]);

  // GitHub-style month heatmap cells (columns = weeks, rows = Sun–Sat)
  const heatCells = useMemo<HeatCell[]>(() => {
    const leading = new Date(year, month - 1, 1).getDay();
    const cells: HeatCell[] = [];
    for (let i = 0; i < leading; i++) cells.push({ key: `blank-${i}`, empty: true });
    for (const d of days) {
      cells.push({
        key: d.dateStr,
        empty: false,
        day: d,
        count: dailyData[d.index]?.count ?? 0,
      });
    }
    return cells;
  }, [year, month, days, dailyData]);
  const heatWeeks = Math.max(1, Math.ceil(heatCells.length / 7));
  const heatActiveDays = dailyData.filter((d) => d.count > 0).length;
  const hoveredHeat = hoveredHeatDay !== null ? dailyData[hoveredHeatDay] : undefined;

  const donutR = 18;
  const donutC = 2 * Math.PI * donutR;
  const donutDash = (monthlyRate / 100) * donutC;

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
    setHoveredHeatDay(null);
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
      scheduleSocialSync({ stats: true });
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
      triggerCompanionReaction("Habit done! Keep the streak alive! 🔥");
      triggerSoloCompletionAvatar("habit");
      scheduleSocialSync({ stats: true });
    }
  }

  function openAddModal() {
    if (isE2EELocked()) {
      setErr("Unlock Privacy Lock in Edit Profile to add encrypted habits.");
      return;
    }
    setModalMode("add");
    setEditingId(null);
    setFormName("");
    setFormFreq("daily");
    setFormErr("");
    setModalOpen(true);
  }

  function openEditModal(h: Habit) {
    if (isE2EELocked() || h.name === LOCKED_PLACEHOLDER) {
      setErr("Unlock Privacy Lock in Edit Profile to edit this habit.");
      return;
    }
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
    if (isE2EELocked()) {
      setFormErr("Unlock Privacy Lock in Edit Profile to save encrypted habits.");
      return;
    }
    setFormSaving(true);
    setFormErr("");

    let dbName: string;
    try {
      dbName = await encryptField(name);
    } catch (err) {
      console.error("[Habits] Failed to encrypt habit name:", err);
      setFormErr(err instanceof Error ? err.message : "Could not encrypt habit name.");
      setFormSaving(false);
      return;
    }

    if (modalMode === "add") {
      const { data, error } = await sb
        .from("habits")
        .insert({ name: dbName, frequency: formFreq })
        .select("id,name,frequency,archived,created_at")
        .single();
      if (error) {
        console.error("[Habits] Failed to create habit:", error);
        setFormErr(error.message);
        setFormSaving(false);
        return;
      }
      const created: Habit = { ...(data as Habit), name };
      setHabits((prev) => [...(prev ?? []), created]);
    } else if (editingId) {
      const { error } = await sb
        .from("habits")
        .update({ name: dbName, frequency: formFreq })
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
    scheduleSocialSync({ stats: true });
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
    scheduleSocialSync({ stats: true });
  }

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

      {/* ── Section 1: Header + consistency overview cards ── */}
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

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 sm:gap-3">
          {/* Today */}
          <div className="card min-w-0 p-3.5 sm:p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[10px] font-medium uppercase tracking-wider text-mute sm:text-[11px]">
                Today
              </span>
              <span className="shrink-0 text-[10px] font-medium text-mute sm:text-[11px]">
                {todayPct}%
              </span>
            </div>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="text-xl font-bold tabular-nums text-white sm:text-2xl">
                {todayDone}
              </span>
              <span className="text-sm font-medium text-mute">
                / {activeHabits.length} done
              </span>
            </div>
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/5">
              <div
                className="h-full rounded-full bg-gradient-to-r from-accent to-accentLight transition-all duration-500"
                style={{ width: `${todayPct}%` }}
              />
            </div>
          </div>

          {/* Monthly Consistency */}
          <div className="card flex min-w-0 items-center justify-between gap-3 p-3.5 sm:p-4">
            <div className="min-w-0">
              <div className="truncate text-[10px] font-medium uppercase tracking-wider text-mute sm:text-[11px]">
                Monthly Consistency
              </div>
              <div className="mt-1 text-xl font-bold tabular-nums text-accentLight sm:text-2xl">
                {monthlyRate}%
              </div>
              <div className="mt-0.5 text-[11px] text-mute">
                {totalCompleted} check-ins
              </div>
            </div>
            <div className="relative h-12 w-12 shrink-0 sm:h-14 sm:w-14">
              <svg viewBox="0 0 44 44" className="h-full w-full">
                <circle
                  cx="22"
                  cy="22"
                  r={donutR}
                  fill="none"
                  stroke="rgba(255,255,255,0.08)"
                  strokeWidth="4.5"
                />
                <circle
                  cx="22"
                  cy="22"
                  r={donutR}
                  fill="none"
                  stroke="#8B5CF6"
                  strokeWidth="4.5"
                  strokeLinecap={monthlyRate > 0 ? "round" : "butt"}
                  strokeDasharray={`${donutDash} ${donutC}`}
                  transform="rotate(-90 22 22)"
                  className="transition-all duration-500"
                />
              </svg>
            </div>
          </div>

          {/* Active Streak */}
          <div className="card min-w-0 p-3.5 sm:p-4">
            <div className="truncate text-[10px] font-medium uppercase tracking-wider text-mute sm:text-[11px]">
              Active Streak
            </div>
            <div className="mt-1 flex items-center gap-1.5">
              <FlameIcon className="h-5 w-5 shrink-0 text-warn sm:h-6 sm:w-6" />
              <span className="text-xl font-bold tabular-nums text-white sm:text-2xl">
                {activeStreak}
              </span>
              <span className="text-sm font-medium text-mute">
                days
              </span>
            </div>
            <div className="mt-1 truncate text-[11px] text-mute">
              {activeStreak > 0 ? "Best ongoing habit streak" : "Complete a habit to start"}
            </div>
          </div>
        </div>
      </section>

      {/* ── Section 2: Visual graphs row ── */}
      <section className="grid grid-cols-1 gap-3 lg:grid-cols-12 lg:gap-4">
        {/* Daily Consistency Area Chart */}
        <div className="card min-w-0 p-4 sm:p-5 lg:col-span-7">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accentLight">
                <TrendingUpIcon className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="truncate text-sm font-semibold text-white sm:text-base">
                    Daily Consistency
                  </h2>
                  {logsLoading && (
                    <span className="shrink-0 text-[10px] text-mute">Syncing…</span>
                  )}
                </div>
                <p className="truncate text-[11px] text-mute sm:text-xs">
                  Completion rate per day · {MONTH_NAMES[month - 1]} {year}
                </p>
              </div>
            </div>
            <span className="shrink-0 rounded-full border border-accent/25 bg-accent/10 px-2.5 py-1 text-[11px] font-semibold text-accentLight">
              {monthlyRate}%
            </span>
          </div>

          <div className="relative mt-4">
            <svg
              viewBox={`0 0 ${CH_W} ${CH_H}`}
              className="h-auto w-full select-none overflow-visible"
              role="img"
              aria-label={`Daily completion percentage for ${MONTH_NAMES[month - 1]} ${year}`}
            >
              <defs>
                <linearGradient id="habitConsistencyGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#8B5CF6" stopOpacity="0.42" />
                  <stop offset="100%" stopColor="#8B5CF6" stopOpacity="0.02" />
                </linearGradient>
              </defs>

              {/* Y gridlines & labels */}
              {[0, 25, 50, 75, 100].map((v) => {
                const y = CH_PT + dailyChart.chartH - (v / 100) * dailyChart.chartH;
                return (
                  <g key={v}>
                    <line
                      x1={CH_PL}
                      y1={y}
                      x2={CH_PL + dailyChart.chartW}
                      y2={y}
                      stroke="rgba(255,255,255,0.06)"
                      strokeDasharray={v === 0 ? "none" : "3,4"}
                    />
                    {(v === 0 || v === 50 || v === 100) && (
                      <text
                        x={CH_PL - 8}
                        y={y + 5.5}
                        textAnchor="end"
                        fontSize="17"
                        fill="#64748B"
                        fontFamily="monospace"
                      >
                        {v}%
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Area + smooth line */}
              {dailyChart.areaPath && (
                <path d={dailyChart.areaPath} fill="url(#habitConsistencyGrad)" />
              )}
              {dailyChart.linePath && (
                <path
                  d={dailyChart.linePath}
                  fill="none"
                  stroke="#8B5CF6"
                  strokeWidth="2.8"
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

              {/* Data dots */}
              {dailyChart.points.map((p) => {
                const isHovered = hoveredChartDay === p.index;
                return (
                  <circle
                    key={p.dateStr}
                    cx={p.x}
                    cy={p.y}
                    r={isHovered ? 5.2 : 2.8}
                    fill={isHovered ? "#A78BFA" : "#8B5CF6"}
                    stroke="#0B0F19"
                    strokeWidth={isHovered ? 1.6 : 0.8}
                  />
                );
              })}

              {/* X labels */}
              {dailyChart.points.map((p) =>
                dailyChart.labelIdx.has(p.index) ? (
                  <text
                    key={`x-${p.dateStr}`}
                    x={p.x}
                    y={CH_H - 9}
                    textAnchor="middle"
                    fontSize="17"
                    fill={p.isToday ? "#A78BFA" : "#64748B"}
                    fontWeight={p.isToday ? "bold" : "normal"}
                    fontFamily="monospace"
                  >
                    {p.dayNum}
                  </text>
                ) : null
              )}

              {/* Interaction hit areas */}
              {dailyChart.points.map((p) => {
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
                    tabIndex={0}
                    className="cursor-pointer outline-none"
                    aria-label={`${p.weekdayShort}, ${MONTH_NAMES[month - 1].slice(0, 3)} ${p.dayNum}: ${p.count} of ${activeHabits.length} habits, ${Math.round(p.pct)}%`}
                    onPointerEnter={() => setHoveredChartDay(p.index)}
                    onPointerLeave={(e) => {
                      if (e.pointerType === "mouse") {
                        setHoveredChartDay((prev) =>
                          prev === p.index ? null : prev
                        );
                      }
                    }}
                    onFocus={() => setHoveredChartDay(p.index)}
                    onBlur={() =>
                      setHoveredChartDay((prev) =>
                        prev === p.index ? null : prev
                      )
                    }
                    onClick={() => setHoveredChartDay(p.index)}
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

            <div
              aria-hidden={!hoveredPoint}
              className="pointer-events-none absolute z-20 transition-opacity duration-150"
              style={{
                left: `clamp(5rem, ${chartTooltipLeft}%, calc(100% - 5rem))`,
                top: "0.25rem",
                transform: "translateX(-50%)",
                opacity: hoveredPoint ? 1 : 0,
              }}
            >
              <div className="whitespace-nowrap rounded-xl border border-white/10 bg-card/95 px-3 py-2 text-xs shadow-2xl backdrop-blur-md">
                {hoveredPoint && (
                  <>
                    <div className="font-semibold text-white">
                      {hoveredPoint.weekdayShort},{" "}
                      {MONTH_NAMES[month - 1].slice(0, 3)} {hoveredPoint.dayNum}
                    </div>
                    <div className="mt-0.5 text-[11px] text-mute">
                      {hoveredPoint.count}/{activeHabits.length} habits ·{" "}
                      <span className="font-semibold text-accentLight">
                        {Math.round(hoveredPoint.pct)}%
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] text-mute">
            <span>
              Avg daily consistency:{" "}
              <span className="font-semibold text-slate-200">{avgDailyPct}%</span>
            </span>
            <span>
              Best day:{" "}
              <span className="font-semibold text-slate-200">
                {bestDay && bestDay.count > 0
                  ? `${bestDay.weekdayShort} ${bestDay.dayNum} · ${bestDay.count}/${activeHabits.length}`
                  : "—"}
              </span>
            </span>
          </div>
        </div>

        {/* Activity Heatmap */}
        <div className="card min-w-0 p-4 sm:p-5 lg:col-span-5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accentLight">
                <ActivityIcon className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold text-white sm:text-base">
                  Activity Heatmap
                </h2>
                <p className="truncate text-[11px] text-mute sm:text-xs">
                  Daily habit completion · {MONTH_NAMES[month - 1]} {year}
                </p>
              </div>
            </div>
            <span className="shrink-0 rounded-full border border-accent/25 bg-accent/10 px-2.5 py-1 text-[10px] font-semibold text-accentLight sm:text-[11px]">
              {heatActiveDays} active day{heatActiveDays === 1 ? "" : "s"}
            </span>
          </div>

          {/* Hover tooltip pill */}
          <div className="mt-4 flex h-7 items-center justify-center">
            <span
              aria-live="polite"
              className={`max-w-full truncate whitespace-nowrap rounded-full border border-accent/30 bg-accent/10 px-3 py-1 text-[11px] font-medium text-accentLight transition-opacity duration-150 ${
                hoveredHeat ? "opacity-100" : "opacity-0"
              }`}
            >
              {hoveredHeat
                ? `${hoveredHeat.weekdayShort}, ${MONTH_NAMES[month - 1].slice(0, 3)} ${hoveredHeat.dayNum} · ${hoveredHeat.count}/${activeHabits.length} done`
                : "Hover a day"}
            </span>
          </div>

          {/* GitHub-style grid: columns = weeks, rows = Sun–Sat */}
          <div className="flex justify-center">
            <div
              className="grid grid-flow-col grid-rows-7 gap-1.5"
              style={{
                gridTemplateColumns: `16px repeat(${heatWeeks}, clamp(20px, 6.5vw, 24px))`,
              }}
            >
              {["", "Mon", "", "Wed", "", "Fri", ""].map((label, row) => (
                <div
                  key={`heat-wd-${row}`}
                  className="flex items-center justify-end pr-0.5 text-[8px] font-medium text-mute/80"
                >
                  {label}
                </div>
              ))}
              {heatCells.map((cell) =>
                cell.empty ? (
                  <div key={cell.key} className="aspect-square w-full" />
                ) : (
                  <button
                    key={cell.key}
                    type="button"
                    onPointerEnter={() => setHoveredHeatDay(cell.day.index)}
                    onPointerLeave={(e) => {
                      if (e.pointerType === "mouse") {
                        setHoveredHeatDay((prev) =>
                          prev === cell.day.index ? null : prev
                        );
                      }
                    }}
                    onClick={() => setHoveredHeatDay(cell.day.index)}
                    onFocus={() => setHoveredHeatDay(cell.day.index)}
                    onBlur={() =>
                      setHoveredHeatDay((prev) =>
                        prev === cell.day.index ? null : prev
                      )
                    }
                    title={`${cell.day.weekdayShort}, ${MONTH_NAMES[month - 1].slice(0, 3)} ${cell.day.dayNum} — ${cell.count}/${activeHabits.length} done`}
                    aria-label={`${cell.day.weekdayShort}, ${MONTH_NAMES[month - 1]} ${cell.day.dayNum}: ${cell.count} of ${activeHabits.length} habits completed`}
                    className={`aspect-square w-full rounded-[5px] border p-0 transition-all duration-150 focus:outline-none focus-visible:ring-1 focus-visible:ring-accentLight ${
                      cell.day.isToday ? "ring-1 ring-accentLight/80" : ""
                    } ${hoveredHeatDay === cell.day.index ? "z-10 scale-110" : ""}`}
                    style={heatCellStyle(cell.count, activeHabits.length)}
                  />
                )
              )}
            </div>
          </div>

          {/* Legend */}
          <div className="mt-3 flex items-center justify-center gap-1.5 text-[10px] text-mute">
            <span>Less</span>
            {[0, 0.3, 0.5, 0.72, 0.95].map((a) => (
              <span
                key={a}
                className="h-3 w-3 rounded-[3px] border border-white/5"
                style={{
                  backgroundColor:
                    a === 0 ? "rgba(255,255,255,0.06)" : `rgba(139,92,246,${a})`,
                }}
              />
            ))}
            <span>More</span>
          </div>
        </div>
      </section>

      {/* ── Section 3: Habit cards with mini streak heatmap ── */}
      <section className="space-y-3">
        {habits === null ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2 px-1 text-xs text-mute">
              <GearLoader size={26} />
              <span>Loading habits...</span>
            </div>
            {[0, 1, 2].map((i) => (
              <div key={i} className="card h-[248px] animate-pulse bg-card/60" />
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
            <button onClick={openAddModal} className="btn mt-5 shadow-glow">
              <PlusIcon className="h-4 w-4" />
              <span>New Habit</span>
            </button>
          </div>
        ) : (
          habitStats.map((s) => {
            const h = s.habit;
            const doneDays = logMap.get(h.id) ?? new Set<string>();
            const isExpanded = Boolean(expanded[h.id]);
            const recent30Done = last30Days.reduce(
              (sum, d) => sum + (doneDays.has(d.dateStr) ? 1 : 0),
              0
            );
            return (
              <article key={h.id} className="card mf-eng-hover min-w-0 p-4 sm:p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                    <span
                      className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: s.color }}
                    />
                    <div className="min-w-0">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <h3
                          className={`text-sm font-semibold text-white sm:text-base ${
                            h.name === LOCKED_PLACEHOLDER ? "whitespace-normal" : "truncate"
                          }`}
                        >
                          <ProtectedText text={h.name} />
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

                <ConveyorStrip done={doneDays.has(todayStr)} className="mf-habit-conveyor-wrap" />

                {/* Quick 7-day toggle strip */}
                <div className="mt-4">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-[10px] font-medium uppercase tracking-wider text-mute">
                      Last 7 days
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setExpanded((prev) => ({ ...prev, [h.id]: !prev[h.id] }))
                      }
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium text-mute transition hover:bg-white/5 hover:text-white"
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

                  <div className="grid grid-cols-7 gap-1 sm:gap-2">
                    {stripDays.map((d) => {
                      const done = doneDays.has(d.dateStr);
                      return (
                        <button
                          key={d.dateStr}
                          type="button"
                          onClick={() => toggleHabitDay(h.id, d.dateStr)}
                          aria-pressed={done}
                          data-mf-burst={done ? undefined : "check"}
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
                            {done ? <CheckIcon className="mf-check-mark h-4 w-4" /> : d.dayNum}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Mini 30-day heatmap */}
                <div className="mt-4 border-t border-white/5 pt-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-[10px] font-medium uppercase tracking-wider text-mute">
                      Last 30 days
                    </span>
                    <span className="text-[10px] text-mute">
                      {recent30Done} check-in{recent30Done === 1 ? "" : "s"}
                    </span>
                  </div>
                  <div className="grid grid-flow-col auto-cols-fr grid-rows-2 gap-1 sm:grid-rows-1">
                    {last30Days.map((d) => {
                      const done = doneDays.has(d.dateStr);
                      return (
                        <div
                          key={d.dateStr}
                          title={`${d.monthShort} ${d.dayNum} — ${
                            done ? "Completed" : "Missed"
                          }`}
                          className={`aspect-square w-full rounded-[3px] transition-colors ${
                            done ? "" : "bg-white/[0.06]"
                          } ${d.isToday && !done ? "ring-1 ring-accent/40" : ""}`}
                          style={
                            done
                              ? {
                                  backgroundColor: s.color,
                                  boxShadow: `0 0 8px ${s.color}59`,
                                }
                              : undefined
                          }
                        />
                      );
                    })}
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[9px] text-mute/70">
                    <span>30d ago</span>
                    <span>Today</span>
                  </div>
                </div>

                {/* Optional collapsed full-month grid */}
                {isExpanded && (
                  <div className="mt-4 border-t border-white/5 pt-3">
                    <div className="mb-2 text-[10px] font-medium uppercase tracking-wider text-mute">
                      Full month · {MONTH_NAMES[month - 1]} {year}
                    </div>
                    <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
                      {days.map((d) => {
                        const done = doneDays.has(d.dateStr);
                        return (
                          <button
                            key={d.dateStr}
                            type="button"
                            onClick={() => toggleHabitDay(h.id, d.dateStr)}
                            aria-pressed={done}
                            data-mf-burst={done ? undefined : "check"}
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

      {/* ── Add / Edit Habit Modal ── */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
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
                {formSaving ? (
                  <>
                    <GearLoader size={16} className="mf-gear-loader-sm" />
                    <span>Saving...</span>
                  </>
                ) : modalMode === "add" ? (
                  "Save Habit"
                ) : (
                  "Save Changes"
                )}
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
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
