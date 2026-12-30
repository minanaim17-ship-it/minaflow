"use client";

import { memo, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  BONUS_ROLL_EVENT,
  POMODORO_REWARD_EVENT,
  announceCoinArrive,
  announceCompanionBoost,
  getAutomotiveServerSnapshot,
  getAutomotiveSnapshot,
  prefersReducedMotion,
  setTurboActive,
  subscribeAutomotive,
  type AutomotiveSnapshot,
} from "@/lib/automotiveFx";
import {
  getState as getGamificationState,
  getToasts,
  subscribe as subscribeGamification,
  subscribeToasts,
} from "@/lib/gamification";
import { loadState as loadStudyState, subscribe as subscribeStudy } from "@/lib/study";

export function useAutomotiveState(): AutomotiveSnapshot {
  return useSyncExternalStore(
    subscribeAutomotive,
    getAutomotiveSnapshot,
    getAutomotiveServerSnapshot
  );
}

type Point = { x: number; y: number };
type RecentClick = Point & { t: number };

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function centerOfElement(el: Element | null): Point | null {
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 && rect.height <= 0) return null;
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function centerOfSelector(selector: string): Point | null {
  if (typeof document === "undefined") return null;
  return centerOfElement(document.querySelector(selector));
}

const PARTICLE_SVGS: Record<string, string> = {
  spark:
    '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 0.6 L9.7 6.3 L15.4 8 L9.7 9.7 L8 15.4 L6.3 9.7 L0.6 8 L6.3 6.3 Z" fill="currentColor"/></svg>',
  bolt: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M9.4 0.8 L3 8.7 H6.8 L5.7 15.2 L13 6.4 H8.8 Z" fill="currentColor"/></svg>',
  heart:
    '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 14 C4.4 11.4 1.6 9.2 1.6 6 C1.6 3.8 3.3 2.2 5.3 2.2 C6.5 2.2 7.5 2.9 8 4 C8.5 2.9 9.5 2.2 10.7 2.2 C12.7 2.2 14.4 3.8 14.4 6 C14.4 9.2 11.6 11.4 8 14 Z" fill="currentColor"/></svg>',
  gear: '<svg viewBox="0 0 18 18" width="15" height="15" aria-hidden="true"><g fill="currentColor"><circle cx="9" cy="9" r="4.1"/><circle cx="9" cy="9" r="1.6" fill="#ffffff" fill-opacity=".8"/><rect x="7.7" y="0.7" width="2.6" height="3.4" rx=".8"/><rect x="7.7" y="13.9" width="2.6" height="3.4" rx=".8"/><rect x="0.7" y="7.7" width="3.4" height="2.6" rx=".8"/><rect x="13.9" y="7.7" width="3.4" height="2.6" rx=".8"/><rect x="2.9" y="2.9" width="2.5" height="3.4" rx=".8" transform="rotate(-45 4.15 4.6)"/><rect x="12.6" y="12.6" width="2.5" height="3.4" rx=".8" transform="rotate(-45 13.85 14.3)"/><rect x="2.9" y="12.6" width="2.5" height="3.4" rx=".8" transform="rotate(45 4.15 14.3)"/><rect x="12.6" y="2.9" width="2.5" height="3.4" rx=".8" transform="rotate(45 13.85 4.6)"/></g></svg>',
};

function spawnFlyingCoins(layer: HTMLElement, source: Point, amount: number, emoji: string) {
  const targetEl = document.querySelector("[data-mf-coin-balance]");
  const target = centerOfElement(targetEl) ?? { x: window.innerWidth - 72, y: 34 };

  if (prefersReducedMotion()) {
    window.setTimeout(announceCoinArrive, 30);
    return;
  }

  const count = clamp(Math.round(amount / 2) + 2, 3, 9);
  let maxEnd = 0;

  for (let i = 0; i < count; i += 1) {
    const coin = document.createElement("span");
    coin.className = "mf-fly-coin";
    coin.setAttribute("aria-hidden", "true");
    coin.textContent = emoji || "🪙";
    coin.style.fontSize = `${14 + Math.round(Math.random() * 6)}px`;
    layer.appendChild(coin);

    const sx = source.x + (Math.random() - 0.5) * 28;
    const sy = source.y + (Math.random() - 0.5) * 18;
    const dx = target.x - sx;
    const dy = target.y - sy;
    const lift = Math.min(170, 64 + Math.abs(dx) * 0.16 + Math.random() * 34);
    const delay = i * 42 + Math.random() * 24;
    const duration = 760 + Math.random() * 140;

    const frames = [0, 0.12, 0.3, 0.52, 0.76, 0.92, 1].map((t) => {
      const arc = Math.sin(Math.PI * Math.min(1, t * 1.02)) * lift;
      const x = sx + dx * t;
      const y = sy + dy * t - arc;
      const scale = t < 0.12 ? 0.45 + t * 4 : 1.06 - Math.max(0, t - 0.5) * 0.95;
      const opacity = t === 0 ? 0 : t > 0.92 ? 0.1 : 1;
      return {
        transform: `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${Math.max(
          0.35,
          scale
        ).toFixed(2)}) rotate(${(t * 320).toFixed(0)}deg)`,
        opacity,
      };
    });

    const anim = coin.animate(frames, {
      duration,
      delay,
      easing: "cubic-bezier(0.22, 0.61, 0.36, 1)",
      fill: "both",
    });
    maxEnd = Math.max(maxEnd, delay + duration);
    anim.onfinish = () => coin.remove();
    anim.oncancel = () => coin.remove();
  }

  window.setTimeout(announceCoinArrive, Math.max(120, Math.ceil(maxEnd) - 70));
}

