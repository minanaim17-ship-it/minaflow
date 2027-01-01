"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  BUNDOQ_PIXEL_PET_TYPE,
  EXCLUSIVE_DOG_PET_TYPE,
  isBundoqPixelPetType,
  isExclusiveDogPetType,
  setCompanionVisible,
  useGamification,
} from "@/lib/gamification";
import { loadState, subscribe as subscribeStudy } from "@/lib/study";
import { subscribeCompanionReactions } from "@/lib/companion";
import { COMPANION_BOOST_EVENT } from "@/lib/automotiveFx";
import { playPetClickSound } from "@/lib/petSound";
import { useLiteMotion } from "@/lib/motionPerf";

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

export const MY_DOG_PET_ID = EXCLUSIVE_DOG_PET_TYPE;

export const DOG_POSE_URLS = {
  walking: "/pet/walk.png",
  idle: "/pet/idle.png",
  sleeping: "/pet/sleep.png",
  happy: "/pet/jump.png",
} as const;

export type DogPose = keyof typeof DOG_POSE_URLS;

export const MY_DOG_OPTION: PetOption = {
  id: MY_DOG_PET_ID,
  label: "بندق",
  emoji: "🐶",
  gradient: "from-amber-400/30 via-orange-400/15 to-transparent",
  ring: "ring-amber-400/35",
};

export function isMyDogPet(type: string): boolean {
  return isExclusiveDogPetType(type);
}

export const BUNDOQ_PIXEL_PET_ID = BUNDOQ_PIXEL_PET_TYPE;
export const BUNDOQ_PIXEL_SHEET_URL = "/pet/bundoq-pixel-sheet.png";
export const BUNDOQ_PIXEL_PLAY_SHEET_URL = "/pet/bundoq-pixel-play.png";

type PixelPlayAction = "fetch" | "treat" | "pet" | "belly";

const PIXEL_PLAY: Record<
  PixelPlayAction,
  {
    duration: number;
    position: string;
    stateClass: string;
    messages: string[];
    emojis: string[];
    happiness: number;
  }
> = {
  fetch: {
    duration: 2600,
    position: "0% 0%",
    stateClass: "mf-pet-fetching",
    messages: ["Fetch! 🎾", "Got it! Bringing it back! 🎾"],
    emojis: ["🎾", "✨"],
    happiness: 10,
  },
  treat: {
    duration: 2500,
    position: "33.333% 0%",
    stateClass: "mf-pet-treating",
    messages: ["Yum yum! 🦴", "Best treat ever! 🦴"],
    emojis: ["🦴", "❤️"],
    happiness: 12,
  },
  pet: {
    duration: 1900,
    position: "66.666% 0%",
    stateClass: "mf-pet-petting",
    messages: ["Aww, that's the spot! 🥰", "More pats please! 💕"],
    emojis: ["❤️", "💕"],
    happiness: 8,
  },
  belly: {
    duration: 2500,
    position: "100% 0%",
    stateClass: "mf-pet-belly",
    messages: ["Belly rubs! ✨", "Hehe, that tickles! 🐾"],
    emojis: ["✨", "💛", "❤️"],
    happiness: 15,
  },
};

const PIXEL_PLAY_OPTIONS: {
  id: PixelPlayAction;
  emoji: string;
  label: string;
  title: string;
}[] = [
  { id: "fetch", emoji: "🎾", label: "Fetch", title: "Play fetch" },
  { id: "treat", emoji: "🦴", label: "Treat", title: "Give a treat" },
  { id: "pet", emoji: "✋", label: "Pet", title: "Pet بندق 🥺" },
  {
    id: "belly",
    emoji: "🐾",
    label: "Belly Rub",
    title: "Belly Rub · دلع / هزر معاه",
  },
];

const PIXEL_HAPPINESS_KEY = "mf_bundoq_pixel_happiness";

export const BUNDOQ_PIXEL_OPTION: PetOption = {
  id: BUNDOQ_PIXEL_PET_ID,
  label: "بندق 🥺",
  emoji: "🥺",
  gradient: "from-sky-400/30 via-blue-400/15 to-transparent",
  ring: "ring-sky-400/35",
};

export function isBundoqPixelPet(type: string): boolean {
  return isBundoqPixelPetType(type);
}

export function getPetOption(type: string): PetOption {
  if (isMyDogPet(type)) return MY_DOG_OPTION;
  if (isBundoqPixelPet(type)) return BUNDOQ_PIXEL_OPTION;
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
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
        />
      </span>
    );
  }

  if (isBundoqPixelPet(type)) {
    return (
      <span
        style={{ width: size, height: size }}
        className={`inline-flex shrink-0 items-center justify-center overflow-hidden ${className}`}
        role="img"
        aria-label={alt || `${pet.label} companion`}
      >
        <span
          className="mf-pet-pixel-sprite"
          style={{
            width: Math.round((size * 8) / 9),
            height: size,
            backgroundPosition: "0% 0%",
          }}
        />
      </span>
    );
  }

  if (isMyDogPet(type)) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={DOG_POSE_URLS.idle}
        alt={alt || `${pet.label} companion`}
        draggable={false}
        loading="lazy"
        decoding="async"
        style={{ width: size, height: size }}
        className={`inline-block shrink-0 object-contain drop-shadow-[0_5px_6px_rgba(0,0,0,0.45)] ${className}`}
      />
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

const HAPPY_MS = 2000;

const CELEBRATE_MESSAGES = [
  "Yay! You did it! 🎉",
  "Woohoo! So proud of you! ✨",
  "High paw! Great work! 🐾",
  "That's the spirit! Keep going! 🔥",
];

