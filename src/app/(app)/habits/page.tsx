"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { readCache, writeCache } from "@/lib/cache";
import {
  FlameIcon,
  PlusIcon,
  CheckIcon,
  TrashIcon,
  TrendingUpIcon,
  CalendarIcon,
  BarChartIcon,
  ActivityIcon,
  XIcon,
  AlertTriangleIcon,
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

const HABIT_COLORS = [
  "#8B5CF6", // Violet
  "#10B981", // Emerald Green
  "#06B6D4", // Cyan
  "#F59E0B", // Amber
  "#EC4899", // Pink
  "#3B82F6", // Blue
  "#14B8A6", // Teal
  "#A855F7", // Purple
  "#F43F5E", // Rose
  "#6366F1", // Indigo
];

const iso = (d: Date) => d.toLocaleDateString("en-CA");

export default function HabitsPage() {
  const sb = useMemo(() => supabaseBrowser(), []);
  const [habits, setHabits] = useState<Habit[] | null>(null);
  const [logs, setLogs] = useState<HabitLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  // Add Habit Form Modal
  const [newTitle, setNewTitle] = useState("");
  const [newFreq, setNewFreq] = useState<"daily" | "weekly">("daily");
  const [adding, setAdding] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);

  // Chart Controls
  const [chartDaysRange, setChartDaysRange] = useState<7 | 14 | 30>(14);
  const [chartMetric, setChartMetric] = useState<"cumulative" | "rate">("cumulative");
  const [focusedHabitId, setFocusedHabitId] = useState<string | null>(null);
  const [hiddenHabitIds, setHiddenHabitIds] = useState<string[]>([]);
  const [hoveredPoint, setHoveredPoint] = useState<{
    habitId: string;
    habitName: string;
    color: string;
    dateStr: string;
    isDone: boolean;
    valText: string;
    x: number;
    y: number;
  } | null>(null);

  const todayStr = useMemo(() => iso(new Date()), []);

  // Compute date array for tracker table (last 7 days) and chart
  const trackerDays = useMemo(() => {
    const list: { dateStr: string; dayName: string; dayNum: number; isToday: boolean }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const str = iso(d);
      list.push({
        dateStr: str,
        dayName: d.toLocaleDateString("en-US", { weekday: "short" }),
        dayNum: d.getDate(),
        isToday: str === todayStr,
      });
    }
    return list;
  }, [todayStr]);

  const chartDays = useMemo(() => {
    const list: { dateStr: string; dayName: string; dayNum: number; isToday: boolean }[] = [];
    for (let i = chartDaysRange - 1; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const str = iso(d);
      list.push({
        dateStr: str,
        dayName: d.toLocaleDateString("en-US", { weekday: "short" }),
        dayNum: d.getDate(),
        isToday: str === todayStr,
      });
    }
    return list;
  }, [chartDaysRange, todayStr]);

  // Load Habits & Logs from Supabase
  const loadData = useCallback(async () => {
    setErr("");
    const earliestDate = new Date();
    earliestDate.setDate(earliestDate.getDate() - 35);
    const earliestStr = iso(earliestDate);

    const [hRes, lRes] = await Promise.all([
      sb.from("habits").select("*").order("created_at", { ascending: true }),
      sb.from("habit_logs").select("*").gte("day", earliestStr).order("day", { ascending: true }),
    ]);

    if (hRes.error) setErr(hRes.error.message);
    else setHabits(hRes.data as Habit[]);

    if (lRes.error) setErr(lRes.error.message);
    else setLogs(lRes.data as HabitLog[]);

    if (!hRes.error && !lRes.error) {
      writeCache("habits", { habits: hRes.data, logs: lRes.data });
    }

    setLoading(false);
  }, [sb]);

  useEffect(() => {
    const cached = readCache<{ habits: Habit[]; logs: HabitLog[] }>("habits");
    if (cached) {
      setHabits(cached.habits);
      setLogs(cached.logs);
      setLoading(false);
    }
    loadData();
  }, [loadData]);

  // Toggle log for a habit on a specific day (Optimistic update)
  async function toggleHabitDay(habitId: string, dayStr: string) {
    const existing = logs.find((l) => l.habit_id === habitId && l.day === dayStr);
    if (existing) {
      setLogs((prev) => prev.filter((l) => !(l.habit_id === habitId && l.day === dayStr)));
      const { error } = await sb.from("habit_logs").delete().match({ habit_id: habitId, day: dayStr });
      if (error) {
        setErr(error.message);
        loadData();
      }
    } else {
      const tempId = `temp-${Date.now()}`;
      setLogs((prev) => [...prev, { id: tempId, habit_id: habitId, day: dayStr }]);
      const { data, error } = await sb
        .from("habit_logs")
        .insert({ habit_id: habitId, day: dayStr })
        .select("id")
        .single();
      if (error) {
        setErr(error.message);
        loadData();
      } else if (data) {
        setLogs((prev) => prev.map((l) => (l.id === tempId ? { ...l, id: data.id } : l)));
      }
    }
  }

  // Create new habit — optimistic insert, swap temp id on confirmation
  async function handleAddHabit(e: React.FormEvent) {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setAdding(true);
    const tempId = `temp-habit-${Date.now()}`;
    const optimistic: Habit = {
      id: tempId,
      name: newTitle.trim(),
      frequency: newFreq,
      archived: false,
      created_at: new Date().toISOString(),
    };
    setHabits((prev) => [...(prev ?? []), optimistic]);
    setNewTitle("");
    setShowAddModal(false);
    setAdding(false);
    const { data, error } = await sb
      .from("habits")
      .insert({ name: optimistic.name, frequency: newFreq })
      .select("id,name,frequency,archived,created_at")
      .single();
    if (error) {
      setErr(error.message);
      setHabits((prev) => prev?.filter((h) => h.id !== tempId) ?? null);
      return;
    }
    if (data) {
      setHabits((prev) =>
        prev?.map((h) => (h.id === tempId ? (data as Habit) : h)) ?? null
      );
    }
  }

  // Delete habit
  async function handleDeleteHabit(h: Habit) {
    if (!confirm(`Delete habit "${h.name}" and all its logs?`)) return;
    const { error } = await sb.from("habits").delete().eq("id", h.id);
    if (error) setErr(error.message);
    else {
      setHabits((prev) => prev?.filter((x) => x.id !== h.id) ?? []);
      setLogs((prev) => prev.filter((l) => l.habit_id !== h.id));
    }
  }

  // Calculate current streak for a habit
  const calculateStreak = useCallback(
    (habitId: string) => {
      let streak = 0;
      const todayLogs = logs.some((l) => l.habit_id === habitId && l.day === todayStr);

      let checkDate = new Date();
      if (!todayLogs) {
        checkDate.setDate(checkDate.getDate() - 1);
      }

      while (true) {
        const dStr = iso(checkDate);
        const hasLog = logs.some((l) => l.habit_id === habitId && l.day === dStr);
        if (hasLog) {
          streak++;
          checkDate.setDate(checkDate.getDate() - 1);
        } else {
          break;
        }
      }
      return streak;
    },
    [logs, todayStr]
  );

  const activeHabits = useMemo(() => habits?.filter((h) => !h.archived) ?? [], [habits]);

  // Overall stats
  const bestStreak = useMemo(() => {
    if (activeHabits.length === 0) return 0;
    return Math.max(...activeHabits.map((h) => calculateStreak(h.id)));
  }, [activeHabits, calculateStreak]);

  const totalCompletions = useMemo(() => logs.length, [logs]);

  // Overall average rate across all habits in chart period
  const averageRate = useMemo(() => {
    if (activeHabits.length === 0 || chartDays.length === 0) return 0;
    const totalPossible = activeHabits.length * chartDays.length;
    const totalDone = logs.filter(
      (l) =>
        chartDays.some((d) => d.dateStr === l.day) &&
        activeHabits.some((h) => h.id === l.habit_id)
    ).length;
    return Math.round((totalDone / totalPossible) * 100);
  }, [activeHabits, chartDays, logs]);

  // SVG Chart Geometry & Multi-Series Data Generation
  const svgWidth = 840;
  const svgHeight = 280;
  const padLeft = 45;
  const padRight = 35;
  const padTop = 25;
  const padBottom = 40;
  const chartW = svgWidth - padLeft - padRight;
  const chartH = svgHeight - padTop - padBottom;
  const daysCount = chartDays.length;

  // Maximum value for Y axis
  const maxCumulative = daysCount; // up to daysCount (e.g. 14)
  const maxY = chartMetric === "cumulative" ? Math.max(1, maxCumulative) : 100;

  // Compute curves and points for EVERY habit
  const habitSeries = useMemo(() => {
    return activeHabits.map((habit, idx) => {
      const color = HABIT_COLORS[idx % HABIT_COLORS.length];
      let runningCumulative = 0;

      const points = chartDays.map((day, dIdx) => {
        const isDone = logs.some((l) => l.habit_id === habit.id && l.day === day.dateStr);
        if (isDone) runningCumulative++;

        // If rate mode: percentage of days done up to current date in window (or last 7 days)
        let metricVal = 0;
        if (chartMetric === "cumulative") {
          metricVal = runningCumulative;
        } else {
          // rolling 7-day rate
          let windowDone = 0;
          for (let w = 0; w < 7; w++) {
            const checkD = new Date(day.dateStr);
            checkD.setDate(checkD.getDate() - w);
            const checkStr = iso(checkD);
            if (logs.some((l) => l.habit_id === habit.id && l.day === checkStr)) {
              windowDone++;
            }
          }
          metricVal = Math.round((windowDone / 7) * 100);
        }

        const x = padLeft + (daysCount > 1 ? (dIdx / (daysCount - 1)) * chartW : chartW / 2);
        const y = padTop + chartH - (metricVal / maxY) * chartH;

        return {
          x,
          y,
          dateStr: day.dateStr,
          dayName: day.dayName,
          dayNum: day.dayNum,
          isDone,
          metricVal,
          valText:
            chartMetric === "cumulative"
              ? `${metricVal} / ${dIdx + 1} days`
              : `${metricVal}% consistency`,
        };
      });

      // SVG path definition
      const pathD = points
        .map((p, pIdx) => `${pIdx === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
        .join(" ");

      const totalDoneInChart = points.filter((p) => p.isDone).length;
      const completionRate = Math.round((totalDoneInChart / daysCount) * 100);

      return {
        habit,
        color,
        points,
        pathD,
        totalDoneInChart,
        completionRate,
      };
    });
  }, [activeHabits, chartDays, logs, chartMetric, maxY, padLeft, padTop, chartW, chartH, daysCount]);

  function toggleHabitVisibility(id: string) {
    setHiddenHabitIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-3">
            <span>Habit Tracker</span>
            <span className="rounded-full bg-accent/15 border border-accent/30 px-2.5 py-0.5 text-xs font-semibold text-accentLight flex items-center gap-1">
              <FlameIcon className="h-3.5 w-3.5" />
              <span>{bestStreak} Day Best Streak</span>
            </span>
          </h1>
          <p className="text-xs text-mute mt-0.5">
            Every habit is tracked on the chart with its own dedicated curve and points.
          </p>
        </div>

        <button onClick={() => setShowAddModal(true)} className="btn shadow-glow">
          <PlusIcon className="h-4 w-4" />
          <span>New Habit</span>
        </button>
      </div>

      {err && (
        <div className="rounded-xl border border-bad/30 bg-bad/10 p-3 text-sm text-bad flex items-center gap-2">
          <AlertTriangleIcon className="h-4 w-4 shrink-0" />
          <span>{err}</span>
        </div>
      )}

      {/* KPI Stats Cards */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="card border-l-4 border-l-accent flex flex-col justify-between">
          <div className="flex items-center justify-between text-mute text-xs">
            <span>Average Consistency</span>
            <TrendingUpIcon className="h-4 w-4 text-accentLight" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">{averageRate}%</div>
          <div className="text-[11px] text-mute">Across all habits (last {chartDaysRange}d)</div>
        </div>

        <div className="card border-l-4 border-l-ok flex flex-col justify-between">
          <div className="flex items-center justify-between text-mute text-xs">
            <span>Active Habits</span>
            <ActivityIcon className="h-4 w-4 text-ok" />
          </div>
          <div className="mt-2 text-2xl font-bold text-ok">{activeHabits.length}</div>
          <div className="text-[11px] text-mute">Habits plotted on chart</div>
        </div>

        <div className="card border-l-4 border-l-warn flex flex-col justify-between">
          <div className="flex items-center justify-between text-mute text-xs">
            <span>Top Streak</span>
            <FlameIcon className="h-4 w-4 text-warn" />
          </div>
          <div className="mt-2 text-2xl font-bold text-warn">
            {bestStreak} <span className="text-sm font-normal text-mute">days</span>
          </div>
          <div className="text-[11px] text-mute">Longest consecutive run</div>
        </div>

        <div className="card border-l-4 border-l-purple-400 flex flex-col justify-between">
          <div className="flex items-center justify-between text-mute text-xs">
            <span>Total Check-ins</span>
            <CheckIcon className="h-4 w-4 text-purple-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-purple-300">{totalCompletions}</div>
          <div className="text-[11px] text-mute">Completed in past 35 days</div>
        </div>
      </section>

      {/* Multi-Habit Chart Section (رسم بياني يوضح كل عادة ونقاطها) */}
      <section className="card space-y-4">
        <div className="flex flex-col gap-3 border-b border-white/5 pb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <BarChartIcon className="h-5 w-5 text-accentLight" />
              <div>
                <h2 className="text-sm font-semibold text-white">Habit Progress & Points Chart</h2>
                <p className="text-[11px] text-mute">
                  Each habit appears with its individual colored line and data points.
                </p>
              </div>
            </div>

            {/* Controls */}
            <div className="flex flex-wrap items-center gap-2">
              {/* Metric Mode Toggle */}
              <div className="flex rounded-lg border border-white/10 bg-surface p-0.5 text-xs">
                <button
                  onClick={() => setChartMetric("cumulative")}
                  className={`rounded px-2.5 py-1 font-medium transition ${
                    chartMetric === "cumulative"
                      ? "bg-accent text-white shadow-sm"
                      : "text-mute hover:text-white"
                  }`}
                  title="Cumulative days completed over time"
                >
                  Cumulative Growth
                </button>
                <button
                  onClick={() => setChartMetric("rate")}
                  className={`rounded px-2.5 py-1 font-medium transition ${
                    chartMetric === "rate"
                      ? "bg-accent text-white shadow-sm"
                      : "text-mute hover:text-white"
                  }`}
                  title="Rolling consistency percentage"
                >
                  Consistency %
                </button>
              </div>

              {/* Days Range Toggle */}
              <div className="flex rounded-lg border border-white/10 bg-surface p-0.5 text-xs">
                {([7, 14, 30] as const).map((r) => (
                  <button
                    key={r}
                    onClick={() => setChartDaysRange(r)}
                    className={`rounded px-2 py-1 font-medium transition ${
                      chartDaysRange === r ? "bg-accent text-white" : "text-mute hover:text-white"
                    }`}
                  >
                    {r}D
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Interactive Legend: Every Habit with Color Dot */}
          {activeHabits.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <span className="text-[11px] font-medium text-mute mr-1">Habits:</span>
              {habitSeries.map((s) => {
                const isHidden = hiddenHabitIds.includes(s.habit.id);
                const isFocused = focusedHabitId === s.habit.id;
                return (
                  <button
                    key={s.habit.id}
                    onClick={() => {
                      if (focusedHabitId === s.habit.id) {
                        setFocusedHabitId(null);
                      } else {
                        setFocusedHabitId(s.habit.id);
                      }
                    }}
                    onDoubleClick={() => toggleHabitVisibility(s.habit.id)}
                    className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium transition-all ${
                      isHidden
                        ? "opacity-35 bg-surface border-white/5 line-through text-mute"
                        : isFocused
                        ? "bg-surface border-white/30 text-white shadow-md ring-1 ring-accent"
                        : "bg-surface/80 border-white/10 text-slate-200 hover:border-white/20"
                    }`}
                    title="Click to focus on this habit, double-click to toggle visibility"
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0 shadow-sm"
                      style={{ backgroundColor: s.color }}
                    />
                    <span>{s.habit.name}</span>
                    <span className="rounded bg-black/40 px-1.5 py-0.2 text-[10px] text-mute font-mono">
                      {s.completionRate}%
                    </span>
                  </button>
                );
              })}

              {focusedHabitId && (
                <button
                  onClick={() => setFocusedHabitId(null)}
                  className="text-[11px] text-accentLight hover:underline ml-2"
                >
                  Reset focus
                </button>
              )}
            </div>
          )}
        </div>

        {/* SVG Multi-Line Chart with Points */}
        <div className="relative pt-2">
          {activeHabits.length === 0 ? (
            <div className="py-16 text-center text-mute space-y-2">
              <p className="text-sm font-medium text-slate-300">No habits added yet</p>
              <p className="text-xs text-mute">
                Add your first habit using the "New Habit" button to see it plotted on the chart.
              </p>
              <button
                onClick={() => setShowAddModal(true)}
                className="btn mt-2 py-1.5 text-xs shadow-glow"
              >
                <PlusIcon className="h-3.5 w-3.5" />
                <span>Create Habit</span>
              </button>
            </div>
          ) : (
            <div className="w-full overflow-x-auto pb-2">
              <div className="min-w-[620px]">
                <div className="relative">
                  {(() => {
                    // Bar+Dot chart constants
                    const SVG_W = 840;
                    const SVG_H = 320;
                    const BAR_PAD_LEFT = 50;
                    const BAR_PAD_RIGHT = 20;
                    const BAR_PAD_TOP = 20;
                    const BAR_AREA_H = 160; // bar chart area height (top layer)
                    const GAP = 10;
                    const DOT_AREA_Y = BAR_PAD_TOP + BAR_AREA_H + GAP + 20; // start of dot rows (after x-axis labels)
                    const DOT_AREA_H = SVG_H - DOT_AREA_Y - 10;
                    const BAR_CHART_W = SVG_W - BAR_PAD_LEFT - BAR_PAD_RIGHT;

                    const visibleSeries = habitSeries.filter(
                      (s) => !hiddenHabitIds.includes(s.habit.id)
                    );
                    const numHabits = Math.max(visibleSeries.length, 1);
                    const rowH = Math.max(16, Math.floor(DOT_AREA_H / numHabits));
                    const colW = daysCount > 1 ? BAR_CHART_W / daysCount : BAR_CHART_W;
                    const barW = Math.max(2, colW / numHabits - 1);

                    return (
                      <svg
                        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
                        className="w-full h-auto overflow-visible select-none"
                      >
                        <defs>
                          {habitSeries.map((s) => (
                            <filter
                              key={`glow-${s.habit.id}`}
                              id={`glow-${s.habit.id}`}
                              x="-20%"
                              y="-20%"
                              width="140%"
                              height="140%"
                            >
                              <feDropShadow
                                dx="0"
                                dy="0"
                                stdDeviation="2.5"
                                floodColor={s.color}
                                floodOpacity="0.6"
                              />
                            </filter>
                          ))}
                        </defs>

                        {/* Y-axis gridlines for bar area */}
                        {[0, 0.25, 0.5, 0.75, 1].map((pct) => {
                          const yPos = BAR_PAD_TOP + BAR_AREA_H - pct * BAR_AREA_H;
                          const labelVal =
                            chartMetric === "cumulative"
                              ? Math.round(pct * maxY)
                              : `${Math.round(pct * 100)}%`;
                          return (
                            <g key={pct}>
                              <line
                                x1={BAR_PAD_LEFT}
                                y1={yPos}
                                x2={BAR_PAD_LEFT + BAR_CHART_W}
                                y2={yPos}
                                stroke="rgba(255,255,255,0.07)"
                                strokeDasharray={pct === 0 ? "none" : "3,3"}
                              />
                              <text
                                x={BAR_PAD_LEFT - 6}
                                y={yPos + 4}
                                textAnchor="end"
                                fontSize="10"
                                fill="#64748B"
                                fontFamily="monospace"
                              >
                                {labelVal}
                              </text>
                            </g>
                          );
                        })}

                        {/* Bar columns — grouped per day, one bar per visible habit */}
                        {chartDays.map((day, dIdx) => {
                          const colX = BAR_PAD_LEFT + dIdx * colW;
                          return (
                            <g key={`bars-${day.dateStr}`}>
                              {visibleSeries.map((s, sIdx) => {
                                const point = s.points.find((p) => p.dateStr === day.dateStr);
                                if (!point) return null;
                                const isFocused = focusedHabitId === s.habit.id;
                                const isDimmed = focusedHabitId !== null && !isFocused;
                                const barH = Math.max(1, (point.metricVal / Math.max(1, maxY)) * BAR_AREA_H);
                                const bx = colX + sIdx * (barW + 1) + (colW - numHabits * (barW + 1)) / 2;
                                const by = BAR_PAD_TOP + BAR_AREA_H - barH;
                                const isHovered =
                                  hoveredPoint?.habitId === s.habit.id &&
                                  hoveredPoint?.dateStr === day.dateStr;
                                return (
                                  <rect
                                    key={`bar-${s.habit.id}-${day.dateStr}`}
                                    x={bx}
                                    y={by}
                                    width={barW}
                                    height={barH}
                                    rx="2"
                                    fill={s.color}
                                    opacity={isDimmed ? 0.2 : isHovered ? 1 : 0.75}
                                    filter={isFocused ? `url(#glow-${s.habit.id})` : undefined}
                                    className="cursor-pointer transition-all duration-150"
                                    onMouseEnter={() =>
                                      setHoveredPoint({
                                        habitId: s.habit.id,
                                        habitName: s.habit.name,
                                        color: s.color,
                                        dateStr: day.dateStr,
                                        isDone: point.isDone,
                                        valText: point.valText,
                                        x: bx + barW / 2,
                                        y: by,
                                      })
                                    }
                                    onMouseLeave={() => setHoveredPoint(null)}
                                  />
                                );
                              })}
                            </g>
                          );
                        })}

                        {/* X-axis date labels (between bar area and dot area) */}
                        {chartDays.map((d, dIdx) => {
                          const xPos = BAR_PAD_LEFT + dIdx * colW + colW / 2;
                          return (
                            <g key={`xlabel-${d.dateStr}`}>
                              <text
                                x={xPos}
                                y={BAR_PAD_TOP + BAR_AREA_H + 12}
                                textAnchor="middle"
                                fontSize="10"
                                fill={d.isToday ? "#A78BFA" : "#64748B"}
                                fontWeight={d.isToday ? "bold" : "normal"}
                                fontFamily="sans-serif"
                              >
                                {d.dayName}
                              </text>
                              <text
                                x={xPos}
                                y={BAR_PAD_TOP + BAR_AREA_H + 23}
                                textAnchor="middle"
                                fontSize="9"
                                fill={d.isToday ? "#A78BFA" : "#475569"}
                                fontFamily="monospace"
                              >
                                {d.dayNum}
                              </text>
                            </g>
                          );
                        })}

                        {/* Dot matrix separator line */}
                        <line
                          x1={BAR_PAD_LEFT}
                          y1={DOT_AREA_Y - 4}
                          x2={BAR_PAD_LEFT + BAR_CHART_W}
                          y2={DOT_AREA_Y - 4}
                          stroke="rgba(255,255,255,0.06)"
                        />

                        {/* Dot matrix: habit rows × day columns */}
                        {visibleSeries.map((s, sIdx) => {
                          const isFocused = focusedHabitId === s.habit.id;
                          const isDimmed = focusedHabitId !== null && !isFocused;
                          const rowY = DOT_AREA_Y + sIdx * rowH + rowH / 2;
                          const truncName =
                            s.habit.name.length > 12
                              ? s.habit.name.slice(0, 12) + "…"
                              : s.habit.name;
                          return (
                            <g key={`dotrow-${s.habit.id}`} opacity={isDimmed ? 0.2 : 1}>
                              {/* Habit name label on the left */}
                              <text
                                x={BAR_PAD_LEFT - 6}
                                y={rowY + 4}
                                textAnchor="end"
                                fontSize="9"
                                fill={s.color}
                                fontFamily="sans-serif"
                              >
                                {truncName}
                              </text>

                              {/* Dots for each day */}
                              {chartDays.map((day, dIdx) => {
                                const point = s.points.find((p) => p.dateStr === day.dateStr);
                                const isDone = point?.isDone ?? false;
                                const cx = BAR_PAD_LEFT + dIdx * colW + colW / 2;
                                return (
                                  <circle
                                    key={`dot-${s.habit.id}-${day.dateStr}`}
                                    cx={cx}
                                    cy={rowY}
                                    r={isDone ? 5 : 4}
                                    fill={isDone ? s.color : "none"}
                                    stroke={s.color}
                                    strokeWidth={isDone ? 0 : 1.5}
                                    opacity={isDone ? 0.9 : 0.35}
                                    filter={isDone && isFocused ? `url(#glow-${s.habit.id})` : undefined}
                                    className="cursor-pointer transition-all duration-150 hover:opacity-100"
                                    onClick={() => toggleHabitDay(s.habit.id, day.dateStr)}
                                    onMouseEnter={() => {
                                      if (point)
                                        setHoveredPoint({
                                          habitId: s.habit.id,
                                          habitName: s.habit.name,
                                          color: s.color,
                                          dateStr: day.dateStr,
                                          isDone,
                                          valText: point.valText,
                                          x: cx,
                                          y: rowY,
                                        });
                                    }}
                                    onMouseLeave={() => setHoveredPoint(null)}
                                  />
                                );
                              })}
                            </g>
                          );
                        })}
                      </svg>
                    );
                  })()}

                  {/* Floating Interactive Tooltip */}
                  {hoveredPoint && (
                    <div
                      style={{
                        left: `${(hoveredPoint.x / 840) * 100}%`,
                        top: `${(hoveredPoint.y / 320) * 100}%`,
                        transform: "translate(-50%, -125%)",
                      }}
                      className="pointer-events-none absolute z-30 rounded-xl border border-white/10 bg-card/95 px-3 py-2 text-xs shadow-2xl backdrop-blur-md whitespace-nowrap animate-in fade-in zoom-in-95 duration-100"
                    >
                      <div className="flex items-center gap-2 font-semibold text-white">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: hoveredPoint.color }}
                        />
                        <span>{hoveredPoint.habitName}</span>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[11px] text-mute">
                        <span>{hoveredPoint.dateStr}</span>
                        <span>•</span>
                        <span
                          className={
                            hoveredPoint.isDone
                              ? "text-ok font-medium"
                              : "text-mute/80"
                          }
                        >
                          {hoveredPoint.isDone ? "Completed ✓" : "Missed ✕"}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[10px] font-mono text-accentLight">
                        {hoveredPoint.valText}
                      </div>
                      <div className="mt-1 text-[9px] text-mute/60 border-t border-white/5 pt-1">
                        Click dot to toggle status
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Breakdown by Habit (Visual Dots Sequence per Habit) */}
        {activeHabits.length > 0 && (
          <div className="border-t border-white/5 pt-3 space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-mute mb-2">
              Habits Timeline & Points Overview ({chartDaysRange} Days)
            </h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {habitSeries.map((s) => {
                const streak = calculateStreak(s.habit.id);
                return (
                  <div
                    key={s.habit.id}
                    className="flex flex-col justify-between rounded-xl border border-white/5 bg-surface/50 p-3 hover:border-white/15 transition"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: s.color }}
                        />
                        <span className="text-sm font-medium text-slate-100 truncate max-w-[140px]">
                          {s.habit.name}
                        </span>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          streak > 0
                            ? "bg-warn/15 text-warn border border-warn/25"
                            : "bg-surface text-mute border border-white/5"
                        }`}
                      >
                        <FlameIcon className="h-3 w-3" />
                        <span>{streak}d</span>
                      </span>
                    </div>

                    {/* Miniature dots track for this habit */}
                    <div className="mt-3 flex items-center justify-between gap-1 overflow-x-auto py-1">
                      {s.points.map((p) => (
                        <button
                          key={p.dateStr}
                          onClick={() => toggleHabitDay(s.habit.id, p.dateStr)}
                          className={`h-4 w-4 shrink-0 rounded-full transition-all ${
                            p.isDone
                              ? "shadow-sm scale-105"
                              : "border border-white/10 bg-card hover:border-white/30"
                          }`}
                          style={{
                            backgroundColor: p.isDone ? s.color : undefined,
                          }}
                          title={`${s.habit.name} on ${p.dateStr}: ${p.isDone ? "Done" : "Missed"}`}
                        />
                      ))}
                    </div>

                    <div className="mt-2 flex items-center justify-between text-[11px] text-mute pt-1 border-t border-white/5">
                      <span>{s.totalDoneInChart} of {daysCount} days</span>
                      <span className="font-semibold text-slate-200">{s.completionRate}% Rate</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Habit Tracker Matrix Section (هابيت تراكر الأسبوعي السريع) */}
      <section className="card space-y-4">
        <div className="flex items-center justify-between border-b border-white/5 pb-3">
          <div className="flex items-center gap-2">
            <CalendarIcon className="h-4 w-4 text-accentLight" />
            <h2 className="text-sm font-semibold text-white">Daily Habit Check-in (Last 7 Days)</h2>
          </div>
          <span className="text-xs text-mute">Click circle to mark completed</span>
        </div>

        {loading ? (
          <div className="py-8 text-center text-xs text-mute">Loading habits...</div>
        ) : activeHabits.length === 0 ? (
          <div className="py-8 text-center text-mute space-y-2">
            <p className="text-sm font-medium text-slate-200">No active habits yet</p>
            <p className="text-xs text-mute">Start by adding your first habit.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/5 text-[11px] text-mute uppercase tracking-wider">
                  <th className="py-2.5 px-3 font-semibold">Habit</th>
                  <th className="py-2.5 px-2 font-semibold text-center w-20">Streak</th>
                  {trackerDays.map((d) => (
                    <th
                      key={d.dateStr}
                      className={`py-2.5 px-2 text-center w-12 font-medium ${
                        d.isToday ? "text-accentLight font-bold" : ""
                      }`}
                    >
                      <div className="text-[10px]">{d.dayName}</div>
                      <div
                        className={`text-xs ${
                          d.isToday
                            ? "text-accentLight underline decoration-accent underline-offset-4"
                            : ""
                        }`}
                      >
                        {d.dayNum}
                      </div>
                    </th>
                  ))}
                  <th className="py-2.5 px-2 text-right w-12">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {habitSeries.map((s) => {
                  const h = s.habit;
                  const streak = calculateStreak(h.id);
                  return (
                    <tr key={h.id} className="group hover:bg-surface/40 transition">
                      {/* Name & Color Indicator */}
                      <td className="py-3 px-3">
                        <div className="font-medium text-sm text-slate-100 flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: s.color }}
                          />
                          <span>{h.name}</span>
                          <span className="rounded bg-surface border border-white/5 px-1.5 py-0.5 text-[10px] text-mute">
                            {h.frequency}
                          </span>
                        </div>
                      </td>

                      {/* Streak badge */}
                      <td className="py-3 px-2 text-center">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${
                            streak > 0
                              ? "bg-warn/15 text-warn border border-warn/25"
                              : "bg-surface text-mute border border-white/5"
                          }`}
                        >
                          <FlameIcon className="h-3 w-3" />
                          <span>{streak}d</span>
                        </span>
                      </td>

                      {/* 7 Days Checkboxes */}
                      {trackerDays.map((d) => {
                        const isDone = logs.some(
                          (l) => l.habit_id === h.id && l.day === d.dateStr
                        );
                        return (
                          <td key={d.dateStr} className="py-3 px-2 text-center">
                            <button
                              onClick={() => toggleHabitDay(h.id, d.dateStr)}
                              className={`mx-auto flex h-7 w-7 items-center justify-center rounded-full transition-all duration-150 ${
                                isDone
                                  ? "text-white shadow-glow scale-105"
                                  : "border border-white/10 bg-surface text-transparent hover:border-white/30 hover:scale-105"
                              }`}
                              style={{
                                backgroundColor: isDone ? s.color : undefined,
                              }}
                              title={`${h.name} - ${d.dateStr}: ${
                                isDone ? "Done" : "Not done"
                              }`}
                            >
                              <CheckIcon
                                className={`h-3.5 w-3.5 ${
                                  isDone ? "opacity-100" : "opacity-0"
                                }`}
                              />
                            </button>
                          </td>
                        );
                      })}

                      {/* Delete action */}
                      <td className="py-3 px-2 text-right">
                        <button
                          onClick={() => handleDeleteHabit(h)}
                          className="opacity-0 group-hover:opacity-100 text-mute hover:text-bad p-1 rounded transition"
                          title="Delete habit"
                        >
                          <TrashIcon className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Add Habit Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-in fade-in duration-150"
          onClick={() => setShowAddModal(false)}
        >
          <form
            onSubmit={handleAddHabit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-3xl border border-white/10 bg-card p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/5 pb-3">
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                <FlameIcon className="h-5 w-5 text-accentLight" />
                <span>Create New Habit</span>
              </h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="rounded-lg p-1 text-mute hover:bg-white/5 hover:text-white"
              >
                <XIcon className="h-5 w-5" />
              </button>
            </div>

            <div>
              <label className="text-xs font-medium text-mute block mb-1">Habit Name *</label>
              <input
                className="input"
                placeholder="e.g. Read 20 pages, Gym Workout, Meditate"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                autoFocus
              />
            </div>

            <div>
              <label className="text-xs font-medium text-mute block mb-1">Tracking Frequency</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setNewFreq("daily")}
                  className={`rounded-xl border py-2.5 text-xs font-semibold transition ${
                    newFreq === "daily"
                      ? "border-accent bg-accent/20 text-white"
                      : "border-white/10 bg-surface text-mute hover:text-white"
                  }`}
                >
                  Daily Habit
                </button>
                <button
                  type="button"
                  onClick={() => setNewFreq("weekly")}
                  className={`rounded-xl border py-2.5 text-xs font-semibold transition ${
                    newFreq === "weekly"
                      ? "border-accent bg-accent/20 text-white"
                      : "border-white/10 bg-surface text-mute hover:text-white"
                  }`}
                >
                  Weekly Habit
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2 border-t border-white/5">
              <button className="btn flex-1 shadow-glow" disabled={adding}>
                {adding ? "Creating..." : "Save Habit"}
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setShowAddModal(false)}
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
