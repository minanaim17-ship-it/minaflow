"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  formatClock,
  loadState,
  pauseTimer,
  resetTimer,
  startTimer,
  subscribe,
  type StudyState,
} from "@/lib/study";
import { unlockAlarmAudio } from "@/lib/alarm";
import {
  TASK_TIMING_CHANGE_EVENT,
  getActiveTaskTimings,
  persistTiming,
  type ActiveTaskTiming,
} from "@/lib/taskTiming";
import {
  getActiveSharedChallenge,
  subscribeActiveSharedChallenge,
  type ActiveSharedChallengeSnapshot,
} from "@/lib/activeSharedChallenge";
import { formatElapsedClock } from "@/lib/rewardsPolicy";
import { supabaseBrowser } from "@/lib/supabase/client";
import { LOCKED_PLACEHOLDER, decryptField, initE2EE } from "@/lib/e2ee";
import { showNoticeToast } from "@/lib/gamification";

type DocumentPictureInPictureApi = {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
};

type MiniTarget = { win: Window; kind: "pip" | "popup" };

type MiniTimerContextValue = {
  supported: boolean;
  open: boolean;
  openMiniTimer: () => void;
  closeMiniTimer: () => void;
};

const MiniTimerContext = createContext<MiniTimerContextValue>({
  supported: false,
  open: false,
  openMiniTimer: () => {},
  closeMiniTimer: () => {},
});

const MINI_WIDTH = 300;
const MINI_HEIGHT = 190;
const MINI_STYLE_ID = "mf-mini-timer-style";
const MINI_THEME_STYLE_ID = "mf-mini-timer-theme";

