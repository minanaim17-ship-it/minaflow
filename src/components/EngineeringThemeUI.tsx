"use client";

import { memo, useEffect, useId, useRef, useState } from "react";
import { COMPANION_REACT_EVENT } from "@/lib/companion";
import { useAutomotiveState } from "@/components/AutomotiveFX";
import { BatteryLedBar } from "@/components/MechSuite";
import { useInViewMotion } from "@/lib/motionPerf";

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

function polar(cx: number, cy: number, radius: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: cx + Math.cos(rad) * radius, y: cy + Math.sin(rad) * radius };
}

function arcPath(cx: number, cy: number, radius: number, startAngle: number, endAngle: number) {
  const start = polar(cx, cy, radius, startAngle);
  const end = polar(cx, cy, radius, endAngle);
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 1 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function EngineeringGaugeImpl({
  value,
  caption = "DAILY LOAD",
  compact = false,
}: {
  value: number;
  caption?: string;
  compact?: boolean;
}) {
  const percent = clampPercent(value);
  const rawId = useId();
  const gradientId = `mf-gauge-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const cx = 110;
  const cy = 98;
  const radius = 76;
  const needleAngle = -120 + (percent / 100) * 240;
  const ticks = Array.from({ length: 13 }, (_, index) => {
    const angle = 150 + index * 20;
    const major = index % 3 === 0;
    const outer = polar(cx, cy, radius - 1, angle);
    const inner = polar(cx, cy, radius - (major ? 12 : 7), angle);
    return { angle, major, outer, inner, label: index % 3 === 0 ? Math.round((index / 12) * 100) : null };
  });

  return (
    <div
      className="mf-eng-gauge"
      role="img"
      aria-label={`${caption}: ${Math.round(percent)} percent`}
    >
      <svg viewBox="0 0 220 152" aria-hidden="true">
        <defs>
          <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" className="mf-eng-grad-start" />
            <stop offset="62%" className="mf-eng-grad-mid" />
            <stop offset="100%" className="mf-eng-grad-end" />
          </linearGradient>
        </defs>
        <path d={arcPath(cx, cy, radius, 150, 390)} className="mf-eng-gauge-bezel" />
        <path d={arcPath(cx, cy, radius - 6, 150, 390)} className="mf-eng-gauge-track" />
        <path
          d={arcPath(cx, cy, radius - 6, 150, 390)}
          className="mf-eng-gauge-progress"
          pathLength={100}
          strokeDasharray="100"
          strokeDashoffset={100 - percent}
          stroke={`url(#${gradientId})`}
        />
        {ticks.map((tick) => (
          <g key={tick.angle}>
            <line
              x1={tick.outer.x}
              y1={tick.outer.y}
              x2={tick.inner.x}
              y2={tick.inner.y}
              className={tick.major ? "mf-eng-gauge-tick-major" : "mf-eng-gauge-tick"}
            />
            {!compact && tick.label !== null && (
              <text
                x={polar(cx, cy, radius - 22, tick.angle).x}
                y={polar(cx, cy, radius - 22, tick.angle).y}
                className="mf-eng-gauge-label"
              >
                {tick.label}
              </text>
            )}
          </g>
        ))}
        <g className="mf-eng-gauge-needle" style={{ transform: `rotate(${needleAngle}deg)` }}>
          <line className="mf-eng-gauge-needle-tail" x1={cx} y1={cy} x2={cx} y2={cy + 14} />
          <line className="mf-eng-gauge-needle-line" x1={cx} y1={cy + 4} x2={cx} y2={cy - radius + 14} />
        </g>
        <circle className="mf-eng-gauge-hub" cx={cx} cy={cy} r={6.5} />
        <circle className="mf-eng-gauge-hub-core" cx={cx} cy={cy} r={2.5} />
      </svg>
      <div className="mf-eng-gauge-readout">
        <div className="mf-eng-gauge-value">{Math.round(percent)}%</div>
        <div className="mf-eng-gauge-caption">{caption}</div>
      </div>
    </div>
  );
}

function EngineeringMiniGaugeImpl({
  value,
  label,
  className = "",
}: {
  value: number;
  label: string;
  className?: string;
}) {
  const percent = clampPercent(value);
  const rawId = useId();
  const gradientId = `mf-mini-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const cx = 50;
  const cy = 45;
  const radius = 33;
  const needleAngle = -120 + (percent / 100) * 240;

  return (
    <div
      className={`mf-eng-mini ${className}`}
      role="img"
      aria-label={`${label}: ${Math.round(percent)} percent`}
      title={`${label}: ${Math.round(percent)}%`}
    >
      <svg viewBox="0 0 100 68" aria-hidden="true">
        <defs>
          <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" className="mf-eng-grad-start" />
            <stop offset="70%" className="mf-eng-grad-mid" />
            <stop offset="100%" className="mf-eng-grad-end" />
          </linearGradient>
        </defs>
        <path d={arcPath(cx, cy, radius, 150, 390)} className="mf-eng-mini-track" />
        <path
          d={arcPath(cx, cy, radius, 150, 390)}
          className="mf-eng-mini-progress"
          pathLength={100}
          strokeDasharray="100"
          strokeDashoffset={100 - percent}
          stroke={`url(#${gradientId})`}
        />
        <g className="mf-eng-mini-needle" style={{ transform: `rotate(${needleAngle}deg)` }}>
          <line x1={cx} y1={cy} x2={cx} y2={cy - radius + 8} />
        </g>
        <circle className="mf-eng-mini-hub" cx={cx} cy={cy} r={3} />
      </svg>
      <span className="mf-eng-mini-value">{Math.round(percent)}%</span>
    </div>
  );
}

function EngineeringDailyMeterImpl({
  done,
  total,
  remaining,
  percent,
  mascotSrc = "/themes/robotics/robot-m.png",
}: {
  done: number;
  total: number;
  remaining: number;
  percent: number;
  mascotSrc?: string;
}) {
  const clamped = clampPercent(percent);
  const automotive = useAutomotiveState();
  const previousDone = useRef(done);
  const [reacting, setReacting] = useState(false);
  const reactionTimer = useRef<number | null>(null);
  const { ref: meterRef, inView } = useInViewMotion<HTMLElement>();

  useEffect(() => {
    if (done > previousDone.current) {
      setReacting(true);
      if (reactionTimer.current) window.clearTimeout(reactionTimer.current);
      reactionTimer.current = window.setTimeout(() => setReacting(false), 1100);
    }
    previousDone.current = done;
    return () => {
      if (reactionTimer.current) window.clearTimeout(reactionTimer.current);
    };
  }, [done]);

  const baseRpm = Math.round(700 + clamped * 27);
  const rpm = automotive.redline
    ? Math.max(5600, baseRpm)
    : automotive.turbo
    ? Math.min(7200, baseRpm + 1500)
    : baseRpm;
  const chip = automotive.redline
    ? "REDLINE WARNING"
    : automotive.turbo
    ? automotive.focusStreak
      ? "SKIP BREAK STREAK"
      : "TURBO MODE"
    : clamped >= 100
    ? "PEAK OUTPUT"
    : clamped >= 50
    ? "TORQUE ONLINE"
    : clamped > 0
    ? "WARMING UP"
    : "STANDBY";
  const mascotLabel = reacting
    ? "NICE WORK!"
    : automotive.redline
    ? "WATCH LIMIT"
    : automotive.turbo
    ? "TURBO ON"
    : clamped >= 100
    ? "MISSION CLEAR"
    : "UNIT M";
  const baseNote =
    clamped >= 100
      ? "All systems clear. Every task completed today."
      : `${done} of ${total} tasks completed — ${remaining} remaining on today's schedule.`;
  const note = automotive.redline
    ? `${baseNote} Redline warning — a running task timer is nearing its deadline.`
    : automotive.turbo
    ? `${baseNote} Turbo mode engaged while your focus timer runs.`
    : baseNote;

  return (
    <section
      ref={meterRef}
      className={`card mf-eng-meter space-y-1 ${automotive.turbo ? "is-turbo" : ""} ${
        automotive.redline ? "is-redline" : ""
      } ${inView ? "" : "mf-offscreen"}`}
    >
      <div className="mf-eng-meter-head">
        <div>
          <div className="mf-eng-eyebrow">Daily Productivity Meter</div>
          <h2 className="mf-eng-meter-title">Daily Completion</h2>
        </div>
        <span className="mf-eng-status-chip">{chip}</span>
      </div>

      <BatteryLedBar done={done} total={total} percent={clamped} />

      <div className="mf-eng-meter-body">
        <div className="mf-eng-meter-gauge">
          <EngineeringGauge
            value={clamped}
            caption={
              automotive.redline
                ? "REDLINE LOAD"
                : automotive.turbo
                ? "TURBO BOOST"
                : "DAILY LOAD"
            }
          />
        </div>

        <div className="mf-eng-meter-stats">
          <div className="mf-eng-stat">
            <span>PROGRESS</span>
            <strong>
              {done}/{total}
            </strong>
          </div>
          <div className="mf-eng-stat">
            <span>ENGINE SPEED</span>
            <strong>
              {rpm} <small>RPM</small>
            </strong>
          </div>
          <div className="mf-eng-stat">
            <span>REMAINING</span>
            <strong>{remaining}</strong>
          </div>
          <p className="mf-eng-meter-note">{note}</p>
        </div>

        <div className={`mf-eng-mascot ${reacting ? "is-reacting" : ""}`}>
          <span className="mf-eng-mascot-ring" aria-hidden="true" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={mascotSrc} alt="" aria-hidden="true" draggable={false} />
          <span className="mf-eng-mascot-label">{mascotLabel}</span>
        </div>
      </div>
    </section>
  );
}

function EngineeringCarTrackImpl({
  progress,
  active,
  modeLabel,
  passKey,
}: {
  progress: number;
  active: boolean;
  modeLabel: string;
  passKey: string;
}) {
  const clamped = clampPercent(progress);
  const [passing, setPassing] = useState(false);
  const previousKey = useRef(passKey);
  const { ref: trackRef, inView } = useInViewMotion<HTMLDivElement>();

  useEffect(() => {
    if (previousKey.current === passKey) return;
    previousKey.current = passKey;
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    setPassing(true);
    const timer = window.setTimeout(() => setPassing(false), 1050);
    return () => window.clearTimeout(timer);
  }, [passKey]);

  return (
    <div
      ref={trackRef}
      className={`mf-eng-cartrack ${active ? "is-active" : ""} ${passing ? "is-passing" : ""} ${
        inView ? "" : "mf-offscreen"
      }`}
      role="img"
      aria-label={`${modeLabel} progress: ${Math.round(clamped)} percent`}
    >
      <div className="mf-eng-cartrack-meta">
        <span>{modeLabel} DRIVE</span>
        <span>{Math.round(clamped)}%</span>
      </div>
      <div className="mf-eng-cartrack-track">
        <span className="mf-eng-cartrack-rail" aria-hidden="true" />
        <span
          className="mf-eng-cartrack-fill"
          style={{ transform: `scaleX(${(clamped / 100).toFixed(3)})` }}
          aria-hidden="true"
        />
        <span
          className="mf-eng-cartrack-sprite"
          style={{ transform: `translateX(calc(${clamped.toFixed(2)}cqw - 50%))` }}
          aria-hidden="true"
        >
          <span className="mf-eng-cartrack-trail" />
          <svg viewBox="0 0 64 26">
            <path
              className="mf-car-body"
              d="M3 17.5 C3 15 5.5 13.5 9.5 13 L17 12.4 C20 9.2 24.2 7.3 29.2 7.1 L40.5 7.1 C45.5 7.3 49.8 9.6 53 12.8 L58.5 13.7 C61 14.1 62 15.6 62 17.6 L62 18.4 C62 19.2 61.4 19.8 60.6 19.8 L53.4 19.8 C52.8 17.5 50.8 15.8 48.4 15.8 C46 15.8 44 17.5 43.4 19.8 L20.6 19.8 C20 17.5 18 15.8 15.6 15.8 C13.2 15.8 11.2 17.5 10.6 19.8 L4.4 19.8 C3.6 19.8 3 19.2 3 18.4 Z"
            />
            <path className="mf-car-window" d="M21 11.4 L24.6 8.7 L34.4 8.7 L38 11.4 Z" />
            <circle className="mf-car-wheel" cx="15.6" cy="19.8" r="3.3" />
            <circle className="mf-car-hub" cx="15.6" cy="19.8" r="1.2" />
            <circle className="mf-car-wheel" cx="48.4" cy="19.8" r="3.3" />
            <circle className="mf-car-hub" cx="48.4" cy="19.8" r="1.2" />
          </svg>
        </span>
      </div>
    </div>
  );
}

const SINE_WAVE =
  "M0 12 C 12 8 20 6 32 11 S 52 16 64 10 S 86 4 98 12 S 118 17 132 9 S 154 8 168 13 S 190 15 204 8 S 226 6 240 12 S 262 17 276 10 S 298 5 312 12 S 334 16 348 9 S 370 7 384 12 S 406 17 420 10 S 442 4 456 12 S 478 16 492 9 S 514 7 528 12 S 550 16 564 10 S 582 6 600 12";

const PWM_WAVE = (() => {
  const cycles = 12;
  const duties = [0.42, 0.58, 0.34, 0.52, 0.46, 0.62];
  const width = 600 / cycles;
  let d = "M0 16";
  for (let i = 0; i < cycles; i++) {
    const start = i * width;
    const highEnd = start + duties[i % duties.length] * width;
    const end = start + width;
    d += ` H${highEnd.toFixed(1)} V4 H${end.toFixed(1)} V16`;
  }
  return d;
})();

function PitTelemetryImpl({
  active,
  progress,
  mode = "focus",
}: {
  active: boolean;
  progress: number;
  mode?: string;
}) {
  const clamped = clampPercent(progress);
  const isBreak = mode !== "focus";
  const warm = !isBreak && clamped >= 65;
  const redline = !isBreak && clamped >= 85;
  const wave = isBreak ? SINE_WAVE : PWM_WAVE;
  const { ref: telemetryRef, inView } = useInViewMotion<HTMLDivElement>();
  return (
    <div
      ref={telemetryRef}
      className={`mf-pit-telemetry !mt-0 ${isBreak ? "is-sine" : "is-pwm"} ${
        active ? "is-active" : ""
      } ${warm ? "is-warm" : ""} ${redline ? "is-redline" : ""} ${
        inView ? "" : "mf-offscreen"
      }`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 600 20" preserveAspectRatio="none">
        <g className="mf-telemetry-flow">
          <path d={wave} />
          <path d={wave} transform="translate(600 0)" />
        </g>
      </svg>
    </div>
  );
}

function EngineeringReactionOverlayImpl({
  mascotSrc = "/themes/robotics/robot-m.png",
}: {
  mascotSrc?: string;
}) {
  const [reaction, setReaction] = useState<{ id: number; label: string } | null>(null);
  const timeoutRef = useRef<number | null>(null);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail;
      const message = String(detail?.message ?? "");
      if (!/complete|done|finished/i.test(message)) return;
      const label = /subtask/i.test(message)
        ? "SUBTASK COMPLETE"
        : /habit/i.test(message)
        ? "HABIT COMPLETE"
        : /focus/i.test(message)
        ? "FOCUS COMPLETE"
        : "TASK COMPLETE";
      setReaction({ id: Date.now(), label });
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
      timeoutRef.current = window.setTimeout(() => setReaction(null), 1900);
    };
    window.addEventListener(COMPANION_REACT_EVENT, handler);
    return () => {
      window.removeEventListener(COMPANION_REACT_EVENT, handler);
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    };
  }, []);

  if (!reaction) return null;

  return (
    <div
      key={reaction.id}
      className="mf-eng-reaction"
      role="status"
      aria-live="polite"
      onAnimationEnd={() => setReaction(null)}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={mascotSrc} alt="" aria-hidden="true" draggable={false} />
      <div>
        <span>UNIT M</span>
        <strong>{reaction.label}</strong>
      </div>
    </div>
  );
}


export const EngineeringGauge = memo(EngineeringGaugeImpl);
export const EngineeringMiniGauge = memo(EngineeringMiniGaugeImpl);
export const EngineeringDailyMeter = memo(EngineeringDailyMeterImpl);
export const EngineeringCarTrack = memo(EngineeringCarTrackImpl);
export const PitTelemetry = memo(PitTelemetryImpl);
export const EngineeringReactionOverlay = memo(EngineeringReactionOverlayImpl);