function spawnCompletionBurst(layer: HTMLElement, center: Point) {
  if (prefersReducedMotion()) return;

  const blossom = document.documentElement.getAttribute("data-theme") === "mech_blossom";
  const palette = blossom
    ? ["#F472B6", "#FB7185", "#E879F9", "#FDA4AF", "#F9A8D4"]
    : ["#38BDF8", "#F59E0B", "#8B5CF6", "#FDE047", "#22D3EE"];
  const kinds = blossom
    ? ["heart", "spark", "gear", "heart", "spark"]
    : ["bolt", "spark", "gear", "bolt", "spark"];

  const ring = document.createElement("span");
  ring.className = "mf-burst-ring";
  ring.style.borderColor = blossom ? "rgba(244, 114, 182, 0.68)" : "rgba(56, 189, 248, 0.72)";
  ring.style.left = `${center.x}px`;
  ring.style.top = `${center.y}px`;
  layer.appendChild(ring);
  const ringAnim = ring.animate(
    [
      { transform: "translate(-50%, -50%) scale(0.35)", opacity: 0.75 },
      { transform: "translate(-50%, -50%) scale(1.9)", opacity: 0 },
    ],
    { duration: 480, easing: "cubic-bezier(0.2, 0.8, 0.3, 1)" }
  );
  ringAnim.onfinish = () => ring.remove();
  ringAnim.oncancel = () => ring.remove();

  const count = blossom ? 11 : 12;
  for (let i = 0; i < count; i += 1) {
    const kind = kinds[Math.floor(Math.random() * kinds.length)];
    const color = palette[Math.floor(Math.random() * palette.length)];
    const el = document.createElement("span");
    el.className = "mf-burst-particle";
    el.style.color = color;
    el.style.left = `${center.x}px`;
    el.style.top = `${center.y}px`;
    el.innerHTML = PARTICLE_SVGS[kind] ?? PARTICLE_SVGS.spark;
    layer.appendChild(el);

    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.7;
    const distance = 22 + Math.random() * 38;
    const dx = Math.cos(angle) * distance;
    const dy = Math.sin(angle) * distance - 8;
    const duration = 560 + Math.random() * 80;
    const delay = i * 6 + Math.random() * 18;
    const midRot = (Math.random() * 80 - 40).toFixed(0);
    const endRot = (Math.random() * 180 - 90).toFixed(0);

    const anim = el.animate(
      [
        { transform: "translate(-50%, -50%) scale(0.25) rotate(0deg)", opacity: 0 },
        {
          transform: `translate(calc(-50% + ${(dx * 0.42).toFixed(1)}px), calc(-50% + ${(
            dy * 0.42
          ).toFixed(1)}px)) scale(1.05) rotate(${midRot}deg)`,
          opacity: 1,
          offset: 0.4,
        },
        {
          transform: `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${(
            dy + 6
          ).toFixed(1)}px)) scale(0.55) rotate(${endRot}deg)`,
          opacity: 0,
        },
      ],
      {
        duration,
        delay,
        easing: "cubic-bezier(0.16, 0.84, 0.44, 1)",
        fill: "both",
      }
    );
    anim.onfinish = () => el.remove();
    anim.oncancel = () => el.remove();
  }
}

function polar(cx: number, cy: number, radius: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: cx + Math.cos(rad) * radius, y: cy + Math.sin(rad) * radius };
}