const SHADOW = (
  <ellipse cx="56" cy="84" rx="33" ry="3.5" fill="rgba(0,0,0,0.35)" className="mf-pet-shadow" />
);

function PuppySprite() {
  return (
    <svg viewBox="0 0 110 86" className="mf-pet-svg" aria-hidden="true" focusable="false">
      {SHADOW}
      <g className="mf-pet-body-group">
        <path
          className="mf-pet-tail mf-pet-origin-br"
          d="M29 53 C18 51 11 43 9 31"
          fill="none"
          stroke="#E39A4D"
          strokeWidth="8"
          strokeLinecap="round"
        />
        <rect className="mf-pet-leg mf-pet-leg-a" x="33" y="61" width="10" height="22" rx="5" fill="#D98D42" />
        <rect className="mf-pet-leg mf-pet-leg-b" x="47" y="61" width="10" height="22" rx="5" fill="#E3A052" />
        <ellipse cx="51" cy="54" rx="30" ry="17" fill="#F2B56B" />
        <ellipse cx="64" cy="59" rx="14" ry="11" fill="#FBE3C2" />
        <rect className="mf-pet-leg mf-pet-leg-b" x="61" y="61" width="11" height="22" rx="5.5" fill="#E9A557" />
        <rect className="mf-pet-leg mf-pet-leg-a" x="74" y="61" width="11" height="22" rx="5.5" fill="#F2B56B" />
        <path d="M63 50 Q76 58 90 49" fill="none" stroke="#8B5CF6" strokeWidth="5" strokeLinecap="round" />
        <circle cx="77" cy="56" r="3.4" fill="#FACC15" />
        <g className="mf-pet-head">
          <ellipse cx="61" cy="31" rx="9" ry="17" transform="rotate(16 61 31)" fill="#C97B34" />
          <ellipse cx="95" cy="30" rx="9" ry="17" transform="rotate(-16 95 30)" fill="#C97B34" />
          <ellipse cx="78" cy="37" rx="23" ry="21" fill="#F2B56B" />
          <ellipse cx="82" cy="45" rx="15" ry="11" fill="#FBE3C2" />
          <g className="mf-pet-eye">
            <circle cx="70" cy="34" r="3.4" fill="#2A1E17" />
            <circle cx="87" cy="34" r="3.4" fill="#2A1E17" />
            <circle cx="71" cy="33" r="1.1" fill="#fff" opacity="0.9" />
            <circle cx="88" cy="33" r="1.1" fill="#fff" opacity="0.9" />
          </g>
          <ellipse cx="83" cy="41" rx="4.2" ry="3.2" fill="#2A1E17" />
          <path d="M79 48 Q83 52 87 48" fill="none" stroke="#7C3A1D" strokeWidth="2" strokeLinecap="round" />
          <path className="mf-pet-tongue" d="M81 49 Q83 58 87 50 Z" fill="#F78FA7" stroke="#E66B88" strokeWidth="1" />
        </g>
      </g>
    </svg>
  );
}

function CatSprite() {
  return (
    <svg viewBox="0 0 110 86" className="mf-pet-svg" aria-hidden="true" focusable="false">
      {SHADOW}
      <g className="mf-pet-body-group">
        <path
          className="mf-pet-tail mf-pet-origin-br"
          d="M26 54 C12 54 6 40 12 28 C16 21 23 21 25 27"
          fill="none"
          stroke="#A897EA"
          strokeWidth="7"
          strokeLinecap="round"
        />
        <rect className="mf-pet-leg mf-pet-leg-a" x="34" y="61" width="9" height="22" rx="4.5" fill="#A897EA" />
        <rect className="mf-pet-leg mf-pet-leg-b" x="47" y="61" width="9" height="22" rx="4.5" fill="#B9ABF3" />
        <ellipse cx="50" cy="55" rx="28" ry="15" fill="#C9BDF7" />
        <ellipse cx="61" cy="59" rx="12" ry="9" fill="#F1ECFF" />
        <rect className="mf-pet-leg mf-pet-leg-b" x="60" y="61" width="9.5" height="22" rx="4.7" fill="#B9ABF3" />
        <rect className="mf-pet-leg mf-pet-leg-a" x="73" y="61" width="9.5" height="22" rx="4.7" fill="#C9BDF7" />
        <g className="mf-pet-head">
          <path d="M61 26 L58 9 L73 20 Z" fill="#C9BDF7" />
          <path d="M62 23 L60 13 L69 20 Z" fill="#F5A9C8" />
          <path d="M86 19 L98 8 L99 27 Z" fill="#C9BDF7" />
          <path d="M89 20 L96 13 L97 25 Z" fill="#F5A9C8" />
          <ellipse cx="78" cy="36" rx="22" ry="20" fill="#C9BDF7" />
          <ellipse cx="81" cy="43" rx="13" ry="9" fill="#F1ECFF" />
          <g className="mf-pet-eye">
            <ellipse cx="70" cy="34" rx="3.2" ry="3.6" fill="#1E1B2E" />
            <ellipse cx="86" cy="34" rx="3.2" ry="3.6" fill="#1E1B2E" />
            <circle cx="71" cy="33" r="1" fill="#fff" />
            <circle cx="87" cy="33" r="1" fill="#fff" />
          </g>
          <path d="M81 41 L84 43.5 L81 45.5 L78 43.5 Z" fill="#F472B6" />
          <path d="M78 47 Q81 50 84 47" fill="none" stroke="#6D5BA8" strokeWidth="1.8" strokeLinecap="round" />
          <path
            d="M65 43 L54 41 M65 47 L54 49 M92 43 L101 41 M92 47 L101 49"
            stroke="rgba(255,255,255,0.75)"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </g>
      </g>
    </svg>
  );
}

