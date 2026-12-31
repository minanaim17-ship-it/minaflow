"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { STUDY_SESSION_LOGGED_EVENT } from "@/lib/studyEvents";
import { jsPDF } from "jspdf";
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  DownloadIcon,
  FlameIcon,
  SparklesIcon,
  TrendingUpIcon,
  XIcon,
} from "@/components/Icons";
import { GearLoader } from "@/components/MechSuite";

// ─── Types ───────────────────────────────────────────────────────────────────

type TaskRow = {
  id: string;
  title: string;
  status: string;
  priority: string;
  due_date: string | null;
  completed_at: string | null;
  category: string | null;
};

type HabitRow = { id: string; name: string; frequency: "daily" | "weekly" };
type LogRow = { habit_id: string; day: string };
type SessionRow = { kind: string; seconds: number; started_at: string };
type ReviewRow = { day: string };

type DayStat = {
  date: string;          // YYYY-MM-DD
  label: string;         // "Dec 3"
  due: number;
  done: number;
  habitsDone: number;
  habitsExpected: number;
  focusMin: number;
  hasReview: boolean;
};

type Report = {
  days: DayStat[];
  tasksDone: number;
  tasksDue: number;
  taskRate: number;          // 0..1
  habitAdherence: number;    // 0..1
  reviewRate: number;        // 0..1
  focusMin: number;
  focusHours: number;
  commitment: number;        // 0..100
  bestStreak: number;
  currentStreak: number;
  categories: { name: string; done: number }[];
  weeklyFocus: { label: string; min: number }[];
  topDays: { date: string; score: number; done: number; focusMin: number; habitsDone: number }[];
  activeHabits: number;
  daysElapsed: number;
};

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const dayLabel = (iso: string) => {
  const d = new Date(iso + "T12:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

// ─── Data loading ────────────────────────────────────────────────────────────

async function loadReport(sb: ReturnType<typeof supabaseBrowser>, year: number, month: number): Promise<Report> {
  const startD = new Date(year, month, 1);
  const endD = new Date(year, month + 1, 1);
  const today = new Date();
  const isCurrentMonth = today.getFullYear() === year && today.getMonth() === month;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const daysElapsed = isCurrentMonth ? today.getDate() : daysInMonth;
  const startStr = isoDay(startD);
  const endStr = isoDay(new Date(endD.getTime() - 86400000));
  const startISO = startD.toISOString();
  const endISO = endD.toISOString();

  const [dueRes, doneRes, habitsRes, logsRes, studyRes, focusRes, reviewsRes] = await Promise.all([
    sb.from("tasks").select("id,title,status,priority,due_date,completed_at,category")
      .gte("due_date", startStr).lte("due_date", endStr),
    sb.from("tasks").select("id,title,status,priority,due_date,completed_at,category")
      .eq("status", "completed")
      .gte("completed_at", startISO).lt("completed_at", endISO),
    sb.from("habits").select("id,name,frequency").eq("archived", false),
    sb.from("habit_logs").select("habit_id,day").gte("day", startStr).lte("day", endStr),
    sb.from("study_sessions").select("kind,seconds,started_at")
      .gte("started_at", startISO).lt("started_at", endISO),
    sb.from("focus_sessions").select("kind,seconds,started_at")
      .gte("started_at", startISO).lt("started_at", endISO),
    sb.from("daily_reviews").select("day").gte("day", startStr).lte("day", endStr),
  ]);

  // Merge due + completed-in-month tasks, dedupe by id
  const taskMap = new Map<string, TaskRow>();
  for (const t of [...(dueRes.data ?? []), ...(doneRes.data ?? [])] as TaskRow[]) {
    if (t?.id) taskMap.set(t.id, t);
  }
  const tasks = [...taskMap.values()];

  const habits = (habitsRes.data ?? []) as HabitRow[];
  const logs = (logsRes.data ?? []) as LogRow[];
  const sessions = ([...(studyRes.data ?? []), ...(focusRes.data ?? [])] as SessionRow[])
    .filter((s) => s?.kind === "focus" && Number(s.seconds) > 0);
  const reviewDays = new Set(((reviewsRes.data ?? []) as ReviewRow[]).map((r) => r.day));

  const dailyHabitCount = habits.filter((h) => h.frequency === "daily").length;
  const habitsExpectedPerDay = Math.max(1, dailyHabitCount);

  // Per-day buckets
  const days: DayStat[] = Array.from({ length: daysInMonth }, (_, i) => {
    const d = new Date(year, month, i + 1);
    const date = isoDay(d);
    return {
      date,
      label: dayLabel(date),
      due: 0,
      done: 0,
      habitsDone: 0,
      habitsExpected: habitsExpectedPerDay,
      focusMin: 0,
      hasReview: reviewDays.has(date),
    };
  });
  const idx = new Map(days.map((d, i) => [d.date, i]));

  let tasksDue = 0, tasksDone = 0;
  const catMap = new Map<string, number>();
  for (const t of tasks) {
    if (t.due_date && idx.has(t.due_date)) {
      tasksDue++;
      days[idx.get(t.due_date)!].due++;
    }
    const completed = t.status === "completed" && t.completed_at;
    if (completed) {
      const cDay = new Date(t.completed_at!).toLocaleDateString("en-CA");
      tasksDone++;
      const di = idx.get(cDay);
      if (di !== undefined) days[di].done++;
      const cat = t.category?.trim() || "General";
      catMap.set(cat, (catMap.get(cat) ?? 0) + 1);
    }
  }

  for (const l of logs) {
    const di = idx.get(l.day);
    if (di !== undefined && habits.some((h) => h.id === l.habit_id)) {
      days[di].habitsDone++;
    }
  }

  let focusMin = 0;
  const weekMap = new Map<string, number>();
  for (const s of sessions) {
    const mins = Math.round((Number(s.seconds) || 0) / 60);
    if (mins <= 0) continue;
    focusMin += mins;
    const d = new Date(s.started_at);
    if (isNaN(d.getTime())) continue;
    const dateStr = isoDay(d);
    const di = idx.get(dateStr);
    if (di !== undefined) days[di].focusMin += mins;
    // Monday of that week as bucket key
    const dow = (d.getDay() + 6) % 7; // Mon=0
    const monday = new Date(d); monday.setDate(d.getDate() - dow);
    const wk = isoDay(monday);
    weekMap.set(wk, (weekMap.get(wk) ?? 0) + mins);
  }

  const weeklyFocus = [...weekMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, min]) => ({ label: dayLabel(k), min }));

  // Rates over elapsed days only (fair for current month)
  const elapsed = days.slice(0, daysElapsed);
  const habitLogsTotal = elapsed.reduce((a, d) => a + Math.min(d.habitsDone, habitsExpectedPerDay), 0);
  const habitAdherence = habits.length === 0
    ? 0
    : Math.min(1, habitLogsTotal / (daysElapsed * habitsExpectedPerDay));
  const reviewRate = daysElapsed > 0
    ? elapsed.filter((d) => d.hasReview).length / daysElapsed
    : 0;
  const taskRate = tasksDue > 0 ? Math.min(1, tasksDone / tasksDue) : 0;
  const commitment = Math.round(
    Math.min(100, taskRate * 100 * 0.45 + habitAdherence * 100 * 0.3 + reviewRate * 100 * 0.25)
  );

  // Best streak: consecutive days (within elapsed) with 100% habit adherence
  // (or a completed task / review when no habits exist).
  const dayPerfect = (d: DayStat) => {
    if (habits.length > 0) return d.habitsDone >= habitsExpectedPerDay;
    return d.done > 0 || d.hasReview;
  };
  let bestStreak = 0, cur = 0, currentStreak = 0;
  for (const d of elapsed) {
    if (dayPerfect(d)) { cur++; bestStreak = Math.max(bestStreak, cur); }
    else cur = 0;
  }
  for (let i = elapsed.length - 1; i >= 0; i--) {
    if (dayPerfect(elapsed[i])) currentStreak++;
    else break;
  }

  const scoreOf = (d: DayStat) =>
    d.done * 15 + d.focusMin + d.habitsDone * 10 + (d.hasReview ? 20 : 0);
  const topDays = [...days]
    .map((d) => ({ date: d.date, score: scoreOf(d), done: d.done, focusMin: d.focusMin, habitsDone: d.habitsDone }))
    .filter((d) => d.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  return {
    days, tasksDone, tasksDue, taskRate, habitAdherence, reviewRate,
    focusMin, focusHours: Math.round((focusMin / 60) * 10) / 10,
    commitment, bestStreak, currentStreak,
    categories: [...catMap.entries()].map(([name, done]) => ({ name, done }))
      .sort((a, b) => b.done - a.done),
    weeklyFocus,
    topDays,
    activeHabits: habits.length,
    daysElapsed,
  };
}

// ─── Chart primitives (pure SVG, dark theme) ────────────────────────────────

function DailyBars({ days, metric }: { days: DayStat[]; metric: "done" | "rate" | "adherence" | "focus" }) {
  const W = 720, H = 160, PAD = 4;
  const values = days.map((d) => {
    if (metric === "done") return d.done;
    if (metric === "focus") return d.focusMin;
    if (metric === "adherence") return d.habitsExpected > 0 ? Math.min(100, (d.habitsDone / d.habitsExpected) * 100) : 0;
    return d.due > 0 ? Math.min(100, (d.done / d.due) * 100) : 0;
  });
  const max = Math.max(1, ...values);
  const bw = (W - PAD * 2) / days.length;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="daily chart">
      {days.map((d, i) => {
        const v = values[i];
        const h = Math.max(v > 0 ? 3 : 1, (v / max) * (H - 24));
        const x = PAD + i * bw + bw * 0.15;
        const y = H - 20 - h;
        const isToday = d.date === new Date().toLocaleDateString("en-CA");
        const fill = metric === "done" ? "#8B5CF6" : metric === "focus" ? "#06B6D4" : "#10B981";
        return (
          <g key={d.date}>
            <rect x={x} y={y} width={bw * 0.7} height={h} rx={2}
              fill={fill} opacity={isToday ? 1 : 0.55}
            >
              <title>{`${d.label}: ${metric === "done" ? d.done + " done" : metric === "focus" ? d.focusMin + " min" : Math.round(v) + "%"}`}</title>
            </rect>
            {i % 5 === 0 && (
              <text x={x} y={H - 6} fontSize="9" fill="#64748B" textAnchor="middle">{d.label}</text>
            )}
          </g>
        );
      })}
      <line x1={PAD} y1={H - 20} x2={W - PAD} y2={H - 20} stroke="#334155" strokeWidth="1" />
    </svg>
  );
}

