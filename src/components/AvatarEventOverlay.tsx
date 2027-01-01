"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import {
  avatarSpriteSrc,
  connectAvatarRealtime,
  getAvatarEventDurationMs,
  setAvatarIdentity,
  subscribeAvatarEvents,
  type AvatarEvent,
} from "@/lib/avatarEvents";
import { isPrivatePairEmail } from "@/lib/privatePairConfig";
import { useAuthUser } from "@/lib/useAuthUser";

const MINA_RUN_FRAMES = [
  "/avatars/mina/run_1.png",
  "/avatars/mina/run_2.png",
  "/avatars/mina/run_3.png",
] as const;

const MINA_WALK_FRAMES = [
  "/avatars/mina/walk_1.png",
  "/avatars/mina/walk_2.png",
  "/avatars/mina/walk_3.png",
  "/avatars/mina/walk_4.png",
] as const;

const PRELOAD_SRCS = [
  "/avatars/mina/run_1.png",
  "/avatars/mina/run_2.png",
  "/avatars/mina/run_3.png",
  "/avatars/mina/walk_1.png",
  "/avatars/mina/walk_2.png",
  "/avatars/mina/walk_3.png",
  "/avatars/mina/walk_4.png",
  "/avatars/mina/celebrate.png",
  "/avatars/mina/thumbs_up.png",
  "/avatars/mina/heart.png",
  "/avatars/mina/wave.png",
  "/avatars/mina/think.png",
  "/avatars/clara/run.png",
  "/avatars/clara/celebrate.png",
  "/avatars/clara/thumbs_up.png",
  "/avatars/clara/heart.png",
  "/avatars/clara/wave.png",
  "/avatars/clara/think.png",
  "/avatars/clara/angry.png",
  "/avatars/duo/study_engineering.png",
  "/avatars/duo/reading.png",
  "/avatars/duo/trophy.png",
  "/avatars/duo/high_five.png",
  "/avatars/duo/birthday.png",
  "/avatars/duo/coffee.png",
];

let preloadStarted = false;
const preloadedImages: HTMLImageElement[] = [];

function preloadAvatarSprites(): void {
  if (preloadStarted || typeof window === "undefined") return;
  preloadStarted = true;
  window.setTimeout(() => {
    for (const src of PRELOAD_SRCS) {
      const image = new Image();
      image.decoding = "async";
      image.src = src;
      preloadedImages.push(image);
    }
  }, 1400);
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => setReduced(query.matches);
    apply();
    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", apply);
      return () => query.removeEventListener("change", apply);
    }
    query.addListener(apply);
    return () => query.removeListener(apply);
  }, []);

  return reduced;
}

export default function AvatarEventOverlay() {
  const { uid, email, ready } = useAuthUser();
  const allowed = ready && Boolean(uid) && isPrivatePairEmail(email);
  const reducedMotion = usePrefersReducedMotion();
  const [active, setActive] = useState<AvatarEvent | null>(null);

  const activeRef = useRef<AvatarEvent | null>(null);
  const queueRef = useRef<AvatarEvent[]>([]);
  const timerRef = useRef<number | null>(null);
  const seenRef = useRef<Set<string>>(new Set());
  const startRef = useRef<(event: AvatarEvent) => void>(() => {});

  const startEvent = useCallback((event: AvatarEvent) => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    activeRef.current = event;
    setActive(event);
    const duration = getAvatarEventDurationMs(event);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      const next = queueRef.current.shift();
      if (next) {
        startRef.current(next);
        return;
      }
      activeRef.current = null;
      setActive(null);
    }, duration + 100);
  }, []);
  startRef.current = startEvent;

  const resetOverlay = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    activeRef.current = null;
    queueRef.current = [];
    seenRef.current = new Set();
    setActive(null);
  }, []);

  const pushEvent = useCallback(
    (event: AvatarEvent) => {
      if (seenRef.current.has(event.id)) return;
      seenRef.current.add(event.id);
      if (seenRef.current.size > 48) {
        seenRef.current = new Set(Array.from(seenRef.current).slice(-24));
      }
      if (!activeRef.current) {
        startEvent(event);
        return;
      }
      if (activeRef.current.id === event.id) return;
      if (queueRef.current.some((item) => item.id === event.id)) return;
      if (queueRef.current.length >= 3) queueRef.current.shift();
      queueRef.current.push(event);
    },
    [startEvent]
  );

  useEffect(() => {
    if (!ready) return;
    if (!allowed || !uid || !email) {
      setAvatarIdentity(null, null);
      resetOverlay();
      return;
    }
    setAvatarIdentity(uid, email);
    const cleanupChannel = connectAvatarRealtime(uid, email);
    const unsubscribe = subscribeAvatarEvents(pushEvent);
    preloadAvatarSprites();
    return () => {
      unsubscribe();
      cleanupChannel();
      setAvatarIdentity(null, null);
      resetOverlay();
    };
  }, [allowed, email, pushEvent, ready, resetOverlay, uid]);

  if (!allowed || !active) return null;

  const isDuo = active.actor === "duo";
  const isTravel = !isDuo && (active.motion === "run" || active.motion === "walk");
  const showFrames = isTravel && !reducedMotion;
  const durationMs = getAvatarEventDurationMs(active);
  const finalSrc = avatarSpriteSrc(active.actor, active.pose);
  const style = { "--mf-avatar-dur": `${durationMs}ms` } as CSSProperties;

  const layerClassName = [
    "mf-avatar-layer",
    isTravel ? "mf-avatar-layer--travel" : "mf-avatar-layer--center",
    `mf-avatar-motion--${active.motion}`,
    isDuo ? "mf-avatar-layer--duo" : "mf-avatar-layer--solo",
    reducedMotion ? "mf-avatar-layer--static" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const framesVariant = !showFrames
    ? ""
    : active.actor === "clara"
    ? "mf-avatar-frames--clara"
    : active.motion === "walk"
    ? "mf-avatar-frames--4"
    : "mf-avatar-frames--3";

  const frameSources: readonly string[] = !showFrames
    ? []
    : active.actor === "clara"
    ? ["/avatars/clara/run.png"]
    : active.motion === "walk"
    ? MINA_WALK_FRAMES
    : MINA_RUN_FRAMES;

  return (
    <div className="mf-avatar-overlay" aria-hidden="true">
      <div key={active.id} className={layerClassName} style={style}>
        <div className="mf-avatar-stage">
          {active.caption ? <div className="mf-avatar-caption">{active.caption}</div> : null}
          <div className="mf-avatar-sprite-wrap">
            {showFrames ? (
              <div className={`mf-avatar-frames ${framesVariant}`}>
                {frameSources.map((src) => (
                  <img
                    key={src}
                    className="mf-avatar-frame"
                    src={src}
                    alt=""
                    draggable={false}
                    decoding="async"
                  />
                ))}
              </div>
            ) : null}
            <img
              className={`mf-avatar-sprite mf-avatar-final${isDuo ? " mf-avatar-sprite--duo" : ""}`}
              src={finalSrc}
              alt=""
              draggable={false}
              decoding="async"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
