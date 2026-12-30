"use client";

import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { prefersReducedMotion } from "@/lib/automotiveFx";
import { useInViewMotion, useLiteMotion, usePageVisible } from "@/lib/motionPerf";
import { BrandMark } from "@/components/PairBrand";

// ─── Gear Mesh Loader ────────────────────────────────────────────────────────

function GearShape({
  teeth,
  radius,
  toothHeight,
}: {
  teeth: number;
  radius: number;
  toothHeight: number;
}) {
  return (
    <>
      {Array.from({ length: teeth }).map((_, i) => (
        <rect
          key={i}
          x={-3.2}
          y={-radius - toothHeight + 1}
          width={6.4}
          height={toothHeight + 2}
          rx={1.1}
          transform={`rotate(${(360 / teeth) * i})`}
        />
      ))}
      <circle r={radius} />
      <circle className="mf-gear-hub" r={radius * 0.34} />
    </>
  );
}

function GearLoaderImpl({
  size = 36,
  label,
  className = "",
}: {
  size?: number;
  label?: string;
  className?: string;
}) {
  return (
    <span
      className={`mf-gear-loader ${className}`}
      style={{ width: size, height: (size * 40) / 64 }}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <svg viewBox="0 0 64 40" aria-hidden="true">
        <g transform="translate(23 25)">
          <g className="mf-gear-spin mf-gear-big">
            <GearShape teeth={10} radius={11.5} toothHeight={3.2} />
          </g>
        </g>
        <g transform="translate(44 15)">
          <g className="mf-gear-spin mf-gear-small">
            <GearShape teeth={7} radius={7.1} toothHeight={2.4} />
          </g>
        </g>
      </svg>
    </span>
  );
}

// ─── Segmented Battery LED Progress ──────────────────────────────────────────

const BATTERY_SEGMENTS = 12;

function BatteryLedBarImpl({
  done,
  total,
  percent,
}: {
  done: number;
  total: number;
  percent: number;
}) {
  const safePercent = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
  const lit = safePercent <= 0 ? 0 : Math.max(1, Math.round((safePercent / 100) * BATTERY_SEGMENTS));
  const previousLit = useRef(lit);
  const [pulse, setPulse] = useState<number | null>(null);
  const { ref: rootRef, inView } = useInViewMotion<HTMLDivElement>();

  useEffect(() => {
    if (lit > previousLit.current) {
      setPulse(lit - 1);
      previousLit.current = lit;
      const timer = window.setTimeout(() => setPulse(null), 720);
      return () => window.clearTimeout(timer);
    }
    previousLit.current = lit;
    setPulse(null);
  }, [lit]);

  return (
    <div
      ref={rootRef}
      className={`mf-battery ${inView ? "" : "mf-offscreen"}`}
      role="img"
      aria-label={`Daily progress battery: ${Math.round(safePercent)} percent, ${done} of ${total} tasks complete`}
    >
      <div className="mf-battery-head" aria-hidden="true">
        <span className="mf-battery-label">LITHIUM CELL // DAILY CHARGE</span>
        <span className="mf-battery-value">
          {Math.round(safePercent)}% <small>{done}/{total}</small>
        </span>
      </div>
      <div className="mf-battery-shell" aria-hidden="true">
        <div className="mf-battery-cells">
          {Array.from({ length: BATTERY_SEGMENTS }).map((_, i) => {
            const tone = i < 4 ? "low" : i < 8 ? "mid" : "high";
            return (
              <span
                key={i}
                className={`mf-battery-cell is-${tone} ${i < lit ? "is-lit" : ""} ${
                  pulse === i ? "is-pulse" : ""
                }`}
              />
            );
          })}
        </div>
        <span className="mf-battery-cap" />
      </div>
    </div>
  );
}

// ─── Turbo Spool-Down Indicator ──────────────────────────────────────────────