function FoxSprite() {
  return (
    <svg viewBox="0 0 110 86" className="mf-pet-svg" aria-hidden="true" focusable="false">
      {SHADOW}
      <g className="mf-pet-body-group">
        <path
          className="mf-pet-tail mf-pet-origin-br"
          d="M29 54 C16 58 5 48 7 32 C16 33 25 40 31 48 Z"
          fill="#FB923C"
        />
        <path d="M7 32 C13 34 19 37 23 42 C16 42 10 39 7 32 Z" fill="#FFF7ED" />
        <rect className="mf-pet-leg mf-pet-leg-a" x="34" y="61" width="10" height="22" rx="5" fill="#C2410C" />
        <rect className="mf-pet-leg mf-pet-leg-b" x="47" y="61" width="10" height="22" rx="5" fill="#D9531A" />
        <ellipse cx="51" cy="54" rx="29" ry="16" fill="#F97316" />
        <ellipse cx="64" cy="58" rx="13" ry="10" fill="#FFF7ED" />
        <rect className="mf-pet-leg mf-pet-leg-b" x="60" y="61" width="10.5" height="22" rx="5.2" fill="#EA580C" />
        <rect className="mf-pet-leg mf-pet-leg-a" x="73" y="61" width="10.5" height="22" rx="5.2" fill="#F97316" />
        <g className="mf-pet-head">
          <path d="M60 25 L58 7 L74 19 Z" fill="#F97316" />
          <path d="M61 21 L60 12 L69 18 Z" fill="#7C2D12" />
          <path d="M88 19 L99 6 L100 27 Z" fill="#F97316" />
          <path d="M90 19 L97 12 L97 24 Z" fill="#7C2D12" />
          <ellipse cx="78" cy="36" rx="22" ry="20" fill="#F97316" />
          <path d="M63 40 Q68 48 78 47 Q88 48 93 40 Q86 58 78 57 Q70 58 63 40 Z" fill="#FFF7ED" />
          <g className="mf-pet-eye">
            <circle cx="70" cy="34" r="3.2" fill="#1C1917" />
            <circle cx="86" cy="34" r="3.2" fill="#1C1917" />
            <circle cx="71" cy="33" r="1" fill="#fff" />
            <circle cx="87" cy="33" r="1" fill="#fff" />
          </g>
          <ellipse cx="80" cy="44" rx="4" ry="3" fill="#1C1917" />
          <path d="M77 50 Q80 53 83 50" fill="none" stroke="#7C2D12" strokeWidth="1.8" strokeLinecap="round" />
        </g>
      </g>
    </svg>
  );
}

function PandaSprite() {
  return (
    <svg viewBox="0 0 110 86" className="mf-pet-svg" aria-hidden="true" focusable="false">
      {SHADOW}
      <g className="mf-pet-body-group">
        <circle className="mf-pet-tail mf-pet-origin-br" cx="22" cy="52" r="6" fill="#1E293B" />
        <rect className="mf-pet-leg mf-pet-leg-a" x="32" y="61" width="11" height="22" rx="5.5" fill="#1E293B" />
        <rect className="mf-pet-leg mf-pet-leg-b" x="46" y="61" width="11" height="22" rx="5.5" fill="#334155" />
        <ellipse cx="51" cy="54" rx="30" ry="17" fill="#F8FAFC" />
        <ellipse cx="66" cy="54" rx="11" ry="16" fill="#1E293B" />
        <rect className="mf-pet-leg mf-pet-leg-b" x="60" y="61" width="11.5" height="22" rx="5.7" fill="#334155" />
        <rect className="mf-pet-leg mf-pet-leg-a" x="73" y="61" width="11.5" height="22" rx="5.7" fill="#1E293B" />
        <g className="mf-pet-head">
          <circle cx="61" cy="18" r="9" fill="#1E293B" />
          <circle cx="95" cy="18" r="9" fill="#1E293B" />
          <ellipse cx="78" cy="36" rx="23" ry="21" fill="#F8FAFC" />
          <ellipse cx="69" cy="34" rx="7" ry="9" transform="rotate(-20 69 34)" fill="#1E293B" />
          <ellipse cx="87" cy="34" rx="7" ry="9" transform="rotate(20 87 34)" fill="#1E293B" />
          <g className="mf-pet-eye">
            <circle cx="70" cy="34" r="2.4" fill="#fff" />
            <circle cx="86" cy="34" r="2.4" fill="#fff" />
            <circle cx="70.5" cy="34.3" r="1.2" fill="#0F172A" />
            <circle cx="86.5" cy="34.3" r="1.2" fill="#0F172A" />
          </g>
          <ellipse cx="79" cy="43" rx="4" ry="3" fill="#0F172A" />
          <path d="M75 49 Q79 53 83 49" fill="none" stroke="#475569" strokeWidth="1.8" strokeLinecap="round" />
        </g>
      </g>
    </svg>
  );
}

