export const POMODORO_REWARD_EVENT = "minaflow:pomodoro-reward";
export const BONUS_ROLL_EVENT = "minaflow:bonus-roll";
export const COIN_ARRIVE_EVENT = "minaflow:coin-arrive";
export const COMPANION_BOOST_EVENT = "minaflow:companion-boost";

export type CompanionBoostKind = "early" | "bonus";

export type AutomotiveSnapshot = {
  turbo: boolean;
  redline: boolean;
  focusStreak: boolean;
};

const EMPTY_SNAPSHOT: AutomotiveSnapshot = {
  turbo: false,
  redline: false,
  focusStreak: false,
};

let snapshot: AutomotiveSnapshot = EMPTY_SNAPSHOT;
const listeners = new Set<() => void>();
const redlineDeadlines = new Set<string>();
let turboActive = false;
let focusStreakActive = false;

function emit() {
  listeners.forEach((fn) => fn());
}

function applyRoot(next: AutomotiveSnapshot) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (next.turbo) root.setAttribute("data-mf-turbo", "true");
  else root.removeAttribute("data-mf-turbo");
  if (next.redline) root.setAttribute("data-mf-redline", "true");
  else root.removeAttribute("data-mf-redline");
}

function recompute() {
  const nextTurbo = turboActive;
  const nextRedline = redlineDeadlines.size > 0;
  const nextFocusStreak = focusStreakActive && nextTurbo;
  if (
    snapshot.turbo === nextTurbo &&
    snapshot.redline === nextRedline &&
    snapshot.focusStreak === nextFocusStreak
  ) {
    return;
  }
  snapshot = { turbo: nextTurbo, redline: nextRedline, focusStreak: nextFocusStreak };
  applyRoot(snapshot);
  emit();
}

export function getAutomotiveSnapshot(): AutomotiveSnapshot {
  return snapshot;
}

export function getAutomotiveServerSnapshot(): AutomotiveSnapshot {
  return EMPTY_SNAPSHOT;
}

export function subscribeAutomotive(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setTurboActive(active: boolean, focusStreak = false) {
  const nextTurbo = Boolean(active);
  const nextStreak = Boolean(focusStreak);
  if (turboActive === nextTurbo && focusStreakActive === nextStreak) return;
  turboActive = nextTurbo;
  focusStreakActive = nextStreak;
  recompute();
}

export function setDeadlineRedline(id: string, active: boolean) {
  if (!id) return;
  const has = redlineDeadlines.has(id);
  if (active) redlineDeadlines.add(id);
  else redlineDeadlines.delete(id);
  if (has !== active) recompute();
}

export function clearDeadlineRedline(id: string) {
  if (redlineDeadlines.delete(id)) recompute();
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function announceFocusReward(focusCoins: number, bonusCoins: number) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(POMODORO_REWARD_EVENT, { detail: { focusCoins, bonusCoins } })
  );
  if (bonusCoins > 0) {
    window.dispatchEvent(new CustomEvent(BONUS_ROLL_EVENT, { detail: { amount: bonusCoins } }));
  }
}

export function announceCompanionBoost(kind: CompanionBoostKind) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(COMPANION_BOOST_EVENT, { detail: { kind } }));
}

export function announceCoinArrive() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(COIN_ARRIVE_EVENT));
}