function BonusSlotRoll({ amount, onDone }: { amount: number; onDone: () => void }) {
  const reduceMotion = prefersReducedMotion();
  const [display, setDisplay] = useState(() => (reduceMotion ? amount : 0));
  const [landed, setLanded] = useState(reduceMotion);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    if (prefersReducedMotion()) {
      setDisplay(amount);
      setLanded(true);
      const done = window.setTimeout(() => onDoneRef.current(), 1700);
      return () => window.clearTimeout(done);
    }

    let raf = 0;
    let lastSwap = 0;
    let landedNow = false;
    const start = performance.now();
    const rollDuration = 1050;

    const tick = (now: number) => {
      const elapsed = now - start;
      if (elapsed < rollDuration) {
        if (elapsed - lastSwap >= 54) {
          lastSwap = elapsed;
          setDisplay(Math.floor(Math.random() * (amount + 5)));
        }
        raf = window.requestAnimationFrame(tick);
        return;
      }
      if (!landedNow) {
        landedNow = true;
        setDisplay(amount);
        setLanded(true);
      }
    };

    raf = window.requestAnimationFrame(tick);
    const done = window.setTimeout(() => onDoneRef.current(), 2250);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(done);
    };
  }, [amount]);

  const cx = 100;
  const cy = 78;
  const radius = 58;
  const maxValue = Math.max(15, amount + 4);
  const percent = clamp((display / maxValue) * 100, 0, 100);
  const needleAngle = -120 + (percent / 100) * 240;
  const arcStart = polar(cx, cy, radius, 150);
  const arcEnd = polar(cx, cy, radius, 390);
  const arc = `M ${arcStart.x.toFixed(2)} ${arcStart.y.toFixed(2)} A ${radius} ${radius} 0 1 1 ${arcEnd.x.toFixed(
    2
  )} ${arcEnd.y.toFixed(2)}`;
  const ticks = Array.from({ length: 11 }, (_, index) => {
    const angle = 150 + index * 24;
    const major = index % 5 === 0;
    const outer = polar(cx, cy, radius, angle);
    const inner = polar(cx, cy, radius - (major ? 12 : 7), angle);
    return { angle, major, outer, inner };
  });
  const emoji = getGamificationState().currencyEmoji || "🪙";

  return (
    <div
      className="mf-slot-overlay"
      role="status"
      aria-live="polite"
      aria-label={`4-Round Bonus: plus ${amount} coins`}
    >
      <div className="mf-slot-backdrop" aria-hidden="true" />
      <div className={`mf-slot-card ${landed ? "is-landed" : ""}`} aria-hidden="true">
        <div className="mf-slot-eyebrow">4-ROUND BONUS</div>
        <div className="mf-slot-dial">
          <svg className="mf-slot-gauge" viewBox="0 0 200 124">
            <path d={arc} className="mf-slot-arc-track" />
            <path
              d={arc}
              className="mf-slot-arc-fill"
              pathLength={100}
              strokeDasharray="100"
              strokeDashoffset={100 - percent}
            />
            {ticks.map((tick) => (
              <line
                key={tick.angle}
                x1={tick.outer.x}
                y1={tick.outer.y}
                x2={tick.inner.x}
                y2={tick.inner.y}
                className={tick.major ? "mf-slot-tick mf-slot-tick-major" : "mf-slot-tick"}
              />
            ))}
            <g transform={`rotate(${needleAngle} ${cx} ${cy})`}>
              <line x1={cx} y1={cy + 4} x2={cx} y2={cy - radius + 14} className="mf-slot-needle" />
            </g>
            <circle cx={cx} cy={cy} r="6" className="mf-slot-hub" />
            <circle cx={cx} cy={cy} r="2.2" className="mf-slot-hub-core" />
          </svg>
          <div className="mf-slot-readout">
            <span className="mf-slot-value">{landed ? amount : display}</span>
            <span className="mf-slot-coin">{emoji}</span>
          </div>
        </div>
        <div className="mf-slot-title">
          {landed ? `+${amount} coins earned!` : "Rolling the bonus..."}
        </div>
      </div>
    </div>
  );
}