function RobotSprite() {
  return (
    <svg viewBox="0 0 110 86" className="mf-pet-svg" aria-hidden="true" focusable="false">
      {SHADOW}
      <g className="mf-pet-body-group">
        <rect className="mf-pet-leg mf-pet-leg-a" x="42" y="66" width="10" height="17" rx="4.5" fill="#64748B" />
        <rect className="mf-pet-leg mf-pet-leg-b" x="58" y="66" width="10" height="17" rx="4.5" fill="#94A3B8" />
        <rect x="23" y="48" width="10" height="19" rx="5" fill="#94A3B8" />
        <rect x="77" y="48" width="10" height="19" rx="5" fill="#94A3B8" />
        <rect x="31" y="42" width="48" height="30" rx="13" fill="#CBD5E1" />
        <rect x="43" y="50" width="24" height="13" rx="6" fill="#1E293B" />
        <circle cx="50" cy="56.5" r="2.6" fill="#A78BFA" />
        <circle cx="60" cy="56.5" r="2.6" fill="#A78BFA" />
        <g className="mf-pet-head">
          <g className="mf-pet-tail mf-pet-origin-bottom">
            <line x1="55" y1="17" x2="55" y2="8" stroke="#94A3B8" strokeWidth="3" strokeLinecap="round" />
            <circle cx="55" cy="6" r="4" fill="#A78BFA" />
          </g>
          <rect x="27" y="27" width="8" height="13" rx="4" fill="#94A3B8" />
          <rect x="75" y="27" width="8" height="13" rx="4" fill="#94A3B8" />
          <rect x="30" y="16" width="50" height="31" rx="14" fill="#E2E8F0" />
          <rect x="37" y="22" width="36" height="19" rx="8" fill="#0F172A" />
          <g className="mf-pet-eye">
            <circle cx="48" cy="31.5" r="3.1" fill="#A78BFA" />
            <circle cx="61" cy="31.5" r="3.1" fill="#A78BFA" />
            <circle cx="49" cy="30.5" r="1" fill="#E0E7FF" />
            <circle cx="62" cy="30.5" r="1" fill="#E0E7FF" />
          </g>
          <path d="M51 38 Q55 41 59 38" fill="none" stroke="#8B5CF6" strokeWidth="2" strokeLinecap="round" />
        </g>
      </g>
    </svg>
  );
}

function OwlSprite() {
  return (
    <svg viewBox="0 0 110 86" className="mf-pet-svg" aria-hidden="true" focusable="false">
      {SHADOW}
      <g className="mf-pet-body-group">
        <path
          className="mf-pet-tail mf-pet-origin-top"
          d="M46 64 L40 82 L50 78 L55 84 L60 79 L67 82 L64 64 Z"
          fill="#7C3AED"
        />
        <g className="mf-pet-leg mf-pet-leg-a">
          <path d="M47 74 L47 81 M43 82 L47 81 L51 82" stroke="#F59E0B" strokeWidth="3" strokeLinecap="round" fill="none" />
        </g>
        <g className="mf-pet-leg mf-pet-leg-b">
          <path d="M63 74 L63 81 M59 82 L63 81 L67 82" stroke="#F59E0B" strokeWidth="3" strokeLinecap="round" fill="none" />
        </g>
        <ellipse cx="55" cy="48" rx="26" ry="29" fill="#8B5CF6" />
        <ellipse cx="55" cy="55" rx="17" ry="18" fill="#EDE9FE" />
        <path d="M32 43 C21 49 19 61 28 69 C33 63 35 53 36 46 Z" fill="#7C3AED" />
        <path d="M78 43 C89 49 91 61 82 69 C77 63 75 53 74 46 Z" fill="#7C3AED" />
        <g className="mf-pet-head">
          <path d="M37 22 L38 8 L49 18 Z" fill="#7C3AED" />
          <path d="M73 22 L72 8 L61 18 Z" fill="#7C3AED" />
          <circle cx="45" cy="37" r="11" fill="#FDE68A" />
          <circle cx="65" cy="37" r="11" fill="#FDE68A" />
          <g className="mf-pet-eye">
            <circle cx="45" cy="37" r="5" fill="#1E1B2E" />
            <circle cx="65" cy="37" r="5" fill="#1E1B2E" />
            <circle cx="46.5" cy="35.5" r="1.6" fill="#fff" />
            <circle cx="66.5" cy="35.5" r="1.6" fill="#fff" />
          </g>
          <path d="M55 37 L49 45 L61 45 Z" fill="#F59E0B" />
        </g>
      </g>
    </svg>
  );
}

function PetSprite({ type }: { type: string }) {
  switch (type) {
    case "cat":
      return <CatSprite />;
    case "fox":
      return <FoxSprite />;
    case "panda":
      return <PandaSprite />;
    case "robot":
      return <RobotSprite />;
    case "owl":
      return <OwlSprite />;
    case "puppy":
    default:
      return <PuppySprite />;
  }
}

type Particle = {
  id: number;
  emoji: string;
  left: number;
  drift: number;
  rot: number;
  delay: number;
};

type RoamMode = "idle" | "walk" | "sleep";
type EdgeAlign = "left" | "center" | "right";

