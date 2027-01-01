"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  avatarSpriteSrc,
  clearAvatarSession,
  ensureAvatarRealtime,
  getAvatarEventDurationMs,
  isAnimatedAvatarPose,
  pickDuoStudyPose,
  setAvatarIdentity,
  subscribeAvatarEvents,
  type AvatarEvent,
  type DuoAvatarPose,
} from "@/lib/avatarEvents";
import {
  getActiveSharedChallenge,
  subscribeActiveSharedChallenge,
  type ActiveSharedChallengeSnapshot,
} from "@/lib/activeSharedChallenge";
import { useLiteMotion, usePageVisible } from "@/lib/motionPerf";
import { isPrivatePairEmail } from "@/lib/privatePairConfig";
import { useAuthUser } from "@/lib/useAuthUser";

const PRELOAD_SRCS = [
  "/avatars/mina/run.png",
  "/avatars/mina/walk.png",
  "/avatars/mina/idle.png",
  "/avatars/mina/celebrate.png",
  "/avatars/mina/thumbs_up.png",
  "/avatars/mina/heart.png",
  "/avatars/mina/think.png",
  "/avatars/mina/jump_celebrate.png",
  "/avatars/mina/point.png",
  "/avatars/mina/study_laptop.png",
  "/avatars/clara/run.png",
  "/avatars/clara/celebrate.png",
  "/avatars/clara/thumbs_up.png",
  "/avatars/clara/heart.png",
  "/avatars/clara/wave.png",
  "/avatars/clara/think.png",
  "/avatars/clara/angry.png",
  "/avatars/clara/study_laptop.png",
  "/avatars/duo/study_engineering.png",
  "/avatars/duo/reading.png",
  "/avatars/duo/build_robot.png",
  "/avatars/duo/trophy.png",
  "/avatars/duo/high_five.png",
  "/avatars/duo/birthday.png",
  "/avatars/duo/coffee.webp",
  "/avatars/duo/cry.webp",
];

type AmbientVariant =
  | { kind: "duo"; pose: DuoAvatarPose; key: string }
  | { kind: "pair"; key: string };

const AMBIENT_VARIANTS: AmbientVariant[] = [
  { kind: "duo", pose: "reading", key: "duo-reading" },
  { kind: "duo", pose: "study_engineering", key: "duo-engineering" },
  { kind: "duo", pose: "build_robot", key: "duo-build-robot" },
  { kind: "pair", key: "solo-laptops" },
];

const AMBIENT_ROTATE_MS = 75_000;
const AMBIENT_CROSSFADE_MS = 720;

type AmbientView = {
  sessionId: string;
  index: number;
  previous: number | null;
  transitionKey: number;
};

