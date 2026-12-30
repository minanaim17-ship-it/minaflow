"use client";

import { useEffect, useRef } from "react";
import { prefersReducedMotion } from "@/lib/automotiveFx";
import {
  ROBOT_ARM_EVENT,
  TASK_CREATED_FX_EVENT,
  firstTaskRect,
  taskRect,
  type FxRect,
  type RobotArmAction,
} from "@/lib/mechFx";

const ARM_SVG = `
<svg viewBox="0 0 92 118" aria-hidden="true">
  <ellipse class="mf-arm-shadow" cx="72" cy="111" rx="19" ry="5"/>
  <rect class="mf-arm-base" x="57" y="95" width="33" height="18" rx="6"/>
  <circle class="mf-arm-bolt" cx="64" cy="104" r="1.7"/>
  <circle class="mf-arm-bolt" cx="84" cy="104" r="1.7"/>
  <path class="mf-arm-link" d="M72 94 L38 54"/>
  <path class="mf-arm-link-core" d="M72 94 L38 54"/>
  <circle class="mf-arm-joint" cx="38" cy="54" r="7"/>
  <path class="mf-arm-link" d="M38 54 L58 26"/>
  <path class="mf-arm-link-core" d="M38 54 L58 26"/>
  <circle class="mf-arm-joint" cx="58" cy="26" r="5.6"/>
  <g class="mf-arm-gripper">
    <path class="mf-arm-claw" d="M58 26 L42 22 L35 32"/>
    <path class="mf-arm-claw" d="M58 26 L61 42 L50 47"/>
    <circle class="mf-arm-led" cx="72" cy="98" r="2.3"/>
  </g>
</svg>`;

const SPARK_PLUG_SVG = `
<svg viewBox="0 0 64 64" aria-hidden="true">
  <path class="mf-plug-burst" d="M28 32 L32 22 L36 31 L46 29 L39 37 L45 45 L35 42 L30 51 L28 41 L18 41 L25 34 L19 26 Z"/>
  <rect class="mf-plug-body" x="38" y="17" width="10" height="27" rx="3.5"/>
  <rect class="mf-plug-hex" x="34.5" y="39" width="17" height="7" rx="2.2"/>
  <path class="mf-plug-tip" d="M43 46 V56 L48 59"/>
  <circle class="mf-plug-core" cx="30" cy="34" r="3"/>
</svg>`;

const PRESS_SVG = `
<svg viewBox="0 0 48 52" aria-hidden="true">
  <rect class="mf-press-cyl" x="10" y="0" width="28" height="18" rx="5"/>
  <rect class="mf-press-band" x="7" y="14" width="34" height="5" rx="2"/>
  <line class="mf-press-rod" x1="24" y1="19" x2="24" y2="35"/>
  <rect class="mf-press-plate" x="5" y="34" width="38" height="7" rx="2"/>
</svg>`;