const MINI_CSS = `
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; }
body.mf-mini-body {
  height: 100vh;
  min-height: 0;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  overflow: auto;
  scrollbar-width: none;
  background-color: var(--mf-bg, #0B0F19);
  background-image: var(--mf-grid-image, radial-gradient(at 100% 0%, rgba(139, 92, 246, 0.08) 0px, transparent 50%), radial-gradient(at 0% 100%, rgba(59, 130, 246, 0.05) 0px, transparent 50%));
  background-size: var(--mf-grid-size, auto);
  background-attachment: fixed;
  color: var(--mf-text, #E2E8F0);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  -webkit-font-smoothing: antialiased;
  user-select: none;
}
body.mf-mini-body::-webkit-scrollbar { display: none; }
.mf-mini-shell {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 4px;
  flex: 1;
  min-height: 0;
  height: 100%;
}
.mf-mini-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-height: 18px;
}
.mf-mini-head-left {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.mf-mini-phase {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 7px;
  border-radius: 999px;
  border: 1px solid transparent;
  font-size: 9px;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  white-space: nowrap;
  flex: 0 0 auto;
}
.mf-mini-phase.is-focus {
  color: var(--mf-accent-light, #A78BFA);
  border-color: var(--mf-accent, #8B5CF6);
  background: rgba(139, 92, 246, 0.14);
  background: color-mix(in srgb, var(--mf-accent, #8B5CF6) 16%, transparent);
}
.mf-mini-phase.is-break {
  color: var(--mf-ok, #10B981);
  border-color: var(--mf-ok, #10B981);
  background: rgba(16, 185, 129, 0.14);
  background: color-mix(in srgb, var(--mf-ok, #10B981) 16%, transparent);
}
.mf-mini-subject {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10px;
  font-weight: 600;
  color: var(--mf-muted, #94A3B8);
}
.mf-mini-mode {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 7px;
  border-radius: 999px;
  border: 1px solid transparent;
  font-size: 9px;
  font-weight: 800;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  white-space: nowrap;
  flex: 0 0 auto;
}
.mf-mini-mode.is-friendly {
  color: var(--mf-accent-light, #A78BFA);
  border-color: var(--mf-accent, #8B5CF6);
  background: rgba(139, 92, 246, 0.14);
  background: color-mix(in srgb, var(--mf-accent, #8B5CF6) 16%, transparent);
}
.mf-mini-mode.is-wager {
  color: var(--mf-warn, #F59E0B);
  border-color: var(--mf-warn, #F59E0B);
  background: rgba(245, 158, 11, 0.14);
  background: color-mix(in srgb, var(--mf-warn, #F59E0B) 16%, transparent);
}
.mf-mini-clock-wrap {
  flex: 1;
  min-height: 44px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  padding: 1px 0;
}
.mf-mini-clock {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
  font-size: clamp(34px, 22vh, 46px);
  font-weight: 800;
  letter-spacing: -0.04em;
  line-height: 0.95;
  font-variant-numeric: tabular-nums;
  color: var(--mf-text-strong, #F1F5F9);
}
.mf-mini-substatus {
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--mf-muted, #94A3B8);
}
.mf-mini-controls {
  display: grid;
  grid-template-columns: 1.4fr 1fr;
  gap: 6px;
}
.mf-mini-btn {
  height: 30px;
  border-radius: 9px;
  border: 1px solid transparent;
  font-family: inherit;
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: transform 120ms ease, opacity 120ms ease;
}
.mf-mini-btn:active { transform: scale(0.97); }
.mf-mini-btn:focus-visible,
.mf-mini-task-btn:focus-visible {
  outline: 2px solid var(--mf-accent-light, #A78BFA);
  outline-offset: 1px;
}
.mf-mini-btn-primary {
  background: var(--mf-accent, #8B5CF6);
  border-color: var(--mf-accent, #8B5CF6);
  color: var(--mf-btn-text, #FFFFFF);
}
.mf-mini-btn-secondary {
  background: var(--mf-surface, #111827);
  border-color: var(--mf-border-strong, #334155);
  color: var(--mf-text, #E2E8F0);
}
.mf-mini-row {
  display: flex;
  align-items: center;
  gap: 5px;
  min-height: 21px;
  padding: 1px 2px 0;
  border-top: 1px solid var(--mf-border-soft, rgba(148, 163, 184, 0.16));
  font-size: 10px;
  color: var(--mf-muted, #94A3B8);
}
.mf-mini-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--mf-ok, #10B981);
}
.mf-mini-dot.is-paused { background: var(--mf-warn, #F59E0B); }
.mf-mini-task-time {
  flex: 0 0 auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--mf-text, #E2E8F0);
}
.mf-mini-task-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10px;
  font-weight: 600;
  color: var(--mf-text-soft, #CBD5E1);
}
.mf-mini-task-btn {
  flex: 0 0 auto;
  height: 18px;
  padding: 0 6px;
  border-radius: 999px;
  border: 1px solid var(--mf-border-strong, #334155);
  background: var(--mf-surface, #111827);
  color: var(--mf-text, #E2E8F0);
  font-family: inherit;
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
  cursor: pointer;
  transition: transform 120ms ease, opacity 120ms ease;
}
.mf-mini-task-btn:active { transform: scale(0.96); }
.mf-mini-shared { min-height: 20px; }
.mf-mini-shared-time {
  flex: 0 0 auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--mf-accent-light, #A78BFA);
}
.mf-mini-shared-dot { flex: 0 0 auto; opacity: 0.65; }
.mf-mini-shared-partner {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10px;
  font-weight: 600;
  color: var(--mf-muted, #94A3B8);
}
@media (max-height: 164px) {
  body.mf-mini-body { padding: 5px 8px; }
  .mf-mini-shell { gap: 2px; }
  .mf-mini-clock { font-size: 30px; }
  .mf-mini-btn { height: 25px; font-size: 10px; }
  .mf-mini-row { min-height: 17px; font-size: 9px; }
  .mf-mini-phase, .mf-mini-mode { height: 16px; font-size: 8px; }
}
`;

