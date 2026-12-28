"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { setCompanionVisible, useGamification } from "@/lib/gamification";
import { loadState, subscribe as subscribeStudy } from "@/lib/study";
import { subscribeCompanionReactions } from "@/lib/companion";

export type PetOption = {
  id: string;
  label: string;
  emoji: string;
  gradient: string;
  ring: string;
};

export const PET_OPTIONS: PetOption[] = [
  {
    id: "puppy",
    label: "Puppy",
    emoji: "🐶",
    gradient: "from-amber-400/30 via-orange-400/15 to-transparent",
    ring: "ring-amber-400/35",
  },
  {
    id: "cat",
    label: "Cat",
    emoji: "🐱",
    gradient: "from-pink-400/30 via-fuchsia-400/15 to-transparent",
    ring: "ring-pink-400/35",
  },
  {
    id: "fox",
    label: "Fox",
    emoji: "🦊",
    gradient: "from-orange-400/30 via-red-400/15 to-transparent",
    ring: "ring-orange-400/35",
  },
  {
    id: "panda",
    label: "Panda",
    emoji: "🐼",
    gradient: "from-slate-200/25 via-slate-400/10 to-transparent",
    ring: "ring-slate-300/30",
  },
  {
    id: "robot",
    label: "Robot",
    emoji: "🤖",
    gradient: "from-cyan-400/30 via-sky-400/15 to-transparent",
    ring: "ring-cyan-400/35",
  },
  {
    id: "owl",
    label: "Owl",
    emoji: "🦉",
    gradient: "from-violet-400/30 via-purple-400/15 to-transparent",
    ring: "ring-violet-400/35",
  },
];

export function getPetOption(type: string): PetOption {
  return PET_OPTIONS.find((p) => p.id === type) ?? PET_OPTIONS[0];
}