export default function FloatingCompanion() {
  const state = useGamification();
  const liteMotion = useLiteMotion();
  const [lowPower, setLowPower] = useState(false);
  const [mode, setMode] = useState<RoamMode>("idle");
  const [facing, setFacing] = useState<1 | -1>(1);
  const [focusing, setFocusing] = useState(false);
  const [happy, setHappy] = useState(false);
  const [happyKey, setHappyKey] = useState(0);
  const [pixelWalkFrame, setPixelWalkFrame] = useState<0 | 1>(0);
  const [pixelIdleFrame, setPixelIdleFrame] = useState<0 | 1 | 2>(0);
  const [playPose, setPlayPose] = useState<PixelPlayAction | null>(null);
  const [playKey, setPlayKey] = useState(0);
  const [playMenuOpen, setPlayMenuOpen] = useState(false);
  const [playMenuAlign, setPlayMenuAlign] = useState<EdgeAlign>("center");
  const [happiness, setHappiness] = useState(55);
  const [message, setMessage] = useState<string | null>(null);
  const [particles, setParticles] = useState<Particle[]>([]);
  const [bubbleAlign, setBubbleAlign] = useState<EdgeAlign>("center");
  const [tagAlign, setTagAlign] = useState<EdgeAlign>("center");
  const [tagFlash, setTagFlash] = useState(false);
  const [boostBadge, setBoostBadge] = useState<{ key: number; kind: "early" | "bonus" } | null>(null);
  const boostTimer = useRef<number | null>(null);

  const anchorRef = useRef<HTMLDivElement | null>(null);
  const xRef = useRef<number | null>(null);
  const facingRef = useRef<1 | -1>(1);
  const happyUntilRef = useRef(0);
  const playUntilRef = useRef(0);
  const happyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const messageTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tagTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const particleTimers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const particleSeq = useRef(0);
  const petStreakRef = useRef({ count: 0, last: 0 });

  const useCustomPhoto =
    Boolean(state.petImageUrl) && state.petDisplayMode === "photo";
  const usePoseDog = !useCustomPhoto && isMyDogPet(state.petType);
  const usePixelDog = !useCustomPhoto && isBundoqPixelPet(state.petType);
  const visualState = happy
    ? "happy"
    : focusing
    ? "sleeping"
    : mode === "walk"
    ? "walking"
    : "idle";
  const simplifyMotion = liteMotion || lowPower;

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mobile = window.matchMedia("(max-width: 768px), (pointer: coarse)");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setLowPower(mobile.matches || reduced.matches);
    sync();
    mobile.addEventListener("change", sync);
    reduced.addEventListener("change", sync);
    return () => {
      mobile.removeEventListener("change", sync);
      reduced.removeEventListener("change", sync);
    };
  }, []);

  const applyX = useCallback((nextX: number) => {
    xRef.current = nextX;
    if (anchorRef.current) {
      anchorRef.current.style.transform = `translate3d(${nextX}px, 0, 0)`;
    }
  }, []);

  const edgeAlign = useCallback((halfWidth: number): EdgeAlign => {
    if (typeof window === "undefined") return "center";
    const x = xRef.current ?? 0;
    const width =
      anchorRef.current?.offsetWidth ?? (window.innerWidth < 768 ? 82 : 112);
    const centerX = x + width / 2;
    if (centerX < halfWidth + 12) return "left";
    if (window.innerWidth - centerX < halfWidth + 12) return "right";
    return "center";
  }, []);

  const setFacingDirection = useCallback((dir: 1 | -1) => {
    facingRef.current = dir;
    setFacing(dir);
  }, []);

  const spawnParticles = useCallback((emojis: string[], count = 6) => {
    if (emojis.length === 0 || count <= 0) return;
    const batch: Particle[] = Array.from({ length: count }, () => ({
      id: ++particleSeq.current,
      emoji: emojis[Math.floor(Math.random() * emojis.length)],
      left: 50 + (Math.random() * 58 - 29),
      drift: Math.random() * 48 - 24,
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
  }, []);

  const showMessage = useCallback(
    (nextMessage: string) => {
      setMessage(nextMessage);
      if (messageTimer.current) clearTimeout(messageTimer.current);
      messageTimer.current = setTimeout(() => setMessage(null), 4200);

      setBubbleAlign(edgeAlign(122));
      setTagAlign(edgeAlign(62));
      setTagFlash(true);
      if (tagTimer.current) clearTimeout(tagTimer.current);
      tagTimer.current = setTimeout(() => setTagFlash(false), 2200);
    },
    [edgeAlign]
  );

  const showReaction = useCallback(
    (nextMessage: string, emojis: string[], count = 6) => {
      const happyDuration = usePixelDog ? 1500 : usePoseDog ? HAPPY_MS : 900;
      setHappyKey((k) => k + 1);
      setHappy(true);
      happyUntilRef.current = performance.now() + happyDuration;
      if (happyTimer.current) clearTimeout(happyTimer.current);
      happyTimer.current = setTimeout(() => setHappy(false), happyDuration);

      showMessage(nextMessage);
      spawnParticles(emojis, count);
    },
    [showMessage, spawnParticles, usePoseDog, usePixelDog]
  );

  const triggerPlay = useCallback(
    (action: PixelPlayAction) => {
      if (!usePixelDog) return;

      let next = action;
      if (action === "pet") {
        const now = performance.now();
        const streak = petStreakRef.current;
        streak.count = now - streak.last < 9000 ? streak.count + 1 : 1;
        streak.last = now;
        if (streak.count >= 3) {
          streak.count = 0;
          next = "belly";
        }
      }

      const def = PIXEL_PLAY[next];
      setHappy(false);
      happyUntilRef.current = 0;
      if (happyTimer.current) {
        clearTimeout(happyTimer.current);
        happyTimer.current = null;
      }

      setPlayPose(next);
      setPlayKey((k) => k + 1);
      setPlayMenuOpen(false);
      playUntilRef.current = performance.now() + def.duration;
      if (playTimer.current) clearTimeout(playTimer.current);
      playTimer.current = setTimeout(() => {
        setPlayPose(null);
        playUntilRef.current = 0;
      }, def.duration);

      showMessage(def.messages[Math.floor(Math.random() * def.messages.length)]);
      spawnParticles(def.emojis, 6);
      setHappiness((value) => Math.min(100, value + def.happiness));
    },
    [usePixelDog, showMessage, spawnParticles]
  );

  useEffect(() => {
    if (!state.loaded) return;
    if (usePixelDog) {
      [BUNDOQ_PIXEL_SHEET_URL, BUNDOQ_PIXEL_PLAY_SHEET_URL].forEach((src) => {
        const img = new Image();
        img.src = src;
        if (typeof img.decode === "function") void img.decode().catch(() => {});
      });
      return;
    }
    if (!usePoseDog) return;
    Object.values(DOG_POSE_URLS).forEach((src) => {
      const img = new Image();
      img.src = src;
    });
  }, [state.loaded, usePoseDog, usePixelDog]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(PIXEL_HAPPINESS_KEY);
      const parsed = raw === null ? NaN : Number(raw);
      if (Number.isFinite(parsed)) {
        setHappiness(Math.max(0, Math.min(100, Math.round(parsed))));
      }
    } catch {
      // ignore storage failures
    }
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(PIXEL_HAPPINESS_KEY, String(happiness));
    } catch {
      // ignore storage failures
    }
  }, [happiness]);

  useEffect(() => {
    if (!playPose) return;
    const def = PIXEL_PLAY[playPose];
    const id = window.setInterval(() => spawnParticles(def.emojis, 2), 620);
    return () => window.clearInterval(id);
  }, [playPose, playKey, spawnParticles]);

  useEffect(() => {
    if (!usePixelDog || !state.loaded) return;
    if (simplifyMotion || visualState !== "walking") {
      setPixelWalkFrame(0);
      return;
    }
    const id = window.setInterval(() => {
      setPixelWalkFrame((frame) => (frame === 0 ? 1 : 0));
    }, 250);
    return () => window.clearInterval(id);
  }, [usePixelDog, state.loaded, visualState, simplifyMotion]);

  useEffect(() => {
    if (!usePixelDog || !state.loaded) return;
    if (simplifyMotion || visualState !== "idle") {
      setPixelIdleFrame(0);
      return;
    }
    setPixelIdleFrame(0);
    let step = 0;
    const id = window.setInterval(() => {
      step = (step + 1) % 3;
      setPixelIdleFrame(step as 0 | 1 | 2);
    }, 3200);
    return () => window.clearInterval(id);
  }, [usePixelDog, state.loaded, visualState, simplifyMotion]);

  useEffect(() => {
    const timers = particleTimers.current;
    return () => {
      if (happyTimer.current) clearTimeout(happyTimer.current);
      if (playTimer.current) clearTimeout(playTimer.current);
      if (messageTimer.current) clearTimeout(messageTimer.current);
      if (tagTimer.current) clearTimeout(tagTimer.current);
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
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") syncFocus();
    }, 1500);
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
      showReaction(next, ["❤️", "🐾", "✨"], 9);
    });
  }, [showReaction]);

  useEffect(() => {
    const onBoost = (event: Event) => {
      const detail = (event as CustomEvent<{ kind?: string }>).detail;
      const kind = detail?.kind === "bonus" ? "bonus" : "early";
      setBoostBadge({ key: Date.now(), kind });
      if (boostTimer.current) window.clearTimeout(boostTimer.current);
      boostTimer.current = window.setTimeout(() => setBoostBadge(null), 1800);
    };
    window.addEventListener(COMPANION_BOOST_EVENT, onBoost);
    return () => {
      window.removeEventListener(COMPANION_BOOST_EVENT, onBoost);
      if (boostTimer.current) window.clearTimeout(boostTimer.current);
    };
  }, []);

  useEffect(() => {
    if (focusing) setMode("sleep");
  }, [focusing]);

  useEffect(() => {
    if (!state.loaded || !state.companionVisible || focusing) return;

    let raf = 0;
    let last = performance.now();
    let roamingMode: "walk" | "idle" = "idle";
    let targetX = 0;
    let pausedUntil = last + 900;

    const measure = () => {
      const width =
        anchorRef.current?.offsetWidth ?? (window.innerWidth < 768 ? 82 : 112);
      const min = 8;
      const max = Math.max(min, window.innerWidth - width - 8);
      return { min, max, width };
    };

    const bounds = measure();
    if (xRef.current === null) {
      xRef.current = Math.max(bounds.min, bounds.max - 18);
    }
    let currentX = Math.max(bounds.min, Math.min(xRef.current, bounds.max));
    xRef.current = currentX;
    applyX(currentX);
    setMode("idle");
    if (simplifyMotion) return;

    const pickTarget = () => {
      const b = measure();
      const span = b.max - b.min;
      if (span < 24) {
        targetX = b.max;
      } else {
        let candidate = currentX;
        const minMove = Math.min(160, span * 0.35);
        for (let i = 0; i < 10; i++) {
          candidate = b.min + Math.random() * span;
          if (Math.abs(candidate - currentX) > minMove) break;
        }
        targetX = Math.max(b.min, Math.min(b.max, candidate));
      }
      setFacingDirection(targetX >= currentX ? 1 : -1);
      setMode("walk");
    };

    const step = (now: number) => {
      const dt = Math.min(64, Math.max(0, now - last)) / 1000;
      last = now;
      if (now >= happyUntilRef.current && now >= playUntilRef.current) {
        if (roamingMode === "walk") {
          const speed = window.innerWidth < 768 ? 36 : 48;
          const move = speed * dt;
          const diff = targetX - currentX;
          if (Math.abs(diff) <= move) {
            currentX = targetX;
            xRef.current = currentX;
            applyX(currentX);
            roamingMode = "idle";
            setMode("idle");
            pausedUntil = now + 2400 + Math.random() * 2800;
          } else {
            currentX += Math.sign(diff) * move;
            xRef.current = currentX;
            applyX(currentX);
          }
        } else if (now >= pausedUntil) {
          pickTarget();
          roamingMode = "walk";
        }
      }
      raf = requestAnimationFrame(step);
    };

    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [
    state.loaded,
    state.companionVisible,
    focusing,
    useCustomPhoto,
    applyX,
    setFacingDirection,
    simplifyMotion,
  ]);

  useEffect(() => {
    if (!state.loaded) return;
    const onResize = () => {
      if (xRef.current === null) return;
      const width =
        anchorRef.current?.offsetWidth ?? (window.innerWidth < 768 ? 82 : 112);
      const max = Math.max(8, window.innerWidth - width - 8);
      const next = Math.max(8, Math.min(xRef.current, max));
      applyX(next);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [state.loaded, applyX]);

  if (!state.loaded || !state.companionVisible) return null;

  const pet = getPetOption(state.petType);
  const petName = usePixelDog
    ? BUNDOQ_PIXEL_OPTION.label
    : state.petName?.trim() || pet.label;
  const playDef = playPose ? PIXEL_PLAY[playPose] : null;
  const usePlaySheet = usePixelDog && playDef !== null;
  const pixelFramePosition =
    visualState === "happy"
      ? "33.33% 100%"
      : visualState === "sleeping"
      ? "66.66% 100%"
      : visualState === "walking"
      ? pixelWalkFrame === 0
        ? "33.333% 0%"
        : "100% 0%"
      : pixelIdleFrame === 0
      ? "0% 0%"
      : pixelIdleFrame === 1
      ? "0% 100%"
      : "100% 100%";
  const petStateClass =
    usePlaySheet && playDef ? playDef.stateClass : `mf-pet-${visualState}`;
  const spriteKey = `${useCustomPhoto ? "photo" : state.petType}-${
    usePlaySheet && playDef && playPose ? `${playPose}-${playKey}` : visualState
  }-${visualState === "happy" ? happyKey : 0}`;
  const bubblePosition =
    bubbleAlign === "left"
      ? "left-0"
      : bubbleAlign === "right"
      ? "right-0"
      : "left-0 right-0 mx-auto";
  const tagPosition =
    tagAlign === "left"
      ? "left-0"
      : tagAlign === "right"
      ? "right-0"
      : "left-1/2 -translate-x-1/2";
  const playMenuPosition =
    playMenuAlign === "left"
      ? "left-0"
      : playMenuAlign === "right"
      ? "right-0"
      : "left-1/2 -translate-x-1/2";
  const initialX =
    xRef.current ??
    (typeof window === "undefined" ? 0 : Math.max(8, window.innerWidth - 130));

  function handleTap() {
    void playPetClickSound({ allowDefault: state.petSoundDefaultAllowed });
    const next = PET_MESSAGES[Math.floor(Math.random() * PET_MESSAGES.length)];
    showReaction(next, ["❤️", "🐾", "✨"], 7);
  }

  function handleDoubleClick(e: React.MouseEvent) {
    if (!usePixelDog) return;
    e.preventDefault();
    triggerPlay("belly");
  }

  function togglePlayMenu() {
    const next = !playMenuOpen;
    if (next) setPlayMenuAlign(edgeAlign(108));
    setPlayMenuOpen(next);
  }

  function handleHide(e: React.MouseEvent) {
    e.stopPropagation();
    setMessage(null);
    setPlayMenuOpen(false);
    if (messageTimer.current) clearTimeout(messageTimer.current);
    setCompanionVisible(false);
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 h-0 overflow-visible">
      <div
        ref={anchorRef}
        className="absolute bottom-[5.25rem] left-0 will-change-transform md:bottom-0"
        style={{ transform: `translate3d(${initialX}px, 0, 0)` }}
      >
        <div className="group pointer-events-none relative flex w-fit flex-col items-center">
          {message && !playMenuOpen && (
            <div
              role="status"
              aria-live="polite"
              className={`mf-pet-pop pointer-events-none absolute bottom-full z-30 mb-9 w-max max-w-[min(15rem,calc(100vw-1.5rem))] rounded-2xl border border-accent/30 bg-card/95 px-3 py-2 text-xs leading-relaxed text-slate-100 shadow-cardHover backdrop-blur-md ${bubblePosition}`}
            >
              <span className="mr-1 font-semibold text-accentLight">{petName}:</span>
              {message}
            </div>
          )}

          {usePixelDog && playMenuOpen && (
            <div
              role="menu"
              aria-label={`Play with ${petName}`}
              className={`pointer-events-auto absolute bottom-full z-40 mb-9 w-[196px] rounded-2xl border border-sky-400/30 bg-card/95 p-2 shadow-cardHover backdrop-blur-md ${playMenuPosition}`}
            >
              <div className="flex items-center justify-between gap-2 px-1 pb-1.5">
                <span className="text-[10px] font-semibold text-slate-100">
                  Play with {petName}
                </span>
                <span
                  className="text-[10px] font-medium text-pink-300"
                  title="Happiness"
                >
                  💖 {happiness}%
                </span>
              </div>
              <div className="mb-1.5 h-1 overflow-hidden rounded-full bg-surface">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-sky-400 to-pink-400 transition-[width] duration-300"
                  style={{ width: `${happiness}%` }}
                />
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {PIXEL_PLAY_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    role="menuitem"
                    title={option.title}
                    onClick={() => triggerPlay(option.id)}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-white/10 bg-surface px-2 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-sky-400/40 hover:bg-surfaceHover hover:text-white active:scale-95"
                  >
                    <span aria-hidden="true">{option.emoji}</span>
                    <span>{option.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div
            className={`pointer-events-none absolute bottom-full z-10 mb-2 whitespace-nowrap rounded-full border border-white/10 bg-card/95 px-2 py-0.5 text-[10px] font-medium text-slate-100 shadow backdrop-blur-md transition-opacity duration-200 ${tagPosition} ${
              playMenuOpen
                ? "opacity-0"
                : tagFlash
                ? "opacity-100"
                : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
            }`}
          >
            {petName}
          </div>

          {focusing && (
            <span
              aria-hidden="true"
              className="mf-pet-focus-aura pointer-events-none absolute bottom-0 left-1/2 z-0 h-[78%] w-[135%] -translate-x-1/2 rounded-full bg-[#8B5CF6]/25 blur-xl"
            />
          )}

          {boostBadge && (
            <span
              key={boostBadge.key}
              aria-hidden="true"
              className={`mf-pet-boost-badge ${boostBadge.kind === "bonus" ? "is-bonus" : "is-early"} pointer-events-none absolute bottom-full z-30 mb-4 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wide shadow backdrop-blur-md`}
            >
              {boostBadge.kind === "bonus" ? "🏆 BONUS!" : "⚡ EARLY!"}
            </span>
          )}

          {focusing && !usePoseDog && !playPose && (
            <span
              aria-hidden="true"
              className="mf-pet-zzz pointer-events-none absolute -top-4 right-0 z-20 text-[11px] font-semibold tracking-tight text-accentLight drop-shadow"
            >
              Zzz
            </span>
          )}

          <button
            type="button"
            onClick={handleTap}
            onDoubleClick={usePixelDog ? handleDoubleClick : undefined}
            onMouseEnter={() => setTagAlign(edgeAlign(62))}
            onFocus={() => setTagAlign(edgeAlign(62))}
            aria-label={
              usePixelDog
                ? `${petName} companion. Tap to say hi, double-tap for a belly rub.`
                : `${petName} companion. Tap to say hi.`
            }
            title={
              focusing
                ? `${petName} · Focusing...`
                : usePixelDog
                ? `${petName} · tap to say hi, double-tap for a belly rub`
                : `${petName} · tap to say hi`
            }
            className={`mf-pet-button pointer-events-auto relative z-10 block cursor-pointer select-none rounded-xl border-0 bg-transparent p-0 leading-none outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-bg ${
              boostBadge ? "is-boosting" : ""
            }`}
          >
            <div className="mf-pet-facing" style={{ transform: `scaleX(${facing})` }}>
              <div
                key={spriteKey}
                className={`mf-pet-anim ${petStateClass} ${
                  useCustomPhoto ? "mf-pet-custom-anim" : ""
                } ${usePoseDog ? "mf-pet-dog-anim" : ""} ${
                  usePixelDog ? "mf-pet-pixel-anim" : ""
                }`}
              >
                {usePixelDog ? (
                  <span
                    role="img"
                    aria-label={petName}
                    className={`mf-pet-pixel-sprite ${
                      usePlaySheet ? "mf-pet-pixel-sprite-play" : ""
                    }`}
                    style={{
                      backgroundPosition: usePlaySheet && playDef
                        ? playDef.position
                        : pixelFramePosition,
                    }}
                  />
                ) : usePoseDog ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={DOG_POSE_URLS[visualState]}
                    alt={petName}
                    draggable={false}
                    decoding="async"
                    className="mf-pet-dog-pose"
                  />
                ) : useCustomPhoto ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={state.petImageUrl!}
                    alt={petName}
                    draggable={false}
                    decoding="async"
                    className="mf-pet-custom-photo h-[54px] w-[54px] rounded-2xl object-cover md:h-[78px] md:w-[78px]"
                  />
                ) : (
                  <PetSprite type={state.petType} />
                )}
              </div>
            </div>
          </button>

          {usePixelDog && (
            <button
              type="button"
              onClick={togglePlayMenu}
              aria-label={playMenuOpen ? "Close play menu" : "Open play menu"}
              aria-expanded={playMenuOpen}
              aria-haspopup="menu"
              title={`Play with ${petName}`}
              className={`pointer-events-auto absolute -left-2 -top-1 z-30 flex h-6 w-6 items-center justify-center rounded-full border border-sky-400/40 bg-bg/90 text-[13px] leading-none shadow backdrop-blur transition hover:border-sky-300/70 md:opacity-0 md:group-hover:opacity-100 md:focus:opacity-100 ${
                playMenuOpen ? "opacity-100" : "opacity-80"
              }`}
            >
              <span aria-hidden="true">🎾</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleHide}
            aria-label="Hide companion"
            title="Hide companion"
            className="pointer-events-auto absolute -right-2 -top-1 z-30 flex h-5 w-5 items-center justify-center rounded-full border border-white/15 bg-bg/90 text-[12px] leading-none text-mute opacity-80 shadow backdrop-blur transition hover:border-bad/40 hover:text-white md:opacity-0 md:group-hover:opacity-100 md:focus:opacity-100"
          >
            ×
          </button>

          {particles.length > 0 && (
            <div className="pointer-events-none absolute inset-0 z-20" aria-hidden="true">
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