function getDocumentPiP(): DocumentPictureInPictureApi | null {
  if (typeof window === "undefined") return null;
  if (!("documentPictureInPicture" in window)) return null;
  return (
    (window as Window & { documentPictureInPicture?: DocumentPictureInPictureApi })
      .documentPictureInPicture ?? null
  );
}

function selectorTargetsTheme(selectorText: string, theme: string | null): boolean {
  const target = theme ? `html[data-theme="${theme}"]` : "html:not([data-theme])";
  return selectorText.split(",").some((part) => {
    const normalized = part.replace(/\s+/g, " ").trim();
    return normalized === target || normalized === "html" || normalized === ":root";
  });
}

function collectThemeVarNames(theme: string | null): Set<string> {
  const names = new Set<string>();
  const scan = (rules: CSSRuleList | undefined) => {
    if (!rules) return;
    for (let i = 0; i < rules.length; i += 1) {
      const rule = rules[i] as CSSRule & {
        selectorText?: string;
        style?: CSSStyleDeclaration;
        cssRules?: CSSRuleList;
      };
      if (
        typeof rule.selectorText === "string" &&
        rule.style &&
        selectorTargetsTheme(rule.selectorText, theme)
      ) {
        for (let j = 0; j < rule.style.length; j += 1) {
          const prop = rule.style[j];
          if (prop.startsWith("--mf-")) names.add(prop);
        }
      }
      if (rule.cssRules) scan(rule.cssRules);
    }
  };

  for (const sheet of Array.from(document.styleSheets)) {
    try {
      scan(sheet.cssRules);
    } catch {
      /* Cross-origin stylesheet */
    }
  }

  try {
    const computed = getComputedStyle(document.documentElement);
    for (let i = 0; i < computed.length; i += 1) {
      const prop = computed[i];
      if (prop.startsWith("--mf-")) names.add(prop);
    }
  } catch {
    /* Computed style unavailable */
  }

  return names;
}

function buildThemeCss(): string {
  const theme = document.documentElement.getAttribute("data-theme");
  const names = collectThemeVarNames(theme);
  const rootStyle = getComputedStyle(document.documentElement);
  const bodyStyle = document.body ? getComputedStyle(document.body) : rootStyle;
  const declarations: string[] = [];

  for (const name of names) {
    const value =
      rootStyle.getPropertyValue(name).trim() || bodyStyle.getPropertyValue(name).trim();
    if (value) declarations.push(`${name}: ${value};`);
  }

  const fontFamily = bodyStyle.fontFamily || rootStyle.fontFamily || "sans-serif";
  return `:root {\n${declarations.join("\n")}\n}\nhtml, body { font-family: ${fontFamily}; }`;
}

function syncMiniTheme(win: Window): void {
  if (win.closed) return;
  const doc = win.document;
  if (!doc.documentElement) return;
  if (!doc.head) {
    const head = doc.createElement("head");
    doc.documentElement.appendChild(head);
  }

  const theme = document.documentElement.getAttribute("data-theme");
  const root = doc.documentElement;
  if (theme) root.setAttribute("data-theme", theme);
  else root.removeAttribute("data-theme");
  root.classList.toggle(
    "lite-motion",
    document.documentElement.classList.contains("lite-motion")
  );
  root.style.colorScheme = theme === "mech_blossom" ? "light" : "dark";

  let themeStyle = doc.getElementById(MINI_THEME_STYLE_ID) as HTMLStyleElement | null;
  if (!themeStyle) {
    themeStyle = doc.createElement("style");
    themeStyle.id = MINI_THEME_STYLE_ID;
    doc.head.appendChild(themeStyle);
  }
  themeStyle.textContent = buildThemeCss();
}