function AutomotiveFXLayerImpl() {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const [bonusRoll, setBonusRoll] = useState<{ id: number; amount: number } | null>(null);

  useEffect(() => {
    const syncTurbo = () => {
      let active = false;
      let focusStreak = false;
      try {
        const state = loadStudyState();
        const timer = state.timer;
        const runningNow =
          timer.status === "running" &&
          (typeof timer.endsAt !== "number" || timer.endsAt > Date.now());
        focusStreak = runningNow && timer.mode === "focus" && state.cumulativeFocusMinutes > 0;
        active = runningNow || focusStreak;
      } catch {
        active = false;
        focusStreak = false;
      }
      setTurboActive(active, focusStreak);
    };

    syncTurbo();
    const unsub = subscribeStudy(syncTurbo);
    const id = window.setInterval(syncTurbo, 1000);
    return () => {
      unsub();
      window.clearInterval(id);
      setTurboActive(false, false);
    };
  }, []);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;

    const recentClicks: RecentClick[] = [];
    let pendingPomodoroAt = 0;
    let prevLoaded = getGamificationState().loaded;
    let prevPoints = getGamificationState().points;
    const seenToastIds = new Set<number>(getToasts().map((toast) => toast.id));

    const pruneClicks = (now: number) => {
      while (recentClicks.length > 0 && now - recentClicks[0].t > 6500) recentClicks.shift();
    };

    const onPomodoroReward = () => {
      pendingPomodoroAt = performance.now();
    };

    const onBonusRoll = (event: Event) => {
      const detail = (event as CustomEvent<{ amount?: number }>).detail;
      const amount = Math.max(1, Math.round(Number(detail?.amount) || 0));
      if (!amount) return;
      setBonusRoll({ id: Date.now() + Math.random(), amount });
      announceCompanionBoost("bonus");
    };

    const onGamification = () => {
      const state = getGamificationState();
      if (!state.loaded) return;
      if (!prevLoaded) {
        prevLoaded = true;
        prevPoints = state.points;
        return;
      }
      const delta = state.points - prevPoints;
      prevPoints = state.points;
      if (delta <= 0) return;

      const now = performance.now();
      let source: Point | null = null;

      if (now - pendingPomodoroAt < 1600) {
        source =
          centerOfSelector('[data-mf-coin-source="pomodoro"]') ??
          centerOfSelector('[data-mf-coin-source="focus-chip"]');
      }
      if (!source) {
        pruneClicks(now);
        const click = recentClicks.shift();
        if (click) source = { x: click.x, y: click.y };
      }
      if (!source) {
        source = centerOfSelector('[data-mf-coin-source="focus-chip"]') ?? {
          x: window.innerWidth / 2,
          y: window.innerHeight * 0.64,
        };
      }

      spawnFlyingCoins(layer, source, delta, state.currencyEmoji);
    };

    const onToasts = () => {
      for (const toast of getToasts()) {
        if (seenToastIds.has(toast.id)) continue;
        seenToastIds.add(toast.id);
        if (toast.amount > 0 && /early/i.test(toast.label)) {
          announceCompanionBoost("early");
        }
      }
    };

    const onClickCapture = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;

      const checkbox = target.closest(".mf-check-box");
      const burstTarget = target.closest('[data-mf-burst="check"]');
      const finishButton = target.closest('[aria-label="Finish timer and complete"]');
      const dayButton = target.closest("button[aria-pressed]");
      let burstEl: Element | null = null;

      if (checkbox) {
        const preChecked =
          checkbox.classList.contains("is-checked") ||
          checkbox.getAttribute("aria-checked") === "true";
        if (!preChecked) {
          burstEl = checkbox;
          const rect = checkbox.getBoundingClientRect();
          recentClicks.push({
            x: event.clientX || rect.left + rect.width / 2,
            y: event.clientY || rect.top + rect.height / 2,
            t: performance.now(),
          });
        }
      } else if (burstTarget) {
        burstEl = burstTarget;
        const rect = burstTarget.getBoundingClientRect();
        recentClicks.push({
          x: event.clientX || rect.left + rect.width / 2,
          y: event.clientY || rect.top + rect.height / 2,
          t: performance.now(),
        });
      } else if (finishButton) {
        const rect = finishButton.getBoundingClientRect();
        recentClicks.push({
          x: event.clientX || rect.left + rect.width / 2,
          y: event.clientY || rect.top + rect.height / 2,
          t: performance.now(),
        });
      } else if (dayButton && dayButton.getAttribute("aria-pressed") === "false") {
        const rect = dayButton.getBoundingClientRect();
        recentClicks.push({
          x: event.clientX || rect.left + rect.width / 2,
          y: event.clientY || rect.top + rect.height / 2,
          t: performance.now(),
        });
      }

      if (burstEl) {
        const rect = burstEl.getBoundingClientRect();
        spawnCompletionBurst(layer, {
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        });
      }
    };

    window.addEventListener(POMODORO_REWARD_EVENT, onPomodoroReward);
    window.addEventListener(BONUS_ROLL_EVENT, onBonusRoll);
    window.addEventListener("click", onClickCapture, true);
    const unsubGamification = subscribeGamification(onGamification);
    const unsubToasts = subscribeToasts(onToasts);

    return () => {
      window.removeEventListener(POMODORO_REWARD_EVENT, onPomodoroReward);
      window.removeEventListener(BONUS_ROLL_EVENT, onBonusRoll);
      window.removeEventListener("click", onClickCapture, true);
      unsubGamification();
      unsubToasts();
    };
  }, []);

  return (
    <>
      <div ref={layerRef} className="mf-fx-layer" aria-hidden="true" />
      {bonusRoll && (
        <BonusSlotRoll
          key={bonusRoll.id}
          amount={bonusRoll.amount}
          onDone={() => setBonusRoll(null)}
        />
      )}
    </>
  );
}


export const AutomotiveFXLayer = memo(AutomotiveFXLayerImpl);