export function PetAvatar({
  type,
  imageUrl,
  size = 48,
  className = "",
  rounded = "2xl",
  alt,
}: {
  type: string;
  imageUrl?: string | null;
  size?: number;
  className?: string;
  rounded?: "2xl" | "full";
  alt?: string;
}) {
  const pet = getPetOption(type);
  const roundedClass = rounded === "full" ? "rounded-full" : "rounded-2xl";

  if (imageUrl) {
    return (
      <span
        style={{ width: size, height: size }}
        className={`inline-flex shrink-0 overflow-hidden bg-card ring-1 ${pet.ring} ${roundedClass} ${className}`}
        role="img"
        aria-label={alt || `${pet.label} companion`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={imageUrl}
          alt={alt || `${pet.label} companion`}
          draggable={false}
          className="h-full w-full object-cover"
        />
      </span>
    );
  }

  return (
    <span
      style={{ width: size, height: size }}
      className={`inline-flex shrink-0 items-center justify-center bg-gradient-to-br ring-1 ${pet.gradient} ${pet.ring} ${roundedClass} ${className}`}
      aria-label={alt || pet.label}
      role="img"
    >
      <span
        style={{ fontSize: Math.round(size * 0.56), lineHeight: 1 }}
        className="select-none drop-shadow-sm"
      >
        {pet.emoji}
      </span>
    </span>
  );
}

const POS_KEY = "minaflow.companion.pos.v1";

const PET_MESSAGES = [
  "Good job, let's focus!",
  "Woof! Keep going!",
  "You've got this! 💪",
  "One step at a time ✨",
  "Hydrate & stretch! 💧",
  "Proud of your progress 🌟",
  "Small wins add up 🔥",
  "Breathe. You're doing great!",
];

const CELEBRATE_MESSAGES = [
  "Yay! You did it! 🎉",
  "Woohoo! So proud of you! ✨",
  "High paw! Great work! 🐾",
  "That's the spirit! Keep going! 🔥",
];

type Particle = {
  id: number;
  emoji: string;
  left: number;
  drift: number;
  rot: number;
  delay: number;
};

type DragState = {
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  moved: boolean;
};

type CompanionPosition = { x: number; y: number };

function clampCompanionPosition(x: number, y: number): CompanionPosition {
  if (typeof window === "undefined") return { x: 0, y: 0 };
  const baseBottom = window.innerWidth >= 768 ? 24 : 84;
  const maxX = Math.min(
    Math.max(0, window.innerWidth - 100),
    Math.max(0, window.innerWidth - 268)
  );
  const maxY = Math.max(0, window.innerHeight - baseBottom - 64 - 150);
  return {
    x: Math.max(0, Math.min(Number.isFinite(x) ? x : 0, maxX)),
    y: Math.max(0, Math.min(Number.isFinite(y) ? y : 0, maxY)),
  };
}

export default function FloatingCompanion() {
  const state = useGamification();
  const [bounceKey, setBounceKey] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [particles, setParticles] = useState<Particle[]>([]);
  const [focusing, setFocusing] = useState(false);
  const [pos, setPos] = useState<CompanionPosition>({ x: 0, y: 0 });

  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const particleTimers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const particleSeq = useRef(0);
  const posRef = useRef<CompanionPosition>({ x: 0, y: 0 });
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);

  const showReaction = useCallback(
    (nextMessage: string, emojis: string[], count = 6) => {
      setBounceKey((k) => k + 1);
      setMessage(nextMessage);
      if (hideTimer.current) clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(() => setMessage(null), 4200);

      const batch: Particle[] = Array.from({ length: count }, () => ({
        id: ++particleSeq.current,
        emoji: emojis[Math.floor(Math.random() * emojis.length)],
        left: 50 + (Math.random() * 44 - 22),
        drift: Math.random() * 44 - 22,
        rot: Math.random() * 70 - 35,
        delay: Math.random() * 140,
      }));
      setParticles((prev) => [...prev.slice(-12), ...batch]);
      const ids = new Set(batch.map((p) => p.id));
      const timer = setTimeout(() => {
        setParticles((prev) => prev.filter((p) => !ids.has(p.id)));
        particleTimers.current.delete(timer);
      }, 1250);
      particleTimers.current.add(timer);
    },
    []
  );

  useEffect(() => {
    const timers = particleTimers.current;
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  useEffect(() => {
    let active = true;
    const syncFocus = () => {
      if (!active) return;
      try {
        const timer = loadState().timer;
        setFocusing(
          timer.status === "running" &&
            timer.mode === "focus" &&
            typeof timer.endsAt === "number" &&
            timer.endsAt > Date.now()
        );
      } catch {
        setFocusing(false);
      }
    };
    syncFocus();
    const unsub = subscribeStudy(syncFocus);
    const id = window.setInterval(syncFocus, 1500);
    const onVisibility = () => {
      if (document.visibilityState === "visible") syncFocus();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      unsub();
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => {
    return subscribeCompanionReactions((detail) => {
      const next =
        detail.message?.trim() ||
        CELEBRATE_MESSAGES[Math.floor(Math.random() * CELEBRATE_MESSAGES.length)];
      showReaction(next, ["🎉", "✨", "🐾", "❤️"], 8);
    });
  }, [showReaction]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(POS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<CompanionPosition>;
      const x = Number(parsed.x);
      const y = Number(parsed.y);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        const next = clampCompanionPosition(x, y);
        posRef.current = next;
        setPos(next);
      }
    } catch {
      /* localStorage unavailable or corrupt */
    }
  }, []);

  useEffect(() => {
    const onResize = () => {
      const next = clampCompanionPosition(posRef.current.x, posRef.current.y);
      posRef.current = next;
      setPos(next);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  if (!state.loaded || !state.companionVisible) return null;

  const pet = getPetOption(state.petType);
  const petName = state.petName?.trim() || pet.label;

  function handleTap() {
    const next = PET_MESSAGES[Math.floor(Math.random() * PET_MESSAGES.length)];
    showReaction(next, ["❤️", "🐾", "✨"], 6);
  }

  function handlePetClick() {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    handleTap();
  }

  function handleHide(e: React.MouseEvent) {
    e.stopPropagation();
    setMessage(null);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    setCompanionVisible(false);
  }

  function handlePointerDown(e: ReactPointerEvent<HTMLButtonElement>) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: posRef.current.x,
      originY: posRef.current.y,
      moved: false,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* pointer capture unsupported */
    }
  }

  function handlePointerMove(e: ReactPointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 6) return;
    drag.moved = true;
    const next = clampCompanionPosition(drag.originX - dx, drag.originY - dy);
    posRef.current = next;
    setPos(next);
  }

  function handlePointerEnd(e: ReactPointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* pointer capture unsupported */
    }
    dragRef.current = null;
    if (drag.moved) {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 100);
      try {
        window.localStorage.setItem(POS_KEY, JSON.stringify(posRef.current));
      } catch {
        /* localStorage unavailable */
      }
    }
  }

  function handlePointerCancel() {
    dragRef.current = null;
  }

  return (
    <div
      className="pointer-events-none fixed bottom-[5.25rem] right-3 z-30 md:bottom-6 md:right-6"
      style={{ transform: `translate3d(-${pos.x}px, -${pos.y}px, 0)` }}
    >
      <div className="flex flex-col items-end gap-2">
        {message && (
          <div className="mf-pet-pop pointer-events-auto flex max-w-[15rem] items-start gap-2 rounded-2xl rounded-br-md border border-accent/30 bg-card/95 px-3 py-2 text-xs leading-relaxed text-slate-100 shadow-cardHover backdrop-blur-md">
            <span className="min-w-0">
              <span className="mr-1 font-semibold text-accentLight">{petName}:</span>
              {message}
            </span>
            <button
              type="button"
              onClick={handleHide}
              className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-mute transition hover:bg-white/5 hover:text-white"
            >
              Hide
            </button>
          </div>
        )}

        {focusing && (
          <div className="mf-pet-pop pointer-events-none inline-flex items-center gap-1.5 rounded-full border border-accent/45 bg-card/95 px-2.5 py-1 text-[10px] font-medium text-accentLight shadow-glow backdrop-blur-md">
            <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
            Focusing...
          </div>
        )}

        <div className="relative h-16 w-16">
          <div className="mf-pet-float relative h-16 w-16">
            <span
              aria-hidden="true"
              className="mf-pet-aura pointer-events-none absolute -inset-2 rounded-full bg-accent/25 blur-md"
            />
            <span
              aria-hidden="true"
              className={`mf-pet-ring pointer-events-none absolute -inset-0.5 rounded-full border-2 ${
                focusing ? "border-accent/80" : "border-accent/45"
              }`}
            />
            <button
              type="button"
              onClick={handlePetClick}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerEnd}
              onPointerCancel={handlePointerCancel}
              aria-label={`${petName} companion. Tap for a message or drag to move.`}
              title={
                focusing
                  ? `${petName} · Focusing...`
                  : `${petName} · tap for a message, drag to move`
              }
              className={`pointer-events-auto relative flex h-16 w-16 touch-none select-none items-center justify-center rounded-full border bg-card/95 p-0 shadow-cardHover backdrop-blur-md transition-colors hover:border-accent/70 active:scale-95 ${
                focusing
                  ? "mf-pet-focus-ring border-accent/80"
                  : state.petImageUrl
                  ? "mf-pet-photo-glow border-accent/45"
                  : "border-accent/35"
              }`}
            >
              <span
                key={bounceKey}
                className={bounceKey > 0 ? "mf-pet-bounce inline-flex" : "inline-flex"}
              >
                <span className="mf-pet-breathe inline-flex">
                  <PetAvatar
                    type={state.petType}
                    imageUrl={state.petImageUrl}
                    size={56}
                    rounded="full"
                    alt={petName}
                  />
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={handleHide}
              aria-label="Hide companion"
              title="Hide companion"
              className="pointer-events-auto absolute -right-1 -top-1 z-20 flex h-5 w-5 items-center justify-center rounded-full border border-white/15 bg-bg/90 text-[11px] leading-none text-mute shadow backdrop-blur transition hover:border-bad/40 hover:text-white"
            >
              −
            </button>
          </div>

          {particles.length > 0 && (
            <div className="pointer-events-none absolute inset-0 z-10" aria-hidden="true">
              {particles.map((particle) => (
                <span
                  key={particle.id}
                  className="mf-pet-particle absolute bottom-2 text-xs"
                  style={
                    {
                      left: `${particle.left}%`,
                      "--mf-drift": `${particle.drift}px`,
                      "--mf-rot": `${particle.rot}deg`,
                      animationDelay: `${particle.delay}ms`,
                    } as CSSProperties
                  }
                >
                  {particle.emoji}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
