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
  subscribeAvatarSoundSync,
  type AvatarEvent,
  type AvatarSoundSyncUpdate,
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

const AVATAR_EXIT_FADE_MS = 260;
const SOUND_MIN_DURATION_MS = 3500;
const SOUND_HARD_CAP_MS = 30_000;
const PENDING_SOUND_MAX_AGE_MS = 8_000;
const PENDING_EVENT_SOUND_MAX_AGE_MS = 30_000;

type AttachedSoundState = {
  soundId: string;
  eventId: string | null;
  startedAt: number;
  durationMs: number | null;
  finished: boolean;
  finishedAt: number | null;
  finishReason: "ended" | "error" | null;
  attachedAt: number | null;
};

type ActiveTiming = {
  event: AvatarEvent;
  startedAt: number;
  baseDurationMs: number;
  soundSyncMode: boolean;
};

function pendingSoundMatchesEvent(
  pending: AttachedSoundState,
  event: AvatarEvent
): boolean {
  const age = Date.now() - pending.startedAt;
  if (pending.eventId) {
    return pending.eventId === event.id && age <= PENDING_EVENT_SOUND_MAX_AGE_MS;
  }
  return Boolean(event.soundSync) && age <= PENDING_SOUND_MAX_AGE_MS;
}

function computeSoundSyncExitStart(
  timing: ActiveTiming,
  sound: AttachedSoundState | null,
  now: number
): number {
  const defaultExitStart =
    timing.startedAt + timing.baseDurationMs - AVATAR_EXIT_FADE_MS;
  if (!sound) return defaultExitStart;

  const metadataMs = sound.durationMs;
  if (sound.finished) {
    const finishedAt = sound.finishedAt ?? now;
    const elapsedMs = finishedAt - timing.startedAt;
    const longSound =
      (metadataMs !== null && metadataMs >= SOUND_MIN_DURATION_MS) ||
      (metadataMs === null && elapsedMs >= SOUND_MIN_DURATION_MS);
    if (!longSound) return defaultExitStart;
    return Math.max(defaultExitStart, finishedAt);
  }

  if (metadataMs !== null && metadataMs < SOUND_MIN_DURATION_MS) {
    return defaultExitStart;
  }

  const capMs =
    metadataMs !== null
      ? Math.min(metadataMs + 1000, SOUND_HARD_CAP_MS)
      : SOUND_HARD_CAP_MS;
  const safetyExitStart = sound.startedAt + capMs;
  return Math.max(defaultExitStart, safetyExitStart);
}