export function MechFXLayer() {
  const layerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;

    const timers = new Set<number>();
    const later = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
    };

    const spawnLaserCut = (rect: FxRect) => {
      if (prefersReducedMotion()) return;
      const el = document.createElement("div");
      el.className = "mf-laser-cut-overlay";
      el.setAttribute("aria-hidden", "true");
      el.style.left = `${rect.left}px`;
      el.style.top = `${rect.top}px`;
      el.style.width = `${rect.width}px`;
      el.style.height = `${rect.height}px`;
      el.style.setProperty("--lw", `${Math.max(0, rect.width - 6)}px`);
      el.style.setProperty("--lh", `${Math.max(0, rect.height - 6)}px`);
      el.innerHTML = `
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <rect x="1" y="1" width="98" height="98" rx="2.4" pathLength="100"/>
        </svg>
        <span class="mf-laser-dot"></span>
        <span class="mf-laser-spark mf-laser-s1"></span>
        <span class="mf-laser-spark mf-laser-s2"></span>`;
      layer.appendChild(el);
      later(() => el.remove(), 1300);
    };

    const spawnRobotArm = (rect: FxRect, action: RobotArmAction) => {
      if (prefersReducedMotion()) return;
      const armW = 88;
      const viewportW = window.innerWidth;
      const left = Math.max(4, Math.min(viewportW - armW - 4, rect.left + rect.width - armW + 18));
      const top = Math.max(-6, Math.min(window.innerHeight - 110, rect.top - 30));
      const el = document.createElement("div");
      el.className = `mf-robot-arm is-${action}`;
      el.setAttribute("aria-hidden", "true");
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
      el.style.opacity = "0";
      el.innerHTML = ARM_SVG;
      layer.appendChild(el);

      const offRight = Math.max(90, viewportW - left + 22);
      const duration = action === "sweep" ? 820 : 720;
      const sweepLeft = -Math.max(70, rect.width * 0.65);
      const frames: Keyframe[] =
        action === "sweep"
          ? [
              { transform: `translate3d(${offRight}px, 24px, 0) rotate(10deg)`, opacity: 0 },
              { transform: `translate3d(${offRight * 0.3}px, 8px, 0) rotate(4deg)`, opacity: 1, offset: 0.24 },
              { transform: "translate3d(0, 0, 0) rotate(0deg)", opacity: 1, offset: 0.42 },
              { transform: `translate3d(${sweepLeft}px, -8px, 0) rotate(-20deg)`, opacity: 1, offset: 0.74 },
              { transform: `translate3d(${sweepLeft - 46}px, -30px, 0) rotate(-44deg)`, opacity: 0 },
            ]
          : [
              { transform: `translate3d(${offRight}px, 22px, 0) rotate(9deg)`, opacity: 0 },
              { transform: "translate3d(0, 0, 0) rotate(0deg)", opacity: 1, offset: 0.4 },
              { transform: "translate3d(-11px, 4px, 0) rotate(-3deg)", opacity: 1, offset: 0.58 },
              { transform: "translate3d(-5px, 0, 0) rotate(0deg)", opacity: 1, offset: 0.74 },
              { transform: `translate3d(${offRight}px, 8px, 0) rotate(6deg)`, opacity: 0 },
            ];

      if (typeof el.animate === "function") {
        const animation = el.animate(frames, {
          duration,
          easing: "cubic-bezier(.25,.85,.3,1)",
          fill: "both",
        });
        animation.onfinish = () => el.remove();
      }
      later(() => el.remove(), duration + 140);
    };

    const spawnHydraulicStamp = (rect: FxRect) => {
      if (prefersReducedMotion()) return;
      const el = document.createElement("div");
      el.className = "mf-hydraulic-stamp";
      el.setAttribute("aria-hidden", "true");
      const cx = Math.min(window.innerWidth - 46, Math.max(46, rect.left + rect.width / 2));
      const cy = Math.min(window.innerHeight - 30, Math.max(38, rect.top + Math.min(rect.height / 2, 46)));
      el.style.left = `${cx}px`;
      el.style.top = `${cy}px`;
      el.innerHTML = `
        <span class="mf-stamp-press">${PRESS_SVG}</span>
        <span class="mf-stamp-badge">DONE</span>
        <span class="mf-stamp-ring"></span>`;
      layer.appendChild(el);
      later(() => el.remove(), 1100);
    };

    const spawnSparkPlug = (rect: FxRect) => {
      if (prefersReducedMotion()) return;
      const el = document.createElement("span");
      el.className = "mf-spark-plug";
      el.setAttribute("aria-hidden", "true");
      const x = Math.min(window.innerWidth - 16, Math.max(16, rect.left + rect.width - 10));
      const y = Math.min(window.innerHeight - 16, Math.max(16, rect.top + rect.height / 2));
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.innerHTML = SPARK_PLUG_SVG;
      layer.appendChild(el);
      later(() => el.remove(), 720);
    };

    const shakeCard = (card: Element) => {
      if (prefersReducedMotion()) return;
      const node = card as HTMLElement;
      if (typeof node.animate !== "function") return;
      node.animate(
        [
          { transform: "translate3d(0,0,0) rotate(0deg)" },
          { transform: "translate3d(1.6px,-1px,0) rotate(0.28deg)" },
          { transform: "translate3d(-1.2px,1px,0) rotate(-0.22deg)" },
          { transform: "translate3d(0,0,0) rotate(0deg)" },
        ],
        { duration: 190, easing: "ease-out" }
      );
    };

    const onTaskCreated = (event: Event) => {
      const detail = (event as CustomEvent<{ taskId?: string }>).detail;
      const taskId = detail?.taskId;
      let attempts = 0;
      const findAndFire = () => {
        const rect = taskId ? taskRect(taskId) : firstTaskRect();
        if (!rect) {
          if (attempts < 40) {
            attempts += 1;
            later(findAndFire, 42);
          }
          return;
        }
        spawnLaserCut(rect);
        later(() => spawnRobotArm(rect, "place"), 110);
      };
      window.requestAnimationFrame(findAndFire);
    };

    const onRobotArm = (event: Event) => {
      const detail = (event as CustomEvent<{ action?: RobotArmAction; rect?: FxRect | null }>).detail;
      const action: RobotArmAction = detail?.action === "sweep" ? "sweep" : "place";
      const rect = detail?.rect ?? firstTaskRect();
      if (rect) spawnRobotArm(rect, action);
    };

    const onClickCapture = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;

      const ignite = target.closest("[data-mf-ignite-start]");
      if (ignite && !ignite.hasAttribute("disabled") && ignite.getAttribute("aria-disabled") !== "true") {
        spawnSparkPlug(ignite.getBoundingClientRect());
        const card =
          target.closest("[data-mf-timer-card]") ??
          target.closest("[data-mf-stamp]") ??
          target.closest(".card");
        if (card) shakeCard(card);
      }

      const checkbox = target.closest(".mf-check-box");
      const finish = target.closest('[aria-label="Finish timer and complete"]');
      let stampTarget: Element | null = null;
      if (checkbox) {
        const preChecked =
          checkbox.classList.contains("is-checked") ||
          checkbox.getAttribute("aria-checked") === "true";
        if (!preChecked) stampTarget = checkbox.closest("[data-mf-stamp]");
      } else if (finish) {
        stampTarget = finish.closest("[data-mf-stamp]");
      }
      if (stampTarget) spawnHydraulicStamp(stampTarget.getBoundingClientRect());
    };

    window.addEventListener(TASK_CREATED_FX_EVENT, onTaskCreated);
    window.addEventListener(ROBOT_ARM_EVENT, onRobotArm);
    window.addEventListener("click", onClickCapture, true);

    return () => {
      window.removeEventListener(TASK_CREATED_FX_EVENT, onTaskCreated);
      window.removeEventListener(ROBOT_ARM_EVENT, onRobotArm);
      window.removeEventListener("click", onClickCapture, true);
      timers.forEach((id) => window.clearTimeout(id));
      timers.clear();
      layer.replaceChildren();
    };
  }, []);

  return <div ref={layerRef} className="mf-mech-fx-layer" aria-hidden="true" />;
}