function prepareMiniWindow(win: Window): void {
  const doc = win.document;
  doc.title = "MinaFlow Mini Timer";
  if (doc.documentElement) doc.documentElement.lang = "en";
  if (!doc.head) {
    const head = doc.createElement("head");
    doc.documentElement.appendChild(head);
  }
  if (!doc.body) {
    const body = doc.createElement("body");
    doc.documentElement.appendChild(body);
  }

  const oldStyle = doc.getElementById(MINI_STYLE_ID);
  if (oldStyle) oldStyle.remove();
  const style = doc.createElement("style");
  style.id = MINI_STYLE_ID;
  style.textContent = MINI_CSS;
  doc.head.appendChild(style);

  doc.body.className = "mf-mini-body";
  doc.body.innerHTML = "";
  syncMiniTheme(win);
}

function useStudyState(): StudyState | null {
  const [state, setState] = useState<StudyState | null>(null);
  useEffect(() => {
    const read = () => {
      try {
        setState(loadState());
      } catch {
        /* localStorage unavailable */
      }
    };
    read();
    return subscribe(read);
  }, []);
  return state;
}

function useActiveTaskTimings(): ActiveTaskTiming[] {
  const [timings, setTimings] = useState<ActiveTaskTiming[]>([]);
  useEffect(() => {
    const refresh = () => {
      try {
        setTimings(getActiveTaskTimings());
      } catch {
        setTimings([]);
      }
    };
    refresh();
    window.addEventListener(TASK_TIMING_CHANGE_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(TASK_TIMING_CHANGE_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);
  return timings;
}

function useActiveSharedChallenge(): ActiveSharedChallengeSnapshot | null {
  const [snapshot, setSnapshot] = useState<ActiveSharedChallengeSnapshot | null>(() =>
    getActiveSharedChallenge()
  );
  useEffect(() => {
    const sync = () => setSnapshot(getActiveSharedChallenge());
    sync();
    return subscribeActiveSharedChallenge(sync);
  }, []);
  return snapshot;
}

function MiniTimerView({ targetWin }: { targetWin: Window }) {
  const state = useStudyState();
  const taskTimings = useActiveTaskTimings();
  const shared = useActiveSharedChallenge();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
    let id = 0;
    try {
      id = targetWin.setInterval(() => setNow(Date.now()), 500);
    } catch {
      id = window.setInterval(() => setNow(Date.now()), 500);
    }
    return () => {
      try {
        targetWin.clearInterval(id);
      } catch {
        /* Window already closed */
      }
    };
  }, [targetWin]);

  const activeTask = taskTimings[0] ?? null;
  const activeTaskKind = activeTask?.kind ?? null;
  const activeTaskId = activeTask?.id ?? null;
  const taskKey = activeTaskKind && activeTaskId ? `${activeTaskKind}:${activeTaskId}` : "";
  const [taskTitleState, setTaskTitleState] = useState<{ key: string; title: string } | null>(
    null
  );

  useEffect(() => {
    if (!activeTaskKind || !activeTaskId) {
      setTaskTitleState(null);
      return;
    }
    const key = `${activeTaskKind}:${activeTaskId}`;
    let cancelled = false;
    setTaskTitleState(null);

    void (async () => {
      let title = activeTaskKind === "subtask" ? "Active subtask" : "Active task";
      try {
        await initE2EE();
        const sb = supabaseBrowser();
        const table = activeTaskKind === "subtask" ? "subtasks" : "tasks";
        const { data, error } = await sb
          .from(table)
          .select("id,title")
          .eq("id", activeTaskId)
          .maybeSingle();
        const rawTitle =
          !error && data && typeof (data as Record<string, unknown>).title === "string"
            ? (data as { title: string }).title
            : "";
        if (rawTitle) {
          const decoded = await decryptField(rawTitle);
          if (decoded === LOCKED_PLACEHOLDER) {
            title = activeTaskKind === "subtask" ? "Locked subtask" : "Locked task";
          } else {
            title = decoded;
          }
        }
      } catch {
        /* Keep safe fallback title */
      }
      if (!cancelled) setTaskTitleState({ key, title });
    })();

    return () => {
      cancelled = true;
    };
  }, [activeTaskKind, activeTaskId]);

  if (!state) {
    return (
      <div className="mf-mini-shell">
        <div className="mf-mini-clock-wrap">
          <div className="mf-mini-clock">--:--</div>
        </div>
      </div>
    );
  }

  const timer = state.timer;
  const isFocus = timer.mode === "focus";
  const phaseLabel = isFocus ? "Focus" : "Break";
  const fullPhaseLabel =
    timer.mode === "short_break"
      ? "Short Break"
      : timer.mode === "long_break"
        ? "Long Break"
        : "Focus";
  const subject = (state.subjects ?? []).find((item) => item.id === timer.subjectId) ?? null;
  const remaining =
    timer.status === "running" && typeof timer.endsAt === "number" && Number.isFinite(timer.endsAt)
      ? Math.max(0, Math.ceil((timer.endsAt - now) / 1000))
      : Math.max(0, Math.ceil(Number(timer.remaining) || 0));
  const clock = formatClock(remaining);
  const subStatus =
    timer.status === "running" ? "Running" : timer.status === "paused" ? "Paused" : "Ready";
  const primaryLabel =
    timer.status === "running" ? "Pause" : timer.status === "paused" ? "Resume" : "Start";

  const taskStartedMs = activeTask ? Date.parse(activeTask.startedAt) : NaN;
  const taskPausedMs = activeTask?.pausedAt ? Date.parse(activeTask.pausedAt) : NaN;
  const taskPaused =
    Boolean(activeTask) &&
    Number.isFinite(taskStartedMs) &&
    Number.isFinite(taskPausedMs) &&
    taskPausedMs >= taskStartedMs;
  const taskElapsed =
    activeTask && Number.isFinite(taskStartedMs)
      ? Math.max(0, Math.floor(((taskPaused ? taskPausedMs : now) - taskStartedMs) / 1000))
      : 0;
  const taskTitle =
    taskTitleState?.key === taskKey
      ? taskTitleState.title
      : activeTaskKind === "subtask"
        ? "Active subtask"
        : "Active task";

  const sharedEndsMs = shared?.endsAt ? Date.parse(shared.endsAt) : NaN;
  const sharedRemaining = shared
    ? Number.isFinite(sharedEndsMs)
      ? Math.max(0, Math.ceil((sharedEndsMs - now) / 1000))
      : Math.max(0, shared.durationMinutes * 60)
    : 0;
  const sharedModeLabel = shared?.mode === "wager" ? "Wager" : "Friendly";

  function handlePrimary() {
    if (timer.status === "running") {
      pauseTimer();
      return;
    }
    void unlockAlarmAudio();
    startTimer();
    setNow(Date.now());
  }

  function handleReset() {
    resetTimer();
    setNow(Date.now());
  }

  function handleSubtaskToggle() {
    if (!activeTask || activeTask.kind !== "subtask") return;
    const startedMs = Date.parse(activeTask.startedAt);
    if (!Number.isFinite(startedMs)) return;

    if (taskPaused) {
      const pausedMs = activeTask.pausedAt ? Date.parse(activeTask.pausedAt) : NaN;
      if (!Number.isFinite(pausedMs) || pausedMs < startedMs) return;
      const elapsedMs = Math.max(0, pausedMs - startedMs);
      const resumedStartedAt = new Date(Date.now() - elapsedMs).toISOString();
      void persistTiming("subtask", activeTask.id, {
        timer_started_at: resumedStartedAt,
        timer_paused_at: null,
      });
    } else {
      const pausedAt = new Date().toISOString();
      void persistTiming("subtask", activeTask.id, { timer_paused_at: pausedAt });
    }
    setNow(Date.now());
  }

  return (
    <div className="mf-mini-shell">
      <header className="mf-mini-head">
        <div className="mf-mini-head-left">
          <span
            className={`mf-mini-phase ${isFocus ? "is-focus" : "is-break"}`}
            title={fullPhaseLabel}
          >
            {phaseLabel}
          </span>
          {subject?.name ? (
            <span className="mf-mini-subject" title={subject.name}>
              {subject.name}
            </span>
          ) : null}
        </div>
        {shared ? (
          <span
            className={`mf-mini-mode ${shared.mode === "wager" ? "is-wager" : "is-friendly"}`}
            title={shared.title ?? sharedModeLabel}
          >
            {sharedModeLabel}
          </span>
        ) : null}
      </header>

      <div className="mf-mini-clock-wrap">
        <div className="mf-mini-clock" aria-live="off" aria-label={`${fullPhaseLabel} timer ${clock}`}>
          {clock}
        </div>
        <div className="mf-mini-substatus">{subStatus}</div>
      </div>

      <div className="mf-mini-controls">
        <button
          type="button"
          className="mf-mini-btn mf-mini-btn-primary"
          onClick={handlePrimary}
          aria-label={`${primaryLabel} Pomodoro timer`}
        >
          {primaryLabel}
        </button>
        <button
          type="button"
          className="mf-mini-btn mf-mini-btn-secondary"
          onClick={handleReset}
          aria-label="Reset Pomodoro timer"
        >
          Reset
        </button>
      </div>

      {activeTask ? (
        <div className="mf-mini-row mf-mini-task">
          <span
            className={`mf-mini-dot ${taskPaused ? "is-paused" : "is-running"}`}
            aria-hidden="true"
          />
          <span className="mf-mini-task-time">{formatElapsedClock(taskElapsed)}</span>
          <span className="mf-mini-task-title" title={taskTitle}>
            {taskTitle}
          </span>
          {activeTask.kind === "subtask" ? (
            <button
              type="button"
              className="mf-mini-task-btn"
              onClick={handleSubtaskToggle}
              aria-label={taskPaused ? "Resume subtask timer" : "Pause subtask timer"}
            >
              {taskPaused ? "Resume" : "Pause"}
            </button>
          ) : null}
        </div>
      ) : null}

      {shared ? (
        <div className="mf-mini-row mf-mini-shared" title={shared.title ?? undefined}>
          <span className="mf-mini-shared-time">Shared {formatClock(sharedRemaining)}</span>
          <span className="mf-mini-shared-dot" aria-hidden="true">
            ·
          </span>
          <span className="mf-mini-shared-partner">
            {shared.partnerName}: {shared.partnerStatus}
          </span>
        </div>
      ) : null}
    </div>
  );
}

export function MiniTimerProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<MiniTarget | null>(null);
  const [supported, setSupported] = useState(false);
  const targetRef = useRef<MiniTarget | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const openingRef = useRef(false);

  const attachTarget = useCallback((win: Window, kind: MiniTarget["kind"]) => {
    cleanupRef.current?.();
    prepareMiniWindow(win);

    const onClose = () => {
      if (targetRef.current?.win !== win) return;
      cleanupRef.current?.();
      cleanupRef.current = null;
      targetRef.current = null;
      setTarget(null);
    };

    win.addEventListener("pagehide", onClose);
    win.addEventListener("beforeunload", onClose);
    const observer = new MutationObserver(() => {
      try {
        syncMiniTheme(win);
      } catch {
        /* Window closing */
      }
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class"],
    });

    cleanupRef.current = () => {
      win.removeEventListener("pagehide", onClose);
      win.removeEventListener("beforeunload", onClose);
      observer.disconnect();
    };
    targetRef.current = { win, kind };
    setTarget({ win, kind });
  }, []);

  const openPopupFallback = useCallback((): boolean => {
    try {
      const popup = window.open(
        "",
        "minaflow_mini_timer",
        "popup=yes,width=300,height=200,resizable=yes"
      );
      if (!popup) return false;
      attachTarget(popup, "popup");
      try {
        popup.focus();
      } catch {
        /* Focus may be blocked */
      }
      return true;
    } catch {
      return false;
    }
  }, [attachTarget]);

  const openMiniTimer = useCallback(async () => {
    if (typeof window === "undefined") return;
    const existing = targetRef.current;
    if (existing && !existing.win.closed) {
      try {
        existing.win.focus();
        syncMiniTheme(existing.win);
      } catch {
        /* Focus may be blocked */
      }
      return;
    }
    if (openingRef.current) return;

    const api = getDocumentPiP();
    if (!api) {
      if (!openPopupFallback()) {
        showNoticeToast("Allow pop-ups to open the Mini Timer popup.", "Mini Timer");
      }
      return;
    }

    openingRef.current = true;
    let win: Window | null = null;
    try {
      win = await api.requestWindow({ width: MINI_WIDTH, height: MINI_HEIGHT });
    } catch (error) {
      console.warn("[MiniTimer] Document PiP failed, trying fallback popup:", error);
    } finally {
      openingRef.current = false;
    }

    if (win) {
      attachTarget(win, "pip");
      try {
        win.focus();
      } catch {
        /* Focus may be blocked */
      }
      return;
    }

    if (!openPopupFallback()) {
      showNoticeToast("Mini Timer could not open — allow pop-ups and try again.", "Mini Timer");
    }
  }, [attachTarget, openPopupFallback]);

  const closeMiniTimer = useCallback(() => {
    const current = targetRef.current;
    if (!current) return;
    try {
      if (!current.win.closed) current.win.close();
    } catch {
      /* Window already closed */
    }
    cleanupRef.current?.();
    cleanupRef.current = null;
    targetRef.current = null;
    setTarget(null);
  }, []);

  useEffect(() => {
    setSupported(getDocumentPiP() !== null);
    const onPageHide = () => {
      const current = targetRef.current;
      if (current) {
        try {
          if (!current.win.closed) current.win.close();
        } catch {
          /* Window already closed */
        }
      }
      cleanupRef.current?.();
      cleanupRef.current = null;
      targetRef.current = null;
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      onPageHide();
    };
  }, []);

  const value = useMemo<MiniTimerContextValue>(
    () => ({
      supported,
      open: target !== null,
      openMiniTimer: () => {
        void openMiniTimer();
      },
      closeMiniTimer,
    }),
    [supported, target, openMiniTimer, closeMiniTimer]
  );

  return (
    <MiniTimerContext.Provider value={value}>
      {children}
      {target && target.win.document?.body
        ? createPortal(<MiniTimerView targetWin={target.win} />, target.win.document.body)
        : null}
    </MiniTimerContext.Provider>
  );
}

function PiPIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <rect x="11" y="11" width="7" height="5.5" rx="1.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function MiniTimerButton({
  compact = false,
  className = "",
}: {
  compact?: boolean;
  className?: string;
}) {
  const { supported, open, openMiniTimer } = useMiniTimer();
  const title = open
    ? "Mini Timer is open"
    : supported
      ? "Pop out an always-on-top mini timer"
      : "Open a compact mini timer popup (always-on-top needs Chrome or Edge)";
  const base = compact
    ? "inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-accent/30 bg-accent/10 px-2.5 text-[11px] font-semibold text-accentLight transition hover:border-accent/50 hover:bg-accent/20 active:scale-95"
    : "inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-accent/30 bg-accent/10 px-3 py-2 text-xs font-semibold text-accentLight transition hover:border-accent/50 hover:bg-accent/20 active:scale-95";

  return (
    <button
      type="button"
      onClick={openMiniTimer}
      title={title}
      aria-label={compact ? "Pop out mini timer" : undefined}
      className={`${base} ${className}`}
    >
      <PiPIcon className="h-3.5 w-3.5" />
      <span>{compact ? "Mini Timer" : "Pop Out"}</span>
    </button>
  );
}

export function useMiniTimer(): MiniTimerContextValue {
  return useContext(MiniTimerContext);
}