function AmbientSlide({
  variant,
  phase,
}: {
  variant: AmbientVariant;
  phase: "in" | "out" | "steady";
}) {
  const slideClass =
    phase === "steady" ? "" : ` mf-avatar-ambient-slide--${phase}`;
  return (
    <div className={`mf-avatar-ambient-slide${slideClass}`}>
      {variant.kind === "duo" ? (
        <img
          className="mf-avatar-sprite mf-avatar-ambient-img mf-avatar-ambient-img--duo"
          src={avatarSpriteSrc("duo", variant.pose)}
          alt=""
          draggable={false}
          decoding="async"
        />
      ) : (
        <div className="mf-avatar-ambient-pair">
          <img
            className="mf-avatar-sprite mf-avatar-ambient-img mf-avatar-ambient-img--solo"
            src="/avatars/mina/study_laptop.png"
            alt=""
            draggable={false}
            decoding="async"
          />
          <img
            className="mf-avatar-sprite mf-avatar-ambient-img mf-avatar-ambient-img--solo"
            src="/avatars/clara/study_laptop.png"
            alt=""
            draggable={false}
            decoding="async"
          />
        </div>
      )}
    </div>
  );
}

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
  const pageVisible = usePageVisible();
  const liteMotion = useLiteMotion();
  const [active, setActive] = useState<AvatarEvent | null>(null);
  const [sharedSession, setSharedSession] =
    useState<ActiveSharedChallengeSnapshot | null>(() => getActiveSharedChallenge());
  const [ambientSession, setAmbientSession] = useState<{
    id: string;
    endsAt: number | null;
  } | null>(null);
  const [ambientView, setAmbientView] = useState<AmbientView | null>(null);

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
      clearAvatarSession();
      resetOverlay();
      return;
    }
    setAvatarIdentity(uid, email);
    ensureAvatarRealtime(uid, email);
    const unsubscribe = subscribeAvatarEvents(pushEvent);
    preloadAvatarSprites();
    return () => {
      unsubscribe();
    };
  }, [allowed, email, pushEvent, ready, resetOverlay, uid]);

  useEffect(() => {
    const sync = () => setSharedSession(getActiveSharedChallenge());
    sync();
    return subscribeActiveSharedChallenge(sync);
  }, []);

  useEffect(() => {
    if (!allowed || !sharedSession?.id) {
      setAmbientSession(null);
      return;
    }
    const parsedEndsAt = sharedSession.endsAt ? Date.parse(sharedSession.endsAt) : NaN;
    const endsAt = Number.isFinite(parsedEndsAt) ? parsedEndsAt : null;
    const now = Date.now();
    if (endsAt !== null && endsAt <= now) {
      setAmbientSession(null);
      return;
    }
    const sessionId = sharedSession.id;
    setAmbientSession((prev) =>
      prev && prev.id === sessionId && prev.endsAt === endsAt
        ? prev
        : { id: sessionId, endsAt }
    );
    if (endsAt === null) return;
    const timeout = window.setTimeout(() => {
      setAmbientSession((prev) => (prev && prev.id === sessionId ? null : prev));
    }, endsAt - now + 250);
    return () => window.clearTimeout(timeout);
  }, [allowed, sharedSession]);

  const ambientSessionId = ambientSession?.id ?? null;
  const activeAmbientView =
    ambientView && ambientView.sessionId === ambientSessionId ? ambientView : null;
  const activeAmbientIndex = activeAmbientView?.index ?? null;

  useEffect(() => {
    if (!allowed || !ambientSessionId) {
      setAmbientView(null);
      return;
    }
    const preferred = pickDuoStudyPose(ambientSessionId);
    const startIndex = Math.max(
      0,
      AMBIENT_VARIANTS.findIndex(
        (variant) => variant.kind === "duo" && variant.pose === preferred
      )
    );
    setAmbientView({
      sessionId: ambientSessionId,
      index: startIndex,
      previous: null,
      transitionKey: 0,
    });
  }, [allowed, ambientSessionId]);

  useEffect(() => {
    if (!allowed || !ambientSessionId || activeAmbientIndex === null || !pageVisible) return;
    const timer = window.setTimeout(() => {
      setAmbientView((prev) => {
        if (!prev || prev.sessionId !== ambientSessionId) return prev;
        return {
          sessionId: prev.sessionId,
          index: (prev.index + 1) % AMBIENT_VARIANTS.length,
          previous: prev.index,
          transitionKey: prev.transitionKey + 1,
        };
      });
    }, AMBIENT_ROTATE_MS);
    return () => window.clearTimeout(timer);
  }, [allowed, ambientSessionId, activeAmbientIndex, pageVisible]);

  const transitionKey = activeAmbientView?.transitionKey ?? -1;
  const previousIndex = activeAmbientView?.previous ?? null;
  useEffect(() => {
    if (previousIndex === null || transitionKey < 0) return;
    const timer = window.setTimeout(() => {
      setAmbientView((prev) =>
        prev && prev.transitionKey === transitionKey && prev.previous !== null
          ? { ...prev, previous: null }
          : prev
      );
    }, AMBIENT_CROSSFADE_MS);
    return () => window.clearTimeout(timer);
  }, [previousIndex, transitionKey]);

  const showAmbient =
    allowed && Boolean(ambientSessionId) && activeAmbientView !== null;
  if (!allowed || (!active && !showAmbient)) return null;

  const crossfadeEnabled = !reducedMotion && !liteMotion;
  const currentVariant = activeAmbientView
    ? AMBIENT_VARIANTS[activeAmbientView.index]
    : null;
  const previousVariant =
    crossfadeEnabled && activeAmbientView && activeAmbientView.previous !== null
      ? AMBIENT_VARIANTS[activeAmbientView.previous]
      : null;

  const isDuo = active?.actor === "duo";
  let eventLayer: ReactNode = null;
  if (active) {
    const isAnimated = isAnimatedAvatarPose(active.actor, active.pose);
    const isTravel = !isDuo && (active.motion === "run" || active.motion === "walk");
    const showTravelFrame = isTravel && !reducedMotion;
    const durationMs = getAvatarEventDurationMs(active);
    const finalSrc = avatarSpriteSrc(active.actor, active.pose);
    const style = { "--mf-avatar-dur": `${durationMs}ms` } as CSSProperties;

    const layerClassName = [
      "mf-avatar-layer",
      isTravel ? "mf-avatar-layer--travel" : "mf-avatar-layer--center",
      `mf-avatar-motion--${active.motion}`,
      isDuo ? "mf-avatar-layer--duo" : "mf-avatar-layer--solo",
      active.pose === "coffee" ? "mf-avatar-layer--coffee" : "",
      isAnimated ? "mf-avatar-layer--animated" : "",
      reducedMotion ? "mf-avatar-layer--static" : "",
    ]
      .filter(Boolean)
      .join(" ");

    const travelFrameClass =
      active.actor === "clara" ? "mf-avatar-frames--clara" : "mf-avatar-frames--mina";
    const travelFrameSrc =
      active.actor === "clara"
        ? "/avatars/clara/run.png"
        : active.motion === "walk"
        ? "/avatars/mina/walk.png"
        : "/avatars/mina/run.png";

    eventLayer = (
      <div key={active.id} className={layerClassName} style={style}>
        <div className="mf-avatar-stage">
          <div className="mf-avatar-sprite-wrap">
            {showTravelFrame ? (
              <div className={`mf-avatar-frames ${travelFrameClass}`}>
                <img
                  className="mf-avatar-frame"
                  src={travelFrameSrc}
                  alt=""
                  draggable={false}
                  decoding="async"
                />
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
    );
  }

  const ambientLayerClassName = [
    "mf-avatar-layer",
    "mf-avatar-layer--ambient",
    reducedMotion ? "mf-avatar-layer--static" : "",
    pageVisible ? "" : "mf-avatar-ambient--paused",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="mf-avatar-overlay" aria-hidden="true">
      {showAmbient && !active && currentVariant ? (
        <div className={ambientLayerClassName}>
          <div className="mf-avatar-stage">
            <div className="mf-avatar-sprite-wrap mf-avatar-ambient-stack">
              {previousVariant ? (
                <AmbientSlide
                  key={`out-${previousVariant.key}-${transitionKey}`}
                  variant={previousVariant}
                  phase="out"
                />
              ) : null}
              <AmbientSlide
                key={`in-${currentVariant.key}-${transitionKey}`}
                variant={currentVariant}
                phase={transitionKey > 0 ? "in" : "steady"}
              />
            </div>
          </div>
        </div>
      ) : null}
      {eventLayer}
    </div>
  );
}