function WeekBars({ data }: { data: { label: string; min: number }[] }) {
  const W = 720, H = 140;
  const max = Math.max(30, ...data.map((d) => d.min));
  const bw = (W - 40) / Math.max(1, data.length);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="weekly focus">
      {data.map((d, i) => {
        const h = (d.min / max) * (H - 46);
        const x = 20 + i * bw + bw * 0.2;
        return (
          <g key={d.label}>
            <rect x={x} y={H - 30 - h} width={bw * 0.6} height={Math.max(2, h)} rx={4} fill="#8B5CF6" opacity="0.85">
              <title>{`${d.label}: ${d.min} min`}</title>
            </rect>
            <text x={x + bw * 0.3} y={H - 16} fontSize="10" fill="#94A3B8" textAnchor="middle">{d.label}</text>
            <text x={x + bw * 0.3} y={H - 34 - h} fontSize="10" fill="#A78BFA" textAnchor="middle" fontWeight="600">
              {d.min >= 60 ? `${(d.min / 60).toFixed(1)}h` : `${d.min}m`}
            </text>
          </g>
        );
      })}
      <line x1={20} y1={H - 30} x2={W - 20} y2={H - 30} stroke="#334155" strokeWidth="1" />
    </svg>
  );
}

// ─── PDF export ──────────────────────────────────────────────────────────────

