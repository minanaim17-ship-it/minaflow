"use client";

import { showNoticeToast } from "@/lib/gamification";
import { supabaseBrowser } from "@/lib/supabase/client";
import {
  createAvatarSoundBridge,
  pickDuoCompletionPose,
  triggerAvatarEvent,
  type AvatarEvent,
  type AvatarSoundBridge,
} from "@/lib/avatarEvents";

export type SharedCompletionSoundId =
  | "default"
  | "bell"
  | "chime"
  | "beep"
  | "gong";

export const SHARED_COMPLETION_SOUNDS: {
  id: SharedCompletionSoundId;
  label: string;
}[] = [
  { id: "default", label: "Default" },
  { id: "bell", label: "Classic Bell" },
  { id: "chime", label: "Soft Chime" },
  { id: "beep", label: "Digital Beep" },
  { id: "gong", label: "Gentle Gong" },
];

export const SHARED_COMPLETION_DEFAULT_URL = `/sounds/${encodeURIComponent(
  "مشترك.m4a"
)}`;

const SOUND_SETTINGS_KEY = "minaflow.sharedCompletion.sound.v1";
const FIRED_KEY = "minaflow.sharedCompletion.fired.v1";
const AVATAR_FIRED_KEY = "minaflow.sharedCompletion.avatarFired.v1";
const FIRED_TTL_MS = 7 * 24 * 60 * 60 * 1000;

let currentSound: SharedCompletionSoundId | null = null;
const soundListeners = new Set<() => void>();
const firedInMemory = new Set<string>();
const avatarFiredInMemory = new Set<string>();

function isSoundId(value: unknown): value is SharedCompletionSoundId {
  return (
    value === "default" ||
    value === "bell" ||
    value === "chime" ||
    value === "beep" ||
    value === "gong"
  );
}

export function getSharedCompletionSound(): SharedCompletionSoundId {
  if (currentSound) return currentSound;
  if (typeof window === "undefined") {
    currentSound = "default";
    return currentSound;
  }
  try {
    const raw = window.localStorage.getItem(SOUND_SETTINGS_KEY);
    if (raw && isSoundId(raw)) {
      currentSound = raw;
      return currentSound;
    }
  } catch {
    // Local storage may be unavailable; fall back to the default sound.
  }
  currentSound = "default";
  return currentSound;
}

export function setSharedCompletionSound(sound: SharedCompletionSoundId): void {
  const next = isSoundId(sound) ? sound : "default";
  currentSound = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(SOUND_SETTINGS_KEY, next);
    } catch {
      // Keep the in-memory selection.
    }
  }
  soundListeners.forEach((listener) => listener());
}

export function subscribeSharedCompletionSound(listener: () => void): () => void {
  soundListeners.add(listener);
  return () => {
    soundListeners.delete(listener);
  };
}

// ── Idempotency (one completion alert/sound per shared challenge) ─────────────

function readFiredMap(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(FIRED_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const now = Date.now();
    const map: Record<string, number> = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const timestamp = Number(value);
      if (id && Number.isFinite(timestamp) && now - timestamp < FIRED_TTL_MS) {
        map[id] = timestamp;
      }
    }
    return map;
  } catch {
    return {};
  }
}

function readAvatarFiredMap(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(AVATAR_FIRED_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const now = Date.now();
    const map: Record<string, number> = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const timestamp = Number(value);
      if (id && Number.isFinite(timestamp) && now - timestamp < FIRED_TTL_MS) {
        map[id] = timestamp;
      }
    }
    return map;
  } catch {
    return {};
  }
}

function markAvatarCompletionFired(challengeId: string): void {
  const id = challengeId.trim();
  if (!id) return;
  avatarFiredInMemory.add(id);
  if (typeof window === "undefined") return;
  try {
    const map = readAvatarFiredMap();
    map[id] = Date.now();
    window.localStorage.setItem(AVATAR_FIRED_KEY, JSON.stringify(map));
  } catch {
    // In-memory claim still prevents duplicate avatar events this session.
  }
}

