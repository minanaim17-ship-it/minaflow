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
import { forfeitSharedChallenge, openChallengeHub } from "@/lib/pairSocial";
import { formatElapsedClock } from "@/lib/rewardsPolicy";
import { supabaseBrowser } from "@/lib/supabase/client";
import { LOCKED_PLACEHOLDER, decryptField, initE2EE } from "@/lib/e2ee";
import { showNoticeToast } from "@/lib/gamification";

type DocumentPictureInPictureApi = {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
};

type MiniTarget = { win: Window; kind: "pip" | "popup" };

export type MiniTimerMode = "pomodoro" | "shared";

type MiniTimerContextValue = {
  supported: boolean;
  open: boolean;
  mode: MiniTimerMode;
  openMiniTimer: (mode?: MiniTimerMode) => void;
  setMiniTimerMode: (mode: MiniTimerMode) => void;
  closeMiniTimer: () => void;
};

const MiniTimerContext = createContext<MiniTimerContextValue>({
  supported: false,
  open: false,
  mode: "pomodoro",
  openMiniTimer: () => {},
  setMiniTimerMode: () => {},
  closeMiniTimer: () => {},
});

const MINI_WIDTH = 320;
const MINI_HEIGHT = 220;
const MINI_SHARED_HEIGHT = 320;
const MINI_STYLE_ID = "mf-mini-timer-style";
const MINI_THEME_STYLE_ID = "mf-mini-timer-theme";

function miniWindowSize(mode: MiniTimerMode): { width: number; height: number } {
  return {
    width: MINI_WIDTH,
    height: mode === "shared" ? MINI_SHARED_HEIGHT : MINI_HEIGHT,
  };
}

