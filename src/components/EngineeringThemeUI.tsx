"use client";

import { useEffect, useId, useRef, useState } from "react";
import { COMPANION_REACT_EVENT } from "@/lib/companion";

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

export function EngineeringGauge({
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

export function EngineeringMiniGauge({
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

export function EngineeringDailyMeter({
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
  const previousDone = useRef(done);
  const [reacting, setReacting] = useState(false);
  const reactionTimer = useRef<number | null>(null);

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

  const rpm = Math.round(700 + clamped * 27);
  const chip =
    clamped >= 100
      ? "PEAK OUTPUT"
      : clamped >= 50
      ? "TORQUE ONLINE"
      : clamped > 0
      ? "WARMING UP"
      : "STANDBY";
  const mascotLabel = reacting ? "NICE WORK!" : clamped >= 100 ? "MISSION CLEAR" : "UNIT M";
  const note =
    clamped >= 100
      ? "All systems clear. Every task completed today."
      : `${done} of ${total} tasks completed — ${remaining} remaining on today's schedule.`;

  return (
    <section className="card mf-eng-meter space-y-1">
      <div className="mf-eng-meter-head">
        <div>
          <div className="mf-eng-eyebrow">Daily Productivity Meter</div>
          <h2 className="mf-eng-meter-title">Daily Completion</h2>
        </div>
        <span className="mf-eng-status-chip">{chip}</span>
      </div>

      <div className="mf-eng-meter-body">
        <div className="mf-eng-meter-gauge">
          <EngineeringGauge value={clamped} caption="DAILY LOAD" />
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

export function EngineeringReactionOverlay({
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