function triggerSharedCompletionAvatar(challengeId: string): AvatarEvent | null {
  const id = challengeId.trim();
  if (!id || avatarFiredInMemory.has(id)) return null;
  const map = readAvatarFiredMap();
  if (map[id]) {
    avatarFiredInMemory.add(id);
    return null;
  }
  const event = triggerAvatarEvent({
    actor: "duo",
    pose: pickDuoCompletionPose(id),
    motion: "bounce",
    caption: "Shared focus complete!",
    broadcast: false,
    soundSync: true,
  });
  if (event) markAvatarCompletionFired(id);
  return event ?? null;
}

function claimCompletionFire(challengeId: string): boolean {
  const id = challengeId.trim();
  if (!id) return false;
  if (firedInMemory.has(id)) return false;
  const map = readFiredMap();
  if (map[id]) {
    firedInMemory.add(id);
    return false;
  }
  const now = Date.now();
  map[id] = now;
  firedInMemory.add(id);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(FIRED_KEY, JSON.stringify(map));
    } catch {
      // In-memory claim still prevents duplicates during this session.
    }
  }
  return true;
}

// ── Audio engine (unlocked on the first user gesture) ─────────────────────────

let audioCtx: AudioContext | null = null;
let unlockInstalled = false;
let preloadStarted = false;
let activeAudioEl: HTMLAudioElement | null = null;
let activeAudioAbort: AbortController | null = null;
let activeSharedBridge: AvatarSoundBridge | null = null;
let activeSources: AudioScheduledSourceNode[] = [];
const bufferCache = new Map<string, Promise<AudioBuffer | null>>();

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (audioCtx) return audioCtx;
  try {
    const Ctor =
      window.AudioContext ||
      (window as typeof window & { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return null;
    audioCtx = new Ctor();
    return audioCtx;
  } catch {
    return null;
  }
}

function stopActiveSound(): void {
  if (activeSharedBridge) {
    const bridge = activeSharedBridge;
    activeSharedBridge = null;
    bridge.finish("error");
  }
  if (activeAudioAbort) {
    activeAudioAbort.abort();
    activeAudioAbort = null;
  }
  for (const source of activeSources.splice(0)) {
    try {
      source.stop();
    } catch {
      // Source already stopped.
    }
  }
  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.currentTime = 0;
    } catch {
      // Ignore cleanup errors.
    }
    activeAudioEl = null;
  }
}

function loadDefaultBuffer(ctx: AudioContext): Promise<AudioBuffer | null> {
  const cached = bufferCache.get(SHARED_COMPLETION_DEFAULT_URL);
  if (cached) return cached;
  const request = fetch(SHARED_COMPLETION_DEFAULT_URL, { cache: "force-cache" })
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.arrayBuffer();
    })
    .then((data) => ctx.decodeAudioData(data))
    .catch(() => null);
  bufferCache.set(SHARED_COMPLETION_DEFAULT_URL, request);
  return request;
}

export async function unlockSharedCompletionAudio(): Promise<void> {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch {
      // Retried on the next user gesture.
    }
  }
  if (!preloadStarted) {
    preloadStarted = true;
    void loadDefaultBuffer(ctx);
  }
}

export function installSharedCompletionAudioUnlock(): void {
  if (typeof window === "undefined" || unlockInstalled) return;
  unlockInstalled = true;
  const unlock = () => {
    void unlockSharedCompletionAudio();
  };
  window.addEventListener("pointerdown", unlock, { passive: true });
  window.addEventListener("touchend", unlock, { passive: true });
  window.addEventListener("keydown", unlock);
}

function scheduleNote(
  ctx: AudioContext,
  frequency: number,
  offset: number,
  duration: number,
  type: OscillatorType,
  peak: number
): void {
  const start = ctx.currentTime + 0.02 + offset;
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), start + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(gain);
  gain.connect(ctx.destination);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.05);
  activeSources.push(oscillator);
  oscillator.onended = () => {
    const index = activeSources.indexOf(oscillator);
    if (index >= 0) activeSources.splice(index, 1);
  };
}