export default function AvatarEventOverlay() {
  const { uid, email, ready } = useAuthUser();
  const allowed = ready && Boolean(uid) && isPrivatePairEmail(email);
  const reducedMotion = usePrefersReducedMotion();
  const pageVisible = usePageVisible();
  const liteMotion = useLiteMotion();
  const [active, setActive] = useState<AvatarEvent | null>(null);
  const [exiting, setExiting] = useState(false);
  const [soundSynced, setSoundSynced] = useState(false);
  const [sharedSession, setSharedSession] =
    useState<ActiveSharedChallengeSnapshot | null>(() => getActiveSharedChallenge());
  const [ambientSession, setAmbientSession] = useState<{
    id: string;
    endsAt: number | null;
  } | null>(null);
  const [ambientView, setAmbientView] = useState<AmbientView | null>(null);

  const activeRef = useRef<AvatarEvent | null>(null);
  const activeTimingRef = useRef<ActiveTiming | null>(null);
  const soundRef = useRef<AttachedSoundState | null>(null);
  const pendingSoundRef = useRef<AttachedSoundState | null>(null);
  const pendingSoundTimerRef = useRef<number | null>(null);
  const exitTimerRef = useRef<number | null>(null);
  const exitingRef = useRef(false);
  const soundSyncedRef = useRef(false);
  const queueRef = useRef<AvatarEvent[]>([]);
  const timerRef = useRef<number | null>(null);
  const seenRef = useRef<Set<string>>(new Set());
  const startRef = useRef<(event: AvatarEvent) => void>(() => {});
  const completeRef = useRef<(eventId: string) => void>(() => {});
  const beginExitRef = useRef<(eventId: string) => void>(() => {});
  const scheduleTimerRef = useRef<() => void>(() => {});

  const clearEventTimers = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
  }, []);

  const clearPendingSound = useCallback(() => {
    if (pendingSoundTimerRef.current !== null) {
      window.clearTimeout(pendingSoundTimerRef.current);
      pendingSoundTimerRef.current = null;
    }
    pendingSoundRef.current = null;
  }, []);

  const setSyncedState = useCallback((next: boolean) => {
    if (soundSyncedRef.current === next) return;
    soundSyncedRef.current = next;
    setSoundSynced(next);
  }, []);

  const completeCurrentEvent = useCallback(
    (eventId: string) => {
      if (!activeRef.current || activeRef.current.id !== eventId) return;
      clearEventTimers();
      exitingRef.current = false;
      setExiting(false);
      setSyncedState(false);
      activeRef.current = null;
      activeTimingRef.current = null;
      soundRef.current = null;
      const next = queueRef.current.shift();
      if (next) {
        startRef.current(next);
        return;
      }
      setActive(null);
    },
    [clearEventTimers, setSyncedState]
  );
  completeRef.current = completeCurrentEvent;

  const beginExit = useCallback(
    (eventId: string) => {
      if (exitingRef.current) return;
      if (!activeRef.current || activeRef.current.id !== eventId) return;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
      exitingRef.current = true;
      setExiting(true);
      exitTimerRef.current = window.setTimeout(() => {
        exitTimerRef.current = null;
        completeRef.current(eventId);
      }, AVATAR_EXIT_FADE_MS);
    },
    []
  );
  beginExitRef.current = beginExit;

  const scheduleActiveTimer = useCallback(() => {
    if (exitingRef.current) return;
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const event = activeRef.current;
    const timing = activeTimingRef.current;
    if (!event || !timing) return;
    const now = Date.now();
    if (!timing.soundSyncMode) {
      const dueAt = timing.startedAt + timing.baseDurationMs + 100;
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        completeRef.current(event.id);
      }, Math.max(0, dueAt - now));
      return;
    }
    const exitStart = computeSoundSyncExitStart(
      timing,
      soundRef.current,
      now
    );
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      beginExitRef.current(event.id);
    }, Math.max(0, exitStart - now));
  }, []);
  scheduleTimerRef.current = scheduleActiveTimer;

  const startEvent = useCallback(
    (event: AvatarEvent) => {
      clearEventTimers();
      exitingRef.current = false;
      setExiting(false);
      const now = Date.now();
      const timing: ActiveTiming = {
        event,
        startedAt: now,
        baseDurationMs: getAvatarEventDurationMs(event),
        soundSyncMode: Boolean(event.soundSync),
      };
      activeRef.current = event;
      activeTimingRef.current = timing;
      soundRef.current = null;
      setSyncedState(timing.soundSyncMode);
      setActive(event);

      const pending = pendingSoundRef.current;
      if (pending && pendingSoundMatchesEvent(pending, event)) {
        clearPendingSound();
        soundRef.current = { ...pending, attachedAt: now };
        timing.soundSyncMode = true;
        setSyncedState(true);
      }
      scheduleTimerRef.current();
    },
    [clearEventTimers, clearPendingSound, setSyncedState]
  );
  startRef.current = startEvent;

  const resetOverlay = useCallback(() => {
    clearEventTimers();
    clearPendingSound();
    exitingRef.current = false;
    setExiting(false);
    setSyncedState(false);
    activeRef.current = null;
    activeTimingRef.current = null;
    soundRef.current = null;
    queueRef.current = [];
    seenRef.current = new Set();
    setActive(null);
  }, [clearEventTimers, clearPendingSound, setSyncedState]);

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

  const handleSoundSync = useCallback(
    (update: AvatarSoundSyncUpdate) => {
      if (!allowed) return;
      if (update.phase === "start") {
        const sound: AttachedSoundState = {
          soundId: update.soundId,
          eventId: update.eventId,
          startedAt: update.timestamp || Date.now(),
          durationMs: null,
          finished: false,
          finishedAt: null,
          finishReason: null,
          attachedAt: null,
        };
        const event = activeRef.current;
        const timing = activeTimingRef.current;
        const matchesActive = Boolean(
          event &&
            timing &&
            ((update.eventId && update.eventId === event.id) ||
              (!update.eventId && timing.soundSyncMode))
        );
        if (matchesActive && event && timing) {
          clearPendingSound();
          sound.attachedAt = Date.now();
          soundRef.current = sound;
          timing.soundSyncMode = true;
          setSyncedState(true);
          scheduleTimerRef.current();
          return;
        }
        pendingSoundRef.current = sound;
        if (pendingSoundTimerRef.current !== null) {
          window.clearTimeout(pendingSoundTimerRef.current);
        }
        const maxAge = sound.eventId
          ? PENDING_EVENT_SOUND_MAX_AGE_MS
          : PENDING_SOUND_MAX_AGE_MS;
        pendingSoundTimerRef.current = window.setTimeout(() => {
          pendingSoundTimerRef.current = null;
          if (pendingSoundRef.current?.soundId === sound.soundId) {
            pendingSoundRef.current = null;
          }
        }, maxAge);
        return;
      }

      const activeSound = soundRef.current;
      if (activeSound && activeSound.soundId === update.soundId) {
        if (update.phase === "duration") {
          if (
            typeof update.durationMs === "number" &&
            Number.isFinite(update.durationMs) &&
            update.durationMs > 0
          ) {
            activeSound.durationMs = update.durationMs;
          }
        } else {
          activeSound.finished = true;
          activeSound.finishedAt = Date.now();
          activeSound.finishReason = update.phase === "ended" ? "ended" : "error";
        }
        scheduleTimerRef.current();
        return;
      }

      const pending = pendingSoundRef.current;
      if (pending && pending.soundId === update.soundId) {
        if (update.phase === "duration") {
          if (
            typeof update.durationMs === "number" &&
            Number.isFinite(update.durationMs) &&
            update.durationMs > 0
          ) {
            pending.durationMs = update.durationMs;
          }
        } else {
          pending.finished = true;
          pending.finishedAt = Date.now();
          pending.finishReason = update.phase === "ended" ? "ended" : "error";
        }
      }
    },
    [allowed, clearPendingSound, setSyncedState]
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
    const unsubscribeSound = subscribeAvatarSoundSync(handleSoundSync);
    preloadAvatarSprites();
    return () => {
      unsubscribe();
      unsubscribeSound();
    };
  }, [allowed, email, handleSoundSync, pushEvent, ready, resetOverlay, uid]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current);
      if (pendingSoundTimerRef.current !== null) {
        window.clearTimeout(pendingSoundTimerRef.current);
      }
    };
  }, []);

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
    const isCelebrationCorner =
      isDuo &&
      (active.pose === "trophy" ||
        active.pose === "high_five" ||
        active.pose === "birthday");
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
      isCelebrationCorner ? "mf-avatar-layer--celebration-corner" : "",
      isAnimated ? "mf-avatar-layer--animated" : "",
      soundSynced && !isTravel ? "mf-avatar-layer--sound-synced" : "",
      soundSynced && !isTravel && exiting ? "mf-avatar-layer--exiting" : "",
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
