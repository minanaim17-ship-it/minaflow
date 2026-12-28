"use client";

import { useEffect, useRef, useState } from "react";
import { setCompanionVisible, useGamification } from "@/lib/gamification";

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
  size = 48,
  className = "",
}: {
  type: string;
  size?: number;
  className?: string;
}) {
  const pet = getPetOption(type);
  return (
    <span
      style={{ width: size, height: size }}
      className={`inline-flex shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br ring-1 ${pet.gradient} ${pet.ring} ${className}`}
      aria-label={pet.label}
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

const PET_MESSAGES = [
  "You've got this! 💪",
  "One step at a time ✨",
  "Hydrate & stretch! 💧",
  "Proud of your progress 🌟",
  "Focus buddy checking in!",
  "Small wins add up 🔥",
  "Breathe. You're doing great!",
];

export default function FloatingCompanion() {
  const state = useGamification();
  const [bounceKey, setBounceKey] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, []);

  if (!state.loaded || !state.companionVisible) return null;

  const pet = getPetOption(state.petType);
  const petName = state.petName?.trim() || pet.label;

  function handleTap() {
    setBounceKey((k) => k + 1);
    const next = PET_MESSAGES[Math.floor(Math.random() * PET_MESSAGES.length)];
    setMessage(next);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setMessage(null), 3600);
  }

  function handleHide(e: React.MouseEvent) {
    e.stopPropagation();
    setMessage(null);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    setCompanionVisible(false);
  }

  return (
    <div className="pointer-events-none fixed bottom-[5.25rem] right-3 z-30 flex flex-col items-end gap-2 md:bottom-6 md:right-6">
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
      <button
        type="button"
        onClick={handleTap}
        aria-label={`${petName} companion. Tap for a message.`}
        title={`${petName} · tap for a message`}
        className="pointer-events-auto relative flex h-12 w-12 items-center justify-center rounded-2xl border border-accent/25 bg-card/90 shadow-cardHover backdrop-blur-md transition hover:border-accent/50 active:scale-95"
      >
        <span key={bounceKey} className="mf-pet-bounce inline-flex">
          <PetAvatar type={state.petType} size={36} />
        </span>
      </button>
    </div>
  );
}