function playTone(ctx: AudioContext, id: Exclude<SharedCompletionSoundId, "default">): void {
  stopActiveSound();
  if (id === "bell") {
    scheduleNote(ctx, 880, 0, 0.55, "sine", 0.35);
    scheduleNote(ctx, 1318.5, 0.02, 0.7, "sine", 0.22);
    scheduleNote(ctx, 880, 0.5, 0.55, "sine", 0.25);
    return;
  }
  if (id === "chime") {
    scheduleNote(ctx, 659.25, 0, 0.28, "sine", 0.3);
    scheduleNote(ctx, 783.99, 0.16, 0.3, "sine", 0.3);
    scheduleNote(ctx, 1046.5, 0.32, 0.48, "sine", 0.32);
    return;
  }
  if (id === "beep") {
    scheduleNote(ctx, 880, 0, 0.12, "square", 0.16);
    scheduleNote(ctx, 880, 0.2, 0.12, "square", 0.16);
    scheduleNote(ctx, 880, 0.4, 0.12, "square", 0.16);
    return;
  }
  scheduleNote(ctx, 196, 0, 1.1, "sine", 0.35);
  scheduleNote(ctx, 293.66, 0.02, 0.9, "triangle", 0.16);
}

async function playDefaultFile(
  ctx: AudioContext | null,
  bridge: AvatarSoundBridge | null
): Promise<void> {
  if (ctx) {
    try {
      if (ctx.state === "suspended") await ctx.resume();
      if (ctx.state === "running") {
        const buffer = await loadDefaultBuffer(ctx);
        if (buffer) {
          stopActiveSound();
          const source = ctx.createBufferSource();
          source.buffer = buffer;
          const gain = ctx.createGain();
          gain.gain.value = 0.9;
          source.connect(gain);
          gain.connect(ctx.destination);
          activeSources.push(source);
          source.onended = () => {
            const index = activeSources.indexOf(source);
            if (index >= 0) activeSources.splice(index, 1);
            if (activeSharedBridge === bridge) activeSharedBridge = null;
            bridge?.onEnded();
          };
          if (bridge) activeSharedBridge = bridge;
          try {
            source.start();
          } catch (startError) {
            const index = activeSources.indexOf(source);
            if (index >= 0) activeSources.splice(index, 1);
            if (activeSharedBridge === bridge) activeSharedBridge = null;
            bridge?.onError();
            throw startError;
          }
          bridge?.onStart();
          bridge?.onDuration(buffer.duration * 1000);
          return;
        }
      }
    } catch {
      // Fall through to the HTMLAudio fallback.
    }
  }
  let controller: AbortController | null = null;
  let audio: HTMLAudioElement | null = null;
  const cleanup = () => {
    if (controller && activeAudioAbort === controller) activeAudioAbort = null;
    if (audio && activeAudioEl === audio) activeAudioEl = null;
    controller?.abort();
  };
  try {
    stopActiveSound();
    controller = new AbortController();
    const { signal } = controller;
    activeAudioAbort = controller;
    audio = new Audio(SHARED_COMPLETION_DEFAULT_URL);
    audio.preload = "auto";
    audio.volume = 0.9;
    activeAudioEl = audio;
    let durationReported = false;
    let pendingDurationMs: number | null = null;
    let started = false;
    let errorReported = false;
    let endedReported = false;
    const reportStarted = () => {
      if (started || errorReported) return;
      started = true;
      if (bridge) activeSharedBridge = bridge;
      bridge?.onStart();
      if (pendingDurationMs !== null) bridge?.onDuration(pendingDurationMs);
    };
    const reportDuration = () => {
      if (durationReported || !audio) return;
      const seconds = audio.duration;
      if (Number.isFinite(seconds) && seconds > 0) {
        durationReported = true;
        const durationMs = seconds * 1000;
        if (started) {
          bridge?.onDuration(durationMs);
        } else {
          pendingDurationMs = durationMs;
        }
      }
    };
    audio.addEventListener("loadedmetadata", reportDuration, { signal });
    audio.addEventListener("durationchange", reportDuration, { signal });
    audio.addEventListener(
      "ended",
      () => {
        if (endedReported) return;
        endedReported = true;
        reportStarted();
        cleanup();
        if (activeSharedBridge === bridge) activeSharedBridge = null;
        bridge?.onEnded();
      },
      { once: true, signal }
    );
    audio.addEventListener(
      "error",
      () => {
        if (errorReported || endedReported) return;
        errorReported = true;
        cleanup();
        if (activeSharedBridge === bridge) activeSharedBridge = null;
        bridge?.onError();
      },
      { once: true, signal }
    );
    await audio.play();
    if (activeAudioAbort !== controller) return;
    reportStarted();
  } catch (error) {
    cleanup();
    if (activeSharedBridge === bridge) activeSharedBridge = null;
    bridge?.onError();
    console.warn("[SharedCompletion] Default sound playback failed:", error);
  }
}