function resizeMiniWindow(win: Window, mode: MiniTimerMode): void {
  try {
    if (win.closed || typeof win.resizeTo !== "function") return;
    const { width, height } = miniWindowSize(mode);
    win.resizeTo(width, height);
  } catch {
    /* Resizing may be restricted by the browser */
  }
}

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
.mf-mini-tabs {
  display: flex;
  gap: 3px;
  padding: 2px;
  border-radius: 999px;
  border: 1px solid var(--mf-border-soft, rgba(148, 163, 184, 0.16));
  background: var(--mf-surface, #111827);
}
.mf-mini-tab {
  flex: 1;
  height: 20px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--mf-muted, #94A3B8);
  font-family: inherit;
  font-size: 9px;
  font-weight: 800;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: transform 120ms ease, background-color 120ms ease, color 120ms ease;
}
.mf-mini-tab:active { transform: scale(0.97); }
.mf-mini-tab.is-active {
  background: var(--mf-accent, #8B5CF6);
  color: var(--mf-btn-text, #FFFFFF);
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
.mf-mini-task-btn:focus-visible,
.mf-mini-tab:focus-visible {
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
.mf-mini-btn-danger {
  background: rgba(239, 68, 68, 0.1);
  background: color-mix(in srgb, var(--mf-bad, #EF4444) 10%, transparent);
  border-color: var(--mf-bad, #EF4444);
  color: var(--mf-bad, #EF4444);
}
.mf-mini-btn-danger:hover {
  background: rgba(239, 68, 68, 0.18);
  background: color-mix(in srgb, var(--mf-bad, #EF4444) 18%, transparent);
}
.mf-mini-btn:disabled {
  cursor: not-allowed;
  transform: none;
}
.mf-mini-btn-primary:disabled,
.mf-mini-btn-secondary:disabled {
  background: var(--mf-surface, #111827);
  border-color: var(--mf-border-strong, #334155);
  color: var(--mf-muted, #94A3B8);
}
.mf-mini-btn-danger:disabled {
  background: var(--mf-surface, #111827);
  border-color: var(--mf-border-strong, #334155);
  color: var(--mf-bad, #EF4444);
}
.mf-mini-shared-clock-wrap {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 1px 0 0;
}
.mf-mini-shared-clock {
  font-size: clamp(38px, 17vh, 52px);
}
.mf-mini-progress {
  width: 100%;
  height: 6px;
  border-radius: 999px;
  overflow: hidden;
  background: var(--mf-border-soft, rgba(148, 163, 184, 0.16));
}
.mf-mini-progress-fill {
  width: 100%;
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--mf-accent, #8B5CF6), var(--mf-grad-end, #7C3AED));
  transform-origin: left center;
  transition: transform 500ms linear;
}
.mf-mini-shared-meta {
  text-align: center;
  font-size: 9px;
  font-weight: 600;
  color: var(--mf-muted, #94A3B8);
}
.mf-mini-status-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.mf-mini-status-card {
  min-width: 0;
  border: 1px solid var(--mf-border, #1E293B);
  border-radius: 10px;
  background: var(--mf-surface, #111827);
  padding: 5px 7px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.mf-mini-status-label {
  font-size: 8px;
  font-weight: 800;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  color: var(--mf-muted, #94A3B8);
}
.mf-mini-status-row {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.mf-mini-status-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10px;
  font-weight: 700;
  color: var(--mf-text-strong, #F1F5F9);
}
.mf-mini-status-badge {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  height: 16px;
  padding: 0 6px;
  border-radius: 999px;
  border: 1px solid transparent;
  font-size: 8px;
  font-weight: 800;
  letter-spacing: 0.02em;
  white-space: nowrap;
}
.mf-mini-status-badge.is-focusing {
  color: var(--mf-accent-light, #A78BFA);
  border-color: rgba(139, 92, 246, 0.55);
  border-color: color-mix(in srgb, var(--mf-accent, #8B5CF6) 55%, transparent);
  background: rgba(139, 92, 246, 0.14);
  background: color-mix(in srgb, var(--mf-accent, #8B5CF6) 12%, transparent);
}
.mf-mini-status-badge.is-finished {
  color: var(--mf-ok, #10B981);
  border-color: rgba(16, 185, 129, 0.5);
  border-color: color-mix(in srgb, var(--mf-ok, #10B981) 50%, transparent);
  background: rgba(16, 185, 129, 0.14);
  background: color-mix(in srgb, var(--mf-ok, #10B981) 14%, transparent);
}
.mf-mini-status-badge.is-withdrew {
  color: var(--mf-bad, #EF4444);
  border-color: rgba(239, 68, 68, 0.5);
  border-color: color-mix(in srgb, var(--mf-bad, #EF4444) 50%, transparent);
  background: rgba(239, 68, 68, 0.12);
  background: color-mix(in srgb, var(--mf-bad, #EF4444) 12%, transparent);
}
.mf-mini-status-badge.is-waiting {
  color: var(--mf-warn, #F59E0B);
  border-color: rgba(245, 158, 11, 0.5);
  border-color: color-mix(in srgb, var(--mf-warn, #F59E0B) 50%, transparent);
  background: rgba(245, 158, 11, 0.14);
  background: color-mix(in srgb, var(--mf-warn, #F59E0B) 14%, transparent);
}
.mf-mini-status-badge.is-muted {
  color: var(--mf-muted, #94A3B8);
  border-color: var(--mf-border, #1E293B);
  background: transparent;
}
.mf-mini-shared-actions {
  display: grid;
  grid-template-columns: 1.15fr 1fr;
  gap: 6px;
}
.mf-mini-confirm {
  border: 1px solid rgba(239, 68, 68, 0.38);
  border: 1px solid color-mix(in srgb, var(--mf-bad, #EF4444) 38%, transparent);
  border-radius: 10px;
  background: rgba(239, 68, 68, 0.08);
  background: color-mix(in srgb, var(--mf-bad, #EF4444) 8%, transparent);
  padding: 7px 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.mf-mini-confirm-title {
  font-size: 10px;
  font-weight: 800;
  color: var(--mf-bad, #EF4444);
}
.mf-mini-confirm-text {
  font-size: 9px;
  line-height: 1.4;
  color: var(--mf-text-soft, #CBD5E1);
}
.mf-mini-confirm-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  margin-top: 2px;
}
.mf-mini-error {
  font-size: 9px;
  line-height: 1.35;
  color: var(--mf-bad, #EF4444);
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

function miniStatusBadgeClass(status: string): string {
  if (status === "Focusing") return "is-focusing";
  if (status === "Finished") return "is-finished";
  if (status === "Withdrew") return "is-withdrew";
  if (status === "Waiting" || status === "Invited") return "is-waiting";
  return "is-muted";
}

function getSharedTiming(
  sharedActive: ActiveSharedChallengeSnapshot,
  nowMs: number
): { remaining: number; pct: number } {
  const endsMs = sharedActive.endsAt ? Date.parse(sharedActive.endsAt) : NaN;
  const startsMs = sharedActive.startsAt ? Date.parse(sharedActive.startsAt) : NaN;
  const totalSeconds = Math.max(1, sharedActive.durationMinutes * 60);
  const remaining = Number.isFinite(endsMs)
    ? Math.max(0, Math.ceil((endsMs - nowMs) / 1000))
    : totalSeconds;
  let pct = 0;
  if (
    Number.isFinite(startsMs) &&
    Number.isFinite(endsMs) &&
    endsMs > startsMs
  ) {
    pct = Math.max(
      0,
      Math.min(100, ((nowMs - startsMs) / (endsMs - startsMs)) * 100)
    );
  } else {
    pct = Math.max(
      0,
      Math.min(100, ((totalSeconds - remaining) / totalSeconds) * 100)
    );
  }
  return { remaining, pct };
}

function MiniTimerView({
  targetWin,
  mode,
  onModeChange,
}: {
  targetWin: Window;
  mode: MiniTimerMode;
  onModeChange: (mode: MiniTimerMode) => void;
}) {
  const state = useStudyState();
  const taskTimings = useActiveTaskTimings();
  const shared = useActiveSharedChallenge();
  const [endedSharedId, setEndedSharedId] = useState<string | null>(null);
  const [confirmForfeit, setConfirmForfeit] = useState(false);
  const [forfeitBusy, setForfeitBusy] = useState(false);
  const [forfeitError, setForfeitError] = useState<string | null>(null);
  const now = Date.now();

  const clockRef = useRef<HTMLDivElement | null>(null);
  const subStatusRef = useRef<HTMLDivElement | null>(null);
  const taskTimeRef = useRef<HTMLSpanElement | null>(null);
  const sharedRowTimeRef = useRef<HTMLSpanElement | null>(null);
  const sharedClockRef = useRef<HTMLDivElement | null>(null);
  const sharedProgressRef = useRef<HTMLDivElement | null>(null);
  const sharedProgressFillRef = useRef<HTMLDivElement | null>(null);
  const sharedDoneRef = useRef<HTMLDivElement | null>(null);

  const sharedActive = shared && shared.id !== endedSharedId ? shared : null;
  const effectiveMode: MiniTimerMode =
    mode === "shared" && sharedActive ? "shared" : "pomodoro";

  const liveRef = useRef({ state, taskTimings, sharedActive, effectiveMode });
  liveRef.current = { state, taskTimings, sharedActive, effectiveMode };

  useEffect(() => {
    const setText = (
      el: HTMLElement | null,
      value: string
    ) => {
      if (el && el.textContent !== value) el.textContent = value;
    };

    const tick = () => {
      if (targetWin.closed) return;
      const nowMs = Date.now();
      const live = liveRef.current;

      if (live.effectiveMode === "shared" && live.sharedActive) {
        const { remaining, pct } = getSharedTiming(live.sharedActive, nowMs);
        const clockText = formatClock(remaining);
        const clockEl = sharedClockRef.current;
        setText(clockEl, clockText);
        if (clockEl) {
          const aria = `Shared session timer ${clockText}`;
          if (clockEl.getAttribute("aria-label") !== aria) {
            clockEl.setAttribute("aria-label", aria);
          }
        }
        const progressEl = sharedProgressRef.current;
        if (progressEl) {
          const rounded = String(Math.round(pct));
          if (progressEl.getAttribute("aria-valuenow") !== rounded) {
            progressEl.setAttribute("aria-valuenow", rounded);
          }
        }
        const fill = sharedProgressFillRef.current;
        if (fill) {
          const transform = `scaleX(${Math.max(0, Math.min(1, pct / 100))})`;
          if (fill.style.transform !== transform) {
            fill.style.transform = transform;
          }
        }
        const done = sharedDoneRef.current;
        if (done) {
          const hide = remaining > 0;
          if (done.hidden !== hide) done.hidden = hide;
        }
        return;
      }

      const timer = live.state?.timer;
      if (timer) {
        const isFocus = timer.mode === "focus";
        const fullPhaseLabel = isFocus ? "Focus" : "Break";
        const remaining =
          timer.status === "running" &&
          typeof timer.endsAt === "number" &&
          Number.isFinite(timer.endsAt)
            ? Math.max(0, Math.ceil((timer.endsAt - nowMs) / 1000))
            : Math.max(0, Math.ceil(Number(timer.remaining) || 0));
        const clockText = formatClock(remaining);
        const clockEl = clockRef.current;
        setText(clockEl, clockText);
        if (clockEl) {
          const aria = `${fullPhaseLabel} timer ${clockText}`;
          if (clockEl.getAttribute("aria-label") !== aria) {
            clockEl.setAttribute("aria-label", aria);
          }
        }
        setText(
          subStatusRef.current,
          timer.status === "running"
            ? "Running"
            : timer.status === "paused"
              ? "Paused"
              : "Ready"
        );
      }

      const activeTask = live.taskTimings[0] ?? null;
      if (activeTask) {
        const startedMs = Date.parse(activeTask.startedAt);
        const pausedMs = activeTask.pausedAt
          ? Date.parse(activeTask.pausedAt)
          : NaN;
        const taskPaused =
          Number.isFinite(startedMs) &&
          Number.isFinite(pausedMs) &&
          pausedMs >= startedMs;
        const elapsed = Number.isFinite(startedMs)
          ? Math.max(
              0,
              Math.floor(((taskPaused ? pausedMs : nowMs) - startedMs) / 1000)
            )
          : 0;
        setText(taskTimeRef.current, formatElapsedClock(elapsed));
      }

      if (live.sharedActive) {
        const { remaining } = getSharedTiming(live.sharedActive, nowMs);
        setText(sharedRowTimeRef.current, `Shared ${formatClock(remaining)}`);
      }
    };

    let id = 0;
    let usingTargetWin = true;
    try {
      id = targetWin.setInterval(tick, 1000);
    } catch {
      usingTargetWin = false;
      id = window.setInterval(tick, 1000);
    }
    const clear = () => {
      try {
        if (usingTargetWin) targetWin.clearInterval(id);
        else window.clearInterval(id);
      } catch {
        try {
          window.clearInterval(id);
        } catch {
          /* Window already closed */
        }
      }
    };
    try {
      targetWin.addEventListener("pagehide", clear);
      targetWin.addEventListener("beforeunload", clear);
    } catch {
      /* Window may not support listeners */
    }
    return () => {
      clear();
      try {
        targetWin.removeEventListener("pagehide", clear);
        targetWin.removeEventListener("beforeunload", clear);
      } catch {
        /* Window already closed */
      }
    };
  }, [targetWin]);

  useEffect(() => {
    setConfirmForfeit(false);
    setForfeitError(null);
    setForfeitBusy(false);
  }, [sharedActive?.id]);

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

  const sharedTiming = sharedActive ? getSharedTiming(sharedActive, now) : null;
  const sharedRemaining = sharedTiming?.remaining ?? 0;
  const sharedPct = sharedTiming?.pct ?? 0;
  const sharedModeLabel = sharedActive?.mode === "wager" ? "Wager" : "Friendly";
  const sharedModeBadge = sharedActive
    ? sharedActive.mode === "wager"
      ? `Wager · ${Math.max(0, sharedActive.stake * 2)} pot`
      : "Friendly"
    : "";
  const sharedMeta = sharedActive
    ? `${sharedActive.durationMinutes} min · ${
        sharedActive.mode === "wager" ? "Wager Session" : "Friendly Session"
      }`
    : "";
  const sharedTitle = sharedActive?.title?.trim() || "Shared Focus Session";

  function renderTabs() {
    if (!sharedActive) return null;
    return (
      <div className="mf-mini-tabs" role="tablist" aria-label="Mini timer view">
        <button
          type="button"
          role="tab"
          aria-selected={effectiveMode === "shared"}
          className={`mf-mini-tab ${effectiveMode === "shared" ? "is-active" : ""}`}
          onClick={() => onModeChange("shared")}
        >
          Shared
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={effectiveMode === "pomodoro"}
          className={`mf-mini-tab ${effectiveMode === "pomodoro" ? "is-active" : ""}`}
          onClick={() => onModeChange("pomodoro")}
        >
          Pomodoro
        </button>
      </div>
    );
  }

  function handleBackToSession() {
    if (!sharedActive) return;
    try {
      openChallengeHub(sharedActive.partnerId, sharedActive.partnerName);
    } catch {
      /* Challenge hub state unavailable */
    }
    try {
      window.focus();
    } catch {
      /* Focus may be blocked */
    }
    try {
      targetWin.opener?.focus();
    } catch {
      /* Opener focus may be blocked */
    }
    try {
      targetWin.blur();
    } catch {
      /* Window closing */
    }
  }

  async function handleForfeitConfirm() {
    if (!sharedActive || forfeitBusy) return;
    setForfeitBusy(true);
    setForfeitError(null);
    const res = await forfeitSharedChallenge(sharedActive.id);
    setForfeitBusy(false);
    if (!res.ok) {
      setForfeitError(res.error ?? "Could not end that shared session.");
      return;
    }
    setEndedSharedId(sharedActive.id);
    setConfirmForfeit(false);
    onModeChange("pomodoro");
  }

  if (effectiveMode === "shared" && sharedActive) {
    return (
      <div className="mf-mini-shell mf-mini-shell-shared">
        <header className="mf-mini-head">
          <div className="mf-mini-head-left">
            <span
              className={`mf-mini-mode ${
                sharedActive.mode === "wager" ? "is-wager" : "is-friendly"
              }`}
              title={sharedActive.title ?? sharedModeLabel}
            >
              {sharedModeBadge}
            </span>
            <span className="mf-mini-subject" title={sharedTitle}>
              {sharedTitle}
            </span>
          </div>
        </header>

        {renderTabs()}

        <div className="mf-mini-shared-clock-wrap">
          <div
            ref={sharedClockRef}
            className="mf-mini-clock mf-mini-shared-clock"
            aria-live="off"
            aria-label={`Shared session timer ${formatClock(sharedRemaining)}`}
          >
            {formatClock(sharedRemaining)}
          </div>
          <div
            ref={sharedProgressRef}
            className="mf-mini-progress"
            role="progressbar"
            aria-label="Shared session progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(sharedPct)}
          >
            <div
              ref={sharedProgressFillRef}
              className="mf-mini-progress-fill"
              style={{ transform: `scaleX(${Math.max(0, Math.min(1, sharedPct / 100))})` }}
            />
          </div>
          <div className="mf-mini-shared-meta">{sharedMeta}</div>
        </div>

        {!confirmForfeit ? (
          <div
            ref={sharedDoneRef}
            className="mf-mini-shared-meta"
            hidden={sharedRemaining > 0}
          >
            Time&apos;s up — finishing…
          </div>
        ) : null}

        {confirmForfeit ? (
          <div className="mf-mini-confirm" role="alert">
            <div className="mf-mini-confirm-title">Stop / Forfeit this session?</div>
            <div className="mf-mini-confirm-text">
              {sharedActive.mode === "wager"
                ? `You lose your ${sharedActive.stake}-coin stake and ${sharedActive.partnerName} wins the ${sharedActive.stake * 2}-coin pot.`
                : "This ends the shared session immediately for both of you."}
            </div>
            {forfeitError ? <div className="mf-mini-error">{forfeitError}</div> : null}
            <div className="mf-mini-confirm-actions">
              <button
                type="button"
                className="mf-mini-btn mf-mini-btn-secondary"
                onClick={() => {
                  setConfirmForfeit(false);
                  setForfeitError(null);
                }}
                disabled={forfeitBusy}
              >
                Keep Focusing
              </button>
              <button
                type="button"
                className="mf-mini-btn mf-mini-btn-danger"
                onClick={() => void handleForfeitConfirm()}
                disabled={forfeitBusy}
              >
                {forfeitBusy ? "Ending…" : "Confirm Forfeit"}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="mf-mini-status-grid">
              <div className="mf-mini-status-card">
                <div className="mf-mini-status-label">You</div>
                <div className="mf-mini-status-row">
                  <span className="mf-mini-status-name">You</span>
                  <span
                    className={`mf-mini-status-badge ${miniStatusBadgeClass(
                      sharedActive.ownStatus
                    )}`}
                  >
                    {sharedActive.ownStatus}
                  </span>
                </div>
              </div>
              <div className="mf-mini-status-card">
                <div className="mf-mini-status-label">Partner</div>
                <div className="mf-mini-status-row">
                  <span className="mf-mini-status-name" title={sharedActive.partnerName}>
                    {sharedActive.partnerName}
                  </span>
                  <span
                    className={`mf-mini-status-badge ${miniStatusBadgeClass(
                      sharedActive.partnerStatus
                    )}`}
                  >
                    {sharedActive.partnerStatus}
                  </span>
                </div>
              </div>
            </div>

            <div className="mf-mini-shared-actions">
              <button
                type="button"
                className="mf-mini-btn mf-mini-btn-primary"
                onClick={handleBackToSession}
              >
                Back to Session
              </button>
              <button
                type="button"
                className="mf-mini-btn mf-mini-btn-danger"
                onClick={() => {
                  setForfeitError(null);
                  setConfirmForfeit(true);
                }}
                disabled={forfeitBusy || sharedRemaining <= 0}
              >
                Stop / Forfeit
              </button>
            </div>
          </>
        )}
      </div>
    );
  }

  if (!state) {
    return (
      <div className="mf-mini-shell">
        <header className="mf-mini-head">
          <div className="mf-mini-head-left">
            <span className="mf-mini-phase is-focus">Focus</span>
          </div>
          {sharedActive ? (
            <span
              className={`mf-mini-mode ${
                sharedActive.mode === "wager" ? "is-wager" : "is-friendly"
              }`}
            >
              {sharedModeLabel}
            </span>
          ) : null}
        </header>
        {renderTabs()}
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

  function handlePrimary() {
    if (timer.status === "running") {
      pauseTimer();
      return;
    }
    void unlockAlarmAudio();
    startTimer();
  }

  function handleReset() {
    resetTimer();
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
        {sharedActive ? (
          <span
            className={`mf-mini-mode ${
              sharedActive.mode === "wager" ? "is-wager" : "is-friendly"
            }`}
            title={sharedActive.title ?? sharedModeLabel}
          >
            {sharedModeLabel}
          </span>
        ) : null}
      </header>

      {renderTabs()}

      <div className="mf-mini-clock-wrap">
        <div
          ref={clockRef}
          className="mf-mini-clock"
          aria-live="off"
          aria-label={`${fullPhaseLabel} timer ${clock}`}
        >
          {clock}
        </div>
        <div ref={subStatusRef} className="mf-mini-substatus">
          {subStatus}
        </div>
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
          <span ref={taskTimeRef} className="mf-mini-task-time">
            {formatElapsedClock(taskElapsed)}
          </span>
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

      {sharedActive ? (
        <div className="mf-mini-row mf-mini-shared" title={sharedActive.title ?? undefined}>
          <span ref={sharedRowTimeRef} className="mf-mini-shared-time">
            Shared {formatClock(sharedRemaining)}
          </span>
          <span className="mf-mini-shared-dot" aria-hidden="true">
            ·
          </span>
          <span className="mf-mini-shared-partner">
            {sharedActive.partnerName}: {sharedActive.partnerStatus}
          </span>
        </div>
      ) : null}
    </div>
  );
}

export function MiniTimerProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<MiniTarget | null>(null);
  const [supported, setSupported] = useState(false);
  const [mode, setMode] = useState<MiniTimerMode>("pomodoro");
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

    cleanupRef.current = () => {
      win.removeEventListener("pagehide", onClose);
      win.removeEventListener("beforeunload", onClose);
    };
    targetRef.current = { win, kind };
    setTarget({ win, kind });
  }, []);

  const openPopupFallback = useCallback(
    (preferredMode: MiniTimerMode): boolean => {
      try {
        const { width, height } = miniWindowSize(preferredMode);
        const popup = window.open(
          "",
          "minaflow_mini_timer",
          `popup=yes,width=${width},height=${height},resizable=yes`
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
    },
    [attachTarget]
  );

  const openMiniTimer = useCallback(
    async (preferredMode: MiniTimerMode = "pomodoro") => {
      if (typeof window === "undefined") return;
      setMode(preferredMode);
      const existing = targetRef.current;
      if (existing && !existing.win.closed) {
        try {
          existing.win.focus();
          syncMiniTheme(existing.win);
          resizeMiniWindow(existing.win, preferredMode);
        } catch {
          /* Focus may be blocked */
        }
        return;
      }
      if (openingRef.current) return;

      const api = getDocumentPiP();
      if (!api) {
        if (!openPopupFallback(preferredMode)) {
          showNoticeToast("Allow pop-ups to open the Mini Timer popup.", "Mini Timer");
        }
        return;
      }

      openingRef.current = true;
      let win: Window | null = null;
      try {
        win = await api.requestWindow(miniWindowSize(preferredMode));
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

      if (!openPopupFallback(preferredMode)) {
        showNoticeToast("Mini Timer could not open — allow pop-ups and try again.", "Mini Timer");
      }
    },
    [attachTarget, openPopupFallback]
  );

  const handleModeChange = useCallback((nextMode: MiniTimerMode) => {
    setMode(nextMode);
    const current = targetRef.current;
    if (current && !current.win.closed) resizeMiniWindow(current.win, nextMode);
  }, []);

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
      mode,
      openMiniTimer: (nextMode?: MiniTimerMode) => {
        void openMiniTimer(nextMode);
      },
      setMiniTimerMode: handleModeChange,
      closeMiniTimer,
    }),
    [supported, target, mode, openMiniTimer, handleModeChange, closeMiniTimer]
  );

  return (
    <MiniTimerContext.Provider value={value}>
      {children}
      {target && target.win.document?.body
        ? createPortal(
            <MiniTimerView
              targetWin={target.win}
              mode={mode}
              onModeChange={handleModeChange}
            />,
            target.win.document.body
          )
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
  mode = "pomodoro",
  className = "",
}: {
  compact?: boolean;
  mode?: MiniTimerMode;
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
      onClick={() => openMiniTimer(mode)}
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