function TurboSpoolImpl({
  running,
  mode,
}: {
  running: boolean;
  mode: string;
}) {
  const rotorRef = useRef<SVGGElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  const valueRef = useRef<HTMLSpanElement>(null);
  const psiRef = useRef<HTMLSpanElement>(null);
  const levelRef = useRef(0);
  const angleRef = useRef(0);
  const { ref: rootRef, inView } = useInViewMotion<HTMLDivElement>();
  const pageVisible = usePageVisible();
  const liteMotion = useLiteMotion();

  const target = running ? (mode === "focus" ? 1 : 0.58) : 0;

  useEffect(() => {
    const paint = () => {
      const level = levelRef.current;
      if (rotorRef.current) {
        rotorRef.current.style.transform = `rotate(${angleRef.current.toFixed(1)}deg)`;
      }
      if (barRef.current) {
        barRef.current.style.transform = `scaleX(${Math.max(0.001, level).toFixed(3)})`;
      }
      if (valueRef.current) {
        valueRef.current.textContent = `${(level * 1.8).toFixed(2)} BAR`;
      }
      if (psiRef.current) {
        psiRef.current.textContent = `${Math.round(level * 1.8 * 14.5038)} PSI`;
      }
    };

    if (prefersReducedMotion() || liteMotion) {
      levelRef.current = target;
      angleRef.current = 0;
      paint();
      return;
    }

    if (!inView || !pageVisible) return;

    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.064, Math.max(0.001, (now - last) / 1000));
      last = now;
      const current = levelRef.current;
      const rate = target > current ? 3.2 : 1.55;
      let next = current + (target - current) * (1 - Math.exp(-dt * rate));
      if (target === 0 && next < 0.003) next = 0;
      levelRef.current = next;
      angleRef.current = (angleRef.current + next * 760 * dt) % 360;
      paint();
      if (target === 0 && next === 0) return;
      frame = window.requestAnimationFrame(tick);
    };

    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [target, inView, pageVisible, liteMotion]);

  return (
    <div
      ref={rootRef}
      className={`mf-turbo-spool ${running ? "is-running" : ""} ${
        running && mode === "focus" ? "is-boost" : ""
      } ${inView ? "" : "mf-offscreen"}`}
      aria-hidden="true"
    >
      <span className="mf-turbo-icon">
        <svg viewBox="0 0 44 44">
          <circle className="mf-turbo-housing" cx="22" cy="22" r="19" />
          <circle className="mf-turbo-ring" cx="22" cy="22" r="15.5" />
          <g transform="translate(22 22)">
            <g ref={rotorRef} className="mf-turbo-rotor">
              {Array.from({ length: 7 }).map((_, i) => (
                <path
                  key={i}
                  d="M0 -3.2 C 6 -4 11.5 -8.5 10.8 -13.8 C 6.2 -10.6 3 -8 0 -7.6 Z"
                  transform={`rotate(${(360 / 7) * i})`}
                />
              ))}
              <circle className="mf-turbo-hub" r="3.1" />
            </g>
          </g>
        </svg>
      </span>
      <span className="mf-turbo-body">
        <span className="mf-turbo-top">
          <span className="mf-turbo-label">TURBO SPOOL</span>
          <span className="mf-turbo-state">
            {running ? (mode === "focus" ? "BOOST" : "CRUISE") : "IDLE"}
          </span>
        </span>
        <span className="mf-turbo-bar">
          <span ref={barRef} className="mf-turbo-fill" />
        </span>
        <span className="mf-turbo-read">
          <span ref={valueRef} className="mf-turbo-value">0.00 BAR</span>
          <span ref={psiRef} className="mf-turbo-psi">0 PSI</span>
        </span>
      </span>
    </div>
  );
}

// ─── Safety Flip Cover ───────────────────────────────────────────────────────

function SafetyFlipButtonImpl({
  children,
  onConfirm,
  ariaLabel,
  title,
  coverLabel,
  disabled = false,
  fullWidth = false,
  actionClassName = "",
  className = "",
}: {
  children: ReactNode;
  onConfirm: () => void;
  ariaLabel?: string;
  title?: string;
  coverLabel?: string;
  disabled?: boolean;
  fullWidth?: boolean;
  actionClassName?: string;
  className?: string;
}) {
  const [armed, setArmed] = useState(false);
  const closeTimer = useRef<number | null>(null);

  const clearTimer = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };

  useEffect(() => clearTimer, []);

  useEffect(() => {
    if (disabled) {
      clearTimer();
      setArmed(false);
    }
  }, [disabled]);

  const arm = () => {
    clearTimer();
    setArmed(true);
    closeTimer.current = window.setTimeout(() => {
      setArmed(false);
      closeTimer.current = null;
    }, 3000);
  };

  const disarm = () => {
    clearTimer();
    setArmed(false);
  };

  const handleAction = () => {
    if (disabled) return;
    if (!armed) {
      arm();
      return;
    }
    disarm();
    onConfirm();
  };

  const handleCover = () => {
    if (disabled) return;
    if (armed) {
      disarm();
      return;
    }
    arm();
  };

  return (
    <span
      className={`mf-safety ${armed ? "is-armed" : ""} ${fullWidth ? "is-full" : ""} ${className}`}
    >
      <button
        type="button"
        className={`mf-safety-action ${actionClassName}`}
        disabled={disabled}
        onClick={handleAction}
        aria-label={ariaLabel}
        title={armed ? title ?? "Tap again to confirm" : title}
      >
        {children}
      </button>
      <button
        type="button"
        className="mf-safety-cover"
        onClick={handleCover}
        disabled={disabled}
        tabIndex={armed ? -1 : 0}
        aria-label={armed ? "Close safety cover" : coverLabel ?? "Open safety cover"}
        aria-expanded={armed}
      >
        <span className="mf-safety-cover-label" aria-hidden="true">
          {armed ? "ARMED" : "SAFE"}
        </span>
      </button>
    </span>
  );
}