export async function playSharedCompletionSound(
  sound: SharedCompletionSoundId = getSharedCompletionSound(),
  options?: { eventId?: string | null; syncAvatar?: boolean }
): Promise<void> {
  const id = isSoundId(sound) ? sound : "default";
  const bridge =
    options?.syncAvatar === false
      ? null
      : createAvatarSoundBridge({ eventId: options?.eventId ?? null });
  void unlockSharedCompletionAudio();
  const ctx = getAudioContext();
  if (id === "default" || !ctx) {
    await playDefaultFile(ctx, bridge);
    return;
  }
  try {
    if (ctx.state === "suspended") await ctx.resume();
    if (ctx.state === "running") {
      playTone(ctx, id);
      return;
    }
  } catch {
    // Fall back to the bundled default sound when Web Audio is unavailable.
  }
  await playDefaultFile(ctx, bridge);
}

export function previewSharedCompletionSound(
  sound: SharedCompletionSoundId = getSharedCompletionSound()
): void {
  void playSharedCompletionSound(sound, { syncAvatar: false });
}

// ── Partner completion event (Supabase Realtime broadcast) ─────────────────────

async function sendCompletionBroadcast(
  partnerId: string,
  payload: {
    challengeId: string;
    fromUserId: string;
    fromName: string;
    durationMinutes: number;
  }
): Promise<void> {
  if (typeof window === "undefined" || !partnerId) return;
  const sb = supabaseBrowser();
  const channel = sb.channel(`shared-focus-complete:${partnerId}`, {
    config: { broadcast: { self: false } },
  });
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = window.setTimeout(() => {
      void sb.removeChannel(channel).catch(() => undefined);
      finish();
    }, 3500);
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        window.clearTimeout(timer);
        void channel
          .send({ type: "broadcast", event: "shared_complete", payload })
          .then(() => {
            window.setTimeout(() => {
              void sb.removeChannel(channel).catch(() => undefined);
              finish();
            }, 250);
          })
          .catch(() => {
            void sb.removeChannel(channel).catch(() => undefined);
            finish();
          });
        return;
      }
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        window.clearTimeout(timer);
        void sb.removeChannel(channel).catch(() => undefined);
        finish();
      }
    });
  });
}

export type SharedCompletionInput = {
  challengeId: string;
  durationMinutes: number;
  title?: string | null;
  partnerId?: string | null;
  partnerName?: string | null;
  selfName?: string | null;
  selfUserId?: string | null;
  notifyPartner?: boolean;
};

export function fireSharedSessionCompletion(input: SharedCompletionInput): boolean {
  const avatarEvent = triggerSharedCompletionAvatar(input.challengeId);
  if (!claimCompletionFire(input.challengeId)) return false;

  const minutes = Math.max(0, Math.round(input.durationMinutes || 0));
  const partnerName = input.partnerName?.trim() || "Your friend";
  const title = input.title?.trim() || "";
  const detail = minutes > 0 ? `${minutes} focused minutes completed together.` : "Focused session completed together.";
  const notificationBody = title ? `${title} — ${detail}` : detail;

  showNoticeToast(
    `Shared focus session complete with ${partnerName}!`,
    "Session complete"
  );

  if (typeof Notification !== "undefined" && Notification.permission === "granted") {
    try {
      new Notification("Shared focus session complete", {
        body: notificationBody,
        icon: "/icon-192.png",
        badge: "/icon-192.png",
        tag: `mf-shared-complete-${input.challengeId}`,
        data: { url: "/study" },
      });
    } catch {
      // Browser notifications can be unavailable (e.g. some mobile wrappers).
    }
  }

  void playSharedCompletionSound(undefined, {
    eventId: avatarEvent?.id ?? null,
  });

  if (input.notifyPartner !== false && input.partnerId) {
    void sendCompletionBroadcast(input.partnerId, {
      challengeId: input.challengeId,
      fromUserId: input.selfUserId?.trim() || "",
      fromName: input.selfName?.trim() || "Your friend",
      durationMinutes: minutes,
    }).catch(() => undefined);
  }

  return true;
}