function exportPdf(r: Report, year: number, month: number) {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  const margin = 48;
  let y = margin;

  const PURPLE: [number, number, number] = [139, 92, 246];
  const DARK: [number, number, number] = [30, 41, 59];
  const MUTE: [number, number, number] = [100, 116, 139];

  doc.setFillColor(11, 15, 25);
  doc.rect(0, 0, W, 96, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.text("MinaFlow — Monthly Report", margin, 40);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.setTextColor(167, 139, 250);
  doc.text(`${MONTHS[month]} ${year}`, margin, 62);
  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.text(`Generated ${new Date().toLocaleDateString()} · MinaFlow`, margin, 80);
  y = 128;

  // Metrics grid
  const metrics: [string, string][] = [
    ["Commitment Score", `${r.commitment}%`],
    ["Tasks Completed", `${r.tasksDone} / ${r.tasksDue} due`],
    ["Task Completion", `${Math.round(r.taskRate * 100)}%`],
    ["Habit Adherence", `${Math.round(r.habitAdherence * 100)}%`],
    ["Focus Time", `${r.focusHours} h (${Math.round(r.focusMin)} min)`],
    ["Best Streak", `${r.bestStreak} day${r.bestStreak === 1 ? "" : "s"}`],
    ["Daily Reviews", `${Math.round(r.reviewRate * 100)}% of days`],
    ["Active Habits", `${r.activeHabits}`],
  ];
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...DARK);
  doc.text("Summary Metrics", margin, y);
  y += 8;
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.5);
  const colW = (W - margin * 2) / 2;
  metrics.forEach(([k, v], i) => {
    const cx = margin + (i % 2) * colW;
    const cy = y + Math.floor(i / 2) * 34;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(...MUTE);
    doc.text(k, cx, cy);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(...PURPLE);
    doc.text(v, cx + colW - 90, cy);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...MUTE);
  });
  y += Math.ceil(metrics.length / 2) * 34 + 12;

  // Insights
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...DARK);
  doc.text("Insights", margin, y);
  y += 16;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(...DARK);
  const insights: string[] = [];
  insights.push(
    r.taskRate >= 0.8 ? "Excellent task completion — you finished most of what you planned."
    : r.taskRate >= 0.5 ? "Solid task completion with room to plan more realistically."
    : "Consider planning fewer tasks per day to raise completion rates."
  );
  insights.push(
    r.habitAdherence >= 0.8 ? "Habit consistency is strong this month."
    : r.habitAdherence >= 0.4 ? "Habits are forming — try anchoring them to an existing routine."
    : "Low habit adherence — start with just one daily habit to rebuild momentum."
  );
  insights.push(
    r.focusHours >= 20 ? `Impressive focus time: ${r.focusHours} hours of deep work.`
    : r.focusHours >= 8 ? `Good focus time: ${r.focusHours} hours logged.`
    : `Only ${r.focusHours} focus hours — try one 25-min Pomodoro daily.`
  );
  if (r.topDays.length > 0) {
    insights.push(`Most productive day: ${dayLabel(r.topDays[0].date)} (${r.topDays[0].done} tasks, ${r.topDays[0].focusMin} min focus).`);
  }
  insights.forEach((line) => {
    doc.setFontSize(10);
    const lines = doc.splitTextToSize(`•  ${line}`, W - margin * 2 - 10);
    doc.text(lines, margin + 6, y);
    y += lines.length * 14 + 4;
  });
  y += 10;

  // Weekly focus chart
  if (r.weeklyFocus.length > 0) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(...DARK);
    doc.text("Weekly Focus Distribution", margin, y);
    y += 10;
    const maxMin = Math.max(...r.weeklyFocus.map((w) => w.min), 30);
    const chartW = W - margin * 2;
    const barW = Math.min(46, chartW / r.weeklyFocus.length - 14);
    const chartH = 110;
    r.weeklyFocus.forEach((w, i) => {
      const h = (w.min / maxMin) * chartH;
      const x = margin + i * (chartW / r.weeklyFocus.length) + 8;
      doc.setFillColor(...PURPLE);
      doc.roundedRect(x, y + chartH - h, barW, h, 3, 3, "F");
      doc.setFontSize(8);
      doc.setTextColor(...MUTE);
      doc.text(w.label, x + barW / 2, y + chartH + 12, { align: "center" });
      doc.setFontSize(9);
      doc.setTextColor(...DARK);
      doc.text(w.min >= 60 ? `${(w.min / 60).toFixed(1)}h` : `${w.min}m`, x + barW / 2, y + chartH - h - 5, { align: "center" });
    });
    y += chartH + 34;
  }

  // Category breakdown + top days
  if (y > doc.internal.pageSize.getHeight() - 160) {
    doc.addPage();
    y = margin;
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...DARK);
  doc.text("Category Breakdown (completed tasks)", margin, y);
  y += 16;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  if (r.categories.length === 0) {
    doc.setTextColor(...MUTE);
    doc.text("No categorized tasks completed this month.", margin, y);
    y += 14;
  } else {
    r.categories.slice(0, 8).forEach((c) => {
      doc.setTextColor(...DARK);
      doc.text(`${c.name}`, margin, y);
      doc.setTextColor(...PURPLE);
      doc.text(`${c.done} task${c.done === 1 ? "" : "s"}`, W - margin - 40, y, { align: "right" });
      y += 15;
    });
  }
  y += 12;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...DARK);
  doc.text("Most Productive Days", margin, y);
  y += 16;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  if (r.topDays.length === 0) {
    doc.setTextColor(...MUTE);
    doc.text("No activity recorded this month.", margin, y);
  } else {
    r.topDays.forEach((d, i) => {
      doc.setTextColor(...DARK);
      doc.text(`${i + 1}. ${dayLabel(d.date)}`, margin, y);
      doc.setTextColor(...MUTE);
      doc.setFontSize(9);
      doc.text(`${d.done} tasks · ${d.focusMin} min focus · ${d.habitsDone} habits`, margin + 90, y);
      doc.setFontSize(10);
      y += 15;
    });
  }

  // Footer
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFontSize(8);
    doc.setTextColor(...MUTE);
    doc.text(`MinaFlow Monthly Report · ${MONTHS[month]} ${year} · Page ${p}/${pages}`, margin, doc.internal.pageSize.getHeight() - 24);
  }

  doc.save(`minaflow-report-${year}-${String(month + 1).padStart(2, "0")}.pdf`);
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function ReportPage() {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);

  const sb = useMemo(() => supabaseBrowser(), []);

  useEffect(() => {
    const onSessionLogged = () => setRefreshTick((value) => value + 1);
    window.addEventListener(STUDY_SESSION_LOGGED_EVENT, onSessionLogged);
    return () => window.removeEventListener(STUDY_SESSION_LOGGED_EVENT, onSessionLogged);
  }, []);

  const shift = useCallback((delta: number) => {
    const d = new Date(year, month + delta, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth());
  }, [year, month]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErr("");
    loadReport(sb, year, month)
      .then((r) => { if (!cancelled) { setReport(r); setLoading(false); } })
      .catch((e) => { if (!cancelled) { setErr(String(e?.message ?? e)); setLoading(false); } });
    return () => { cancelled = true; };
  }, [sb, year, month, refreshTick]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-3">
            Monthly Report
            <span className="text-sm font-normal text-mute">{MONTHS[month]} {year}</span>
          </h1>
          <p className="mt-0.5 text-xs text-mute">
            Tasks, habits, focus sessions and daily reviews — all in one place.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => shift(-1)} className="btn-secondary px-3 py-2" aria-label="Previous month">
            <ChevronLeftIcon className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => { const d = new Date(); setYear(d.getFullYear()); setMonth(d.getMonth()); }}
            className="btn-secondary px-3 py-2 text-xs"
          >
            Today
          </button>
          <button type="button" onClick={() => shift(1)} className="btn-secondary px-3 py-2" aria-label="Next month"
            disabled={year === now.getFullYear() && month >= now.getMonth()}>
            <ChevronRightIcon className="h-4 w-4" />
          </button>
          {report && (
            <button
              type="button"
              onClick={() => exportPdf(report, year, month)}
              className="btn px-3 py-2 text-xs shadow-glow"
            >
              <DownloadIcon className="h-4 w-4" />
              Download PDF
            </button>
          )}
        </div>
      </div>

      {err && (
        <div className="rounded-xl border border-bad/30 bg-bad/10 p-3 text-sm text-bad flex items-center gap-2">
          <AlertTriangleIcon className="h-4 w-4 shrink-0" />
          <span>{err}</span>
          <button onClick={() => setErr("")} className="ml-auto"><XIcon className="h-4 w-4" /></button>
        </div>
      )}

      {loading && (
        <div className="card flex flex-col items-center justify-center py-20 gap-3">
          <GearLoader size={48} label="Building monthly report" />
          <p className="text-sm text-mute">Building your monthly report…</p>
        </div>
      )}

      {!loading && report && (
        <>
          {/* Commitment hero */}
          <section className="card relative overflow-hidden">
            <div className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-accent/15 blur-3xl" />
            <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="text-xs font-medium uppercase tracking-wider text-mute">Commitment Score</div>
                <div className="mt-1 text-5xl font-bold text-white">
                  {report.commitment}
                  <span className="text-xl text-mute">%</span>
                </div>
                <p className="mt-1 text-xs text-mute">
                  Weighted from task completion, habit adherence and daily reviews.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-1 sm:gap-2 sm:text-right">
                <div className="rounded-xl border border-white/5 bg-surface/60 px-4 py-2">
                  <div className="text-[11px] text-mute">Current streak</div>
                  <div className="text-lg font-bold text-accentLight flex items-center gap-1.5">
                    <FlameIcon className="h-4 w-4" /> {report.currentStreak}d
                  </div>
                </div>
                <div className="rounded-xl border border-white/5 bg-surface/60 px-4 py-2">
                  <div className="text-[11px] text-mute">Best streak</div>
                  <div className="text-lg font-bold text-white">{report.bestStreak}d</div>
                </div>
              </div>
            </div>
          </section>

          {/* Metric cards */}
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { icon: CheckCircleIcon, label: "Tasks done", value: `${report.tasksDone}`, sub: `of ${report.tasksDue} due`, color: "text-ok" },
              { icon: TrendingUpIcon, label: "Completion", value: `${Math.round(report.taskRate * 100)}%`, sub: "planned tasks", color: "text-accentLight" },
              { icon: ClockIcon, label: "Focus time", value: `${report.focusHours}h`, sub: `${Math.round(report.focusMin)} min`, color: "text-[#06B6D4]" },
              { icon: SparklesIcon, label: "Habit adherence", value: `${Math.round(report.habitAdherence * 100)}%`, sub: `${report.activeHabits} active`, color: "text-warn" },
            ].map((m) => (
              <div key={m.label} className="card">
                <div className="flex items-center gap-2 text-mute">
                  <m.icon className={`h-4 w-4 ${m.color}`} />
                  <span className="text-[11px] font-medium uppercase tracking-wider">{m.label}</span>
                </div>
                <div className="mt-2 text-2xl font-bold text-white">{m.value}</div>
                <div className="text-[11px] text-mute">{m.sub}</div>
              </div>
            ))}
          </section>

          {/* Daily completion chart */}
          <section className="card space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-white">Daily Task Completion</h2>
                <p className="text-[11px] text-mute">Tasks finished each day this month</p>
              </div>
            </div>
            <DailyBars days={report.days} metric="done" />
          </section>

          {/* Habit adherence + focus charts */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="card space-y-3">
              <h2 className="text-sm font-semibold text-white">Habit Adherence</h2>
              <p className="text-[11px] text-mute">Daily habits completed per day (%)</p>
              <DailyBars days={report.days} metric="adherence" />
            </div>
            <div className="card space-y-3">
              <h2 className="text-sm font-semibold text-white">Daily Focus Minutes</h2>
              <p className="text-[11px] text-mute">Pomodoro focus time per day</p>
              <DailyBars days={report.days} metric="focus" />
            </div>
          </section>

          {/* Weekly focus distribution */}
          {report.weeklyFocus.length > 0 && (
            <section className="card space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-white">Weekly Focus Distribution</h2>
                <p className="text-[11px] text-mute">Total focus minutes grouped by week</p>
              </div>
              <WeekBars data={report.weeklyFocus} />
            </section>
          )}

          {/* Top days + categories */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="card space-y-3">
              <h2 className="text-sm font-semibold text-white">Most Productive Days</h2>
              {report.topDays.length === 0 ? (
                <p className="text-xs text-mute py-4 text-center">No activity recorded this month yet.</p>
              ) : (
                <div className="space-y-2">
                  {report.topDays.map((d, i) => (
                    <div key={d.date} className="flex items-center justify-between rounded-xl border border-white/5 bg-surface/60 px-3 py-2.5">
                      <div className="flex items-center gap-3">
                        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accent/15 text-xs font-bold text-accentLight">
                          {i + 1}
                        </span>
                        <div>
                          <p className="text-sm font-medium text-slate-100">{dayLabel(d.date)}</p>
                          <p className="text-[11px] text-mute">
                            {d.done} tasks · {d.focusMin}m focus · {d.habitsDone} habits
                          </p>
                        </div>
                      </div>
                      <span className="font-mono text-xs font-semibold text-accentLight">{d.score} pts</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card space-y-3">
              <h2 className="text-sm font-semibold text-white">Category Breakdown</h2>
              <p className="text-[11px] text-mute">Completed tasks by category</p>
              {report.categories.length === 0 ? (
                <p className="text-xs text-mute py-4 text-center">No completed tasks this month.</p>
              ) : (
                <div className="space-y-2.5">
                  {report.categories.map((c) => {
                    const max = report.categories[0]?.done ?? 1;
                    return (
                      <div key={c.name} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-200">{c.name}</span>
                          <span className="font-mono text-mute">{c.done}</span>
                        </div>
                        <div className="h-2 rounded-full bg-surface overflow-hidden">
                          <div
                            className="h-full rounded-full bg-accent transition-all duration-500"
                            style={{ width: `${(c.done / max) * 100}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