// ─── Engine Temp Gauge + Steam ───────────────────────────────────────────────

function EngineTempGaugeImpl({
  overdue = false,
  ratio = 1.05,
  className = "",
}: {
  overdue?: boolean;
  ratio?: number;
  className?: string;
}) {
  const { ref: rootRef, inView } = useInViewMotion<HTMLSpanElement>();
  const temp = overdue ? 120 : Math.min(120, Math.round(84 + Math.max(0, ratio - 1) * 52));
  const needle = overdue ? 48 : Math.min(48, -28 + Math.max(0, ratio - 1) * 88);
  const label = overdue
    ? "Engine temperature: overdue, hot"
    : `Engine temperature: overtime, ${temp} degrees`;

  return (
    <span
      ref={rootRef}
      className={`mf-temp-gauge ${overdue ? "is-overdue" : ""} ${inView ? "" : "mf-offscreen"} ${className}`}
      role="img"
      aria-label={label}
      title={overdue ? "Overdue — engine hot" : "Overtime — engine hot"}
    >
      <span className="mf-temp-steam" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <svg viewBox="0 0 34 30" aria-hidden="true">
        <path className="mf-temp-arc" d="M5.5 22.5 A 12.5 12.5 0 1 1 28.5 22.5" />
        <path className="mf-temp-hot" d="M19.8 8.1 A 12.5 12.5 0 0 1 28.5 20.2" />
        <g className="mf-temp-needle" transform={`rotate(${needle} 17 20)`}>
          <line x1="17" y1="20" x2="17" y2="10.5" />
        </g>
        <circle className="mf-temp-hub" cx="17" cy="20" r="2.4" />
      </svg>
      <span className="mf-temp-tag" aria-hidden="true">{temp}°</span>
    </span>
  );
}

// ─── Conveyor Belt + Laser Sensor ────────────────────────────────────────────

function ConveyorStripImpl({
  done = false,
  className = "",
}: {
  done?: boolean;
  className?: string;
}) {
  const { ref: rootRef, inView } = useInViewMotion<HTMLSpanElement>();
  return (
    <span
      ref={rootRef}
      className={`mf-conveyor ${done ? "is-done" : ""} ${inView ? "" : "mf-offscreen"} ${className}`}
      aria-hidden="true"
    >
      <span className="mf-conveyor-track">
        <span className="mf-conveyor-belt" />
      </span>
      <span className="mf-conveyor-sensor">
        <span className="mf-conveyor-beam" />
      </span>
    </span>
  );
}

// ─── 4-Stroke Engine Intro (once per session) ────────────────────────────────

const INTRO_STORAGE_KEY = "minaflow.engine-intro-seen.v1";
const INTRO_PHASES = ["Intake", "Compression", "Spark", "Exhaust"];

function EngineIntroImpl({ isClara = false }: { isClara?: boolean }) {
  const [visible, setVisible] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(INTRO_STORAGE_KEY)) return;
      sessionStorage.setItem(INTRO_STORAGE_KEY, "1");
    } catch {
      return;
    }
    if (prefersReducedMotion()) return;
    setVisible(true);
  }, []);

  useEffect(() => {
    if (!visible) return;
    const phaseTimers = [1, 2, 3].map((p) =>
      window.setTimeout(() => setPhase(p), p * 270)
    );
    const fadeTimer = window.setTimeout(() => setLeaving(true), 1180);
    const doneTimer = window.setTimeout(() => setVisible(false), 1360);
    return () => {
      phaseTimers.forEach((t) => window.clearTimeout(t));
      window.clearTimeout(fadeTimer);
      window.clearTimeout(doneTimer);
    };
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === "Enter" || event.key === " ") {
        setLeaving(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible]);

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setVisible(false), 190);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  if (!visible) return null;

  const skip = () => setLeaving(true);

  return (
    <div
      className={`mf-engine-intro ${leaving ? "is-leaving" : ""}`}
      role="dialog"
      aria-modal="false"
      aria-label="Four-stroke engine intro"
      onClick={skip}
    >
      <div className={`mf-intro-card ${isClara ? "has-welcome" : ""}`}>
        <div className="mf-intro-head">
          <div className="mf-intro-brand">
            <BrandMark size="intro" pairOnly />
            <span className="mf-intro-eyebrow">MINAFLOW // 4-STROKE POWERTRAIN</span>
          </div>
          <button
            type="button"
            className="mf-intro-skip"
            onClick={(e) => {
              e.stopPropagation();
              skip();
            }}
          >
            Skip intro
          </button>
        </div>

        {isClara && (
          <div className="mf-intro-welcome">
            <span className="mf-intro-queen-plate">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/assets/clara-engineering-queen.png"
                alt="Engineering Queen sticker"
                draggable={false}
                decoding="async"
                className="mf-intro-queen-img"
              />
            </span>
            <span className="mf-intro-welcome-label">Welcome</span>
          </div>
        )}

        <svg className="mf-intro-svg" viewBox="0 0 280 152" aria-hidden="true">
          <defs>
            <linearGradient id="mf-intro-cyl" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="var(--mf-surface)" />
              <stop offset="50%" stopColor="var(--mf-card)" />
              <stop offset="100%" stopColor="var(--mf-surface)" />
            </linearGradient>
            <radialGradient id="mf-intro-burn" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--mf-warn)" stopOpacity="0.95" />
              <stop offset="100%" stopColor="var(--mf-warn)" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* cylinder walls + head */}
          <rect className="mf-intro-wall" x="72" y="24" width="136" height="98" rx="10" fill="url(#mf-intro-cyl)" />
          <path className="mf-intro-head-metal" d="M62 28 Q62 16 76 16 H204 Q218 16 218 28 V38 H62 Z" />

          {/* valves + ports */}
          <path className="mf-intro-port" d="M62 32 H92 V46 H62 Z" />
          <path className="mf-intro-port" d="M188 32 H218 V46 H188 Z" />
          <g className="mf-intro-valve-intake">
            <line x1="96" y1="24" x2="96" y2="54" />
            <path d="M88 54 H104" />
          </g>
          <g className="mf-intro-valve-exhaust">
            <line x1="184" y1="24" x2="184" y2="54" />
            <path d="M176 54 H192" />
          </g>

          {/* spark plug */}
          <g className="mf-intro-plug">
            <rect x="135" y="8" width="10" height="22" rx="3" />
            <path d="M140 30 V40 L146 44" />
          </g>

          {/* combustion flash */}
          <circle className="mf-intro-burn" cx="140" cy="62" r="38" fill="url(#mf-intro-burn)" />
          <path className="mf-intro-spark" d="M140 42 L145 56 L158 58 L147 66 L150 80 L140 70 L130 80 L133 66 L122 58 L135 56 Z" />

          {/* piston + rod */}
          <g className="mf-intro-piston">
            <rect x="114" y="42" width="52" height="28" rx="5" />
            <line className="mf-intro-ring" x1="120" y1="49" x2="160" y2="49" />
            <line className="mf-intro-ring" x1="120" y1="55" x2="160" y2="55" />
            <circle className="mf-intro-wrist" cx="140" cy="72" r="5" />
            <path className="mf-intro-rod" d="M140 72 V112" />
          </g>

          {/* crankshaft */}
          <circle className="mf-intro-crank" cx="140" cy="126" r="13" />
          <circle className="mf-intro-crank-hub" cx="140" cy="126" r="5" />
          <path className="mf-intro-crank-arm" d="M140 126 L150 116" />
        </svg>

        <div className="mf-intro-phases" aria-hidden="true">
          {INTRO_PHASES.map((label, i) => (
            <span
              key={label}
              className={`mf-intro-phase ${phase === i ? "is-active" : ""} ${
                phase > i ? "is-done" : ""
              }`}
            >
              <i>{i + 1}</i>
              {label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}


export const GearLoader = memo(GearLoaderImpl);
export const BatteryLedBar = memo(BatteryLedBarImpl);
export const TurboSpool = memo(TurboSpoolImpl);
export const SafetyFlipButton = memo(SafetyFlipButtonImpl);
export const EngineTempGauge = memo(EngineTempGaugeImpl);
export const ConveyorStrip = memo(ConveyorStripImpl);
export const EngineIntro = memo(EngineIntroImpl);
