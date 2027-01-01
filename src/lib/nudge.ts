"use client";

import { createAvatarSoundBridge, type AvatarSoundBridge } from "@/lib/avatarEvents";
import {
  CELEBRATE_DEFAULT_URLS,
  COFFEE_DEFAULT_URL,
  COINS_DEFAULT_URL,
  NUDGE_ALTERNATE_DEFAULT_URL,
  PRIVATE_NUDGE_DEFAULT_URL,
  SCREAM_DEFAULT_URL,
} from "@/lib/privatePairConfig";

export const NUDGE_COOLDOWN_MS = 60_000;
export const NUDGE_SOUND_MAX_BYTES = 3 * 1024 * 1024;
export const NUDGE_SOUND_ALLOWED_EXTENSIONS = ["mp3", "wav", "ogg", "m4a"] as const;

export const NUDGE_MESSAGES = [
  "Let's study! 📚",
  "Ready for a Pomodoro? ⏱️",
  "Keep your streak alive! 🔥",
] as const;

export type NudgeMessage = (typeof NUDGE_MESSAGES)[number];
export type FriendSoundSlot = "nudge" | "scream" | "coffee" | "celebrate" | "coins";

const NUDGE_MARKER = "[nudge]";
const NUDGE_SETTINGS_KEY = "minaflow.nudge.settings.v1";
const NUDGE_COOLDOWN_KEY = "minaflow.nudge.cooldown.v1";
const NUDGE_DB_NAME = "minaflow-nudge-sound";
const NUDGE_DB_VERSION = 1;
const NUDGE_STORE = "sounds";
const NUDGE_SOUND_KEY = "nudge";
const NUDGE_ALTERNATE_INDEX_KEY = "minaflow.nudge.defaultAlternate.v1";
const SOCIAL_NOTIF_SETTINGS_KEY = "minaflow.social-notif.settings.v1";

export const CRY_REACTION_SOUND_URL = "/sounds/cry.mp3";

const SLOT_KEYS: Record<FriendSoundSlot, string> = {
  nudge: NUDGE_SOUND_KEY,
  scream: "scream",
  coffee: "coffee",
  celebrate: "celebrate",
  coins: "coins",
};

const SLOT_DEFAULT_NAMES: Record<FriendSoundSlot, string> = {
  nudge: "Custom nudge sound",
  scream: "Custom scream sound",
  coffee: "Custom coffee break sound",
  celebrate: "Custom celebration sound",
  coins: "Custom request coins sound",
};

export function isNudgeMessage(value: string): value is NudgeMessage {
  return (NUDGE_MESSAGES as readonly string[]).includes(value);
}

export function formatNudgeComment(message: string): string {
  return `${NUDGE_MARKER} ${message}`;
}

export function parseNudgeComment(comment: string | null | undefined): string | null {
  if (typeof comment !== "string") return null;
  const trimmed = comment.trim();
  if (!trimmed.startsWith(NUDGE_MARKER)) return null;
  const message = trimmed.slice(NUDGE_MARKER.length).trim();
  return message || null;
}

export function isNudgeComment(comment: string | null | undefined): boolean {
  return parseNudgeComment(comment) !== null;
}

// ── Nudge notification toggle (device-local) ──────────────────────────────────

export function readNudgeEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(NUDGE_SETTINGS_KEY);
    if (!raw) return true;
    const parsed = JSON.parse(raw) as { enabled?: unknown };
    return parsed?.enabled !== false;
  } catch {
    return true;
  }
}

export function writeNudgeEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(NUDGE_SETTINGS_KEY, JSON.stringify({ enabled }));
  } catch {
    // Non-critical preference; keep in-memory state.
  }
}

function readSocialNotifSoundEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(SOCIAL_NOTIF_SETTINGS_KEY);
    if (!raw) return true;
    const parsed = JSON.parse(raw) as { social_notif_enabled?: unknown };
    return parsed?.social_notif_enabled !== false;
  } catch {
    return true;
  }
}

// ── Per-friend cooldown (device-local) ────────────────────────────────────────

function readCooldownMap(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(NUDGE_COOLDOWN_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const map: Record<string, number> = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const timestamp = Number(value);
      if (id && Number.isFinite(timestamp)) map[id] = timestamp;
    }
    return map;
  } catch {
    return {};
  }
}

function writeCooldownMap(map: Record<string, number>): void {
  if (typeof window === "undefined") return;
  try {
    const now = Date.now();
    const pruned: Record<string, number> = {};
    for (const [id, expiresAt] of Object.entries(map)) {
      if (expiresAt > now) pruned[id] = expiresAt;
    }
    window.localStorage.setItem(NUDGE_COOLDOWN_KEY, JSON.stringify(pruned));
  } catch {
    // If storage is unavailable, the component still keeps a live timer.
  }
}

export function getNudgeCooldownRemaining(targetUserId: string, now = Date.now()): number {
  const id = targetUserId.trim();
  if (!id) return 0;
  const map = readCooldownMap();
  const expiresAt = map[id] ?? 0;
  const remaining = expiresAt - now;
  if (remaining <= 0) {
    if (expiresAt) {
      delete map[id];
      writeCooldownMap(map);
    }
    return 0;
  }
  return remaining;
}

export function startNudgeCooldown(targetUserId: string, now = Date.now()): number {
  const id = targetUserId.trim();
  if (!id) return 0;
  const map = readCooldownMap();
  const expiresAt = now + NUDGE_COOLDOWN_MS;
  map[id] = expiresAt;
  writeCooldownMap(map);
  return expiresAt;
}

// ── Custom nudge sound validation ─────────────────────────────────────────────

function fileExtension(file: File): string {
  const fromName = file.name.split(".").pop()?.toLowerCase() || "";
  if ((NUDGE_SOUND_ALLOWED_EXTENSIONS as readonly string[]).includes(fromName)) return fromName;
  if (file.type === "audio/mpeg" || file.type === "audio/mp3") return "mp3";
  if (file.type === "audio/wav" || file.type === "audio/x-wav" || file.type === "audio/wave") return "wav";
  if (file.type === "audio/ogg" || file.type === "application/ogg") return "ogg";
  if (file.type === "audio/mp4" || file.type === "audio/m4a" || file.type === "audio/x-m4a") return "m4a";
  return "mp3";
}

function isAllowedAudioMime(type: string): boolean {
  return new Set([
    "audio/mpeg",
    "audio/mp3",
    "audio/wav",
    "audio/x-wav",
    "audio/wave",
    "audio/ogg",
    "application/ogg",
    "audio/mp4",
    "audio/m4a",
    "audio/x-m4a",
  ]).has(type);
}

export function validateNudgeSoundFile(file: File): string | null {
  if (!file || file.size <= 0) return "Choose an audio file to upload.";
  if (file.size > NUDGE_SOUND_MAX_BYTES) {
    return "Sound file is too large. Maximum size is 3 MB.";
  }
  const ext = fileExtension(file);
  const extAllowed = (NUDGE_SOUND_ALLOWED_EXTENSIONS as readonly string[]).includes(ext);
  const mimeAllowed = isAllowedAudioMime(file.type);
  if (!extAllowed && !mimeAllowed) {
    return "Use an MP3, WAV, OGG, or M4A audio file.";
  }
  return null;
}

// ── IndexedDB storage (device-local, no Supabase Storage needed) ──────────────

type StoredNudgeSound = {
  blob: Blob;
  name: string;
  type: string;
  updatedAt: number;
};

function openNudgeDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || typeof window.indexedDB === "undefined") {
      reject(new Error("Audio storage is not available in this browser."));
      return;
    }
    const request = window.indexedDB.open(NUDGE_DB_NAME, NUDGE_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(NUDGE_STORE)) {
        db.createObjectStore(NUDGE_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open audio storage."));
    request.onblocked = () => reject(new Error("Audio storage is blocked by another tab."));
  });
}

export async function getSlotSound(slot: FriendSoundSlot): Promise<{ blob: Blob; name: string } | null> {
  try {
    const db = await openNudgeDb();
    try {
      const result = await new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction(NUDGE_STORE, "readonly");
        const request = tx.objectStore(NUDGE_STORE).get(SLOT_KEYS[slot]);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("Could not read the saved sound."));
      });
      if (!result || typeof result !== "object") return null;
      const record = result as Partial<StoredNudgeSound>;
      if (!(record.blob instanceof Blob)) return null;
      return {
        blob: record.blob,
        name:
          typeof record.name === "string" && record.name.trim()
            ? record.name
            : SLOT_DEFAULT_NAMES[slot],
      };
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

export async function getNudgeSound(): Promise<{ blob: Blob; name: string } | null> {
  return getSlotSound("nudge");
}

export async function getSlotSoundInfo(slot: FriendSoundSlot): Promise<{ name: string } | null> {
  const stored = await getSlotSound(slot);
  return stored ? { name: stored.name } : null;
}

export async function getNudgeSoundInfo(): Promise<{ name: string } | null> {
  return getSlotSoundInfo("nudge");
}

export async function uploadSlotSound(
  slot: FriendSoundSlot,
  file: File
): Promise<{ error: string | null; name?: string }> {
  const validation = validateNudgeSoundFile(file);
  if (validation) return { error: validation };
  const name = file.name?.trim() || SLOT_DEFAULT_NAMES[slot];
  try {
    const db = await openNudgeDb();
    try {
      const record: StoredNudgeSound = {
        blob: file,
        name,
        type: file.type || "audio/mpeg",
        updatedAt: Date.now(),
      };
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(NUDGE_STORE, "readwrite");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("Could not save the sound."));
        tx.onabort = () => reject(tx.error ?? new Error("Could not save the sound."));
        const request = tx.objectStore(NUDGE_STORE).put(record, SLOT_KEYS[slot]);
        request.onerror = () => reject(request.error ?? new Error("Could not save the sound."));
      });
    } finally {
      db.close();
    }
    return { error: null, name };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : `Could not save the ${slot} sound on this device.`,
    };
  }
}

export async function uploadNudgeSound(file: File): Promise<{ error: string | null; name?: string }> {
  return uploadSlotSound("nudge", file);
}

export async function resetSlotSound(slot: FriendSoundSlot): Promise<string | null> {
  stopNudgeSound();
  try {
    const db = await openNudgeDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(NUDGE_STORE, "readwrite");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("Could not reset the sound."));
        tx.onabort = () => reject(tx.error ?? new Error("Could not reset the sound."));
        const request = tx.objectStore(NUDGE_STORE).delete(SLOT_KEYS[slot]);
        request.onerror = () => reject(request.error ?? new Error("Could not reset the sound."));
      });
    } finally {
      db.close();
    }
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : `Could not reset the ${slot} sound.`;
  }
}

export async function resetNudgeSound(): Promise<string | null> {
  return resetSlotSound("nudge");
}

// ── Nudge audio (independent from social & Pomodoro audio) ────────────────────

let nudgeAudioCtx: AudioContext | null = null;
let reusableNudgeAudio: HTMLAudioElement | null = null;
let activeNudgeAudio: HTMLAudioElement | null = null;
let activeNudgeAbort: AbortController | null = null;
let activeNudgeObjectUrl: string | null = null;
let activeNudgeAvatarBridge: AvatarSoundBridge | null = null;
let nudgeUnlockInstalled = false;

function getReusableNudgeAudio(): HTMLAudioElement | null {
  if (typeof window === "undefined") return null;
  if (!reusableNudgeAudio) {
    reusableNudgeAudio = new Audio();
    reusableNudgeAudio.preload = "auto";
    reusableNudgeAudio.volume = 0.85;
  }
  return reusableNudgeAudio;
}

function getNudgeAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (nudgeAudioCtx) return nudgeAudioCtx;
  try {
    const Ctor =
      window.AudioContext ||
      (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    nudgeAudioCtx = new Ctor();
    return nudgeAudioCtx;
  } catch {
    return null;
  }
}

export async function unlockNudgeAudio(): Promise<void> {
  getReusableNudgeAudio();
  const ctx = getNudgeAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch {
      // Will retry on a later user gesture.
    }
  }
}

export function installNudgeAudioUnlock(): void {
  if (typeof window === "undefined" || nudgeUnlockInstalled) return;
  nudgeUnlockInstalled = true;
  const unlock = () => void unlockNudgeAudio();
  window.addEventListener("pointerdown", unlock, { passive: true });
  window.addEventListener("touchend", unlock, { passive: true });
  window.addEventListener("keydown", unlock);
}

export function stopNudgeSound(): void {
  if (activeNudgeAvatarBridge) {
    const bridge = activeNudgeAvatarBridge;
    activeNudgeAvatarBridge = null;
    bridge.finish("error");
  }
  if (activeNudgeAbort) {
    activeNudgeAbort.abort();
    activeNudgeAbort = null;
  }
  if (activeNudgeAudio) {
    try {
      activeNudgeAudio.pause();
      activeNudgeAudio.currentTime = 0;
    } catch {
      // Ignore audio cleanup errors.
    }
    activeNudgeAudio = null;
  }
  if (activeNudgeObjectUrl) {
    try {
      URL.revokeObjectURL(activeNudgeObjectUrl);
    } catch {
      // Ignore URL cleanup errors.
    }
    activeNudgeObjectUrl = null;
  }
}

function playDefaultNudgeChime(): boolean {
  try {
    const ctx = getNudgeAudioContext();
    if (!ctx) return false;
    void ctx.resume().catch(() => {});
    const start = ctx.currentTime + 0.02;
    const master = ctx.createGain();
    master.gain.value = 0.12;
    master.connect(ctx.destination);

    const notes: Array<{ frequency: number; offset: number; duration: number }> = [
      { frequency: 659.25, offset: 0, duration: 0.2 },
      { frequency: 783.99, offset: 0.13, duration: 0.24 },
      { frequency: 1046.5, offset: 0.26, duration: 0.38 },
    ];

    for (const note of notes) {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(note.frequency, start + note.offset);
      gain.gain.setValueAtTime(0.0001, start + note.offset);
      gain.gain.exponentialRampToValueAtTime(0.5, start + note.offset + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + note.offset + note.duration);
      oscillator.connect(gain);
      gain.connect(master);
      oscillator.start(start + note.offset);
      oscillator.stop(start + note.offset + note.duration + 0.05);
    }
    return true;
  } catch (error) {
    console.warn("[Nudge] Default chime failed:", error);
    return false;
  }
}

type AudioPlaybackHooks = {
  onStart?: () => void;
  onDuration?: (durationMs: number) => void;
  onEnded?: () => void;
  onError?: () => void;
};

type AvatarSoundSyncOptions = {
  eventId?: string | null;
  syncAvatar?: boolean;
};

function withAvatarSoundSync(
  hooks: AudioPlaybackHooks | undefined,
  options?: AvatarSoundSyncOptions
): AudioPlaybackHooks | undefined {
  if (options?.syncAvatar === false) return hooks;
  const bridge = createAvatarSoundBridge({ eventId: options?.eventId ?? null });
  return {
    onStart: () => {
      activeNudgeAvatarBridge = bridge;
      bridge.onStart();
      hooks?.onStart?.();
    },
    onDuration: (durationMs: number) => {
      bridge.onDuration(durationMs);
      hooks?.onDuration?.(durationMs);
    },
    onEnded: () => {
      bridge.onEnded();
      if (activeNudgeAvatarBridge === bridge) activeNudgeAvatarBridge = null;
      hooks?.onEnded?.();
    },
    onError: () => {
      bridge.onError();
      if (activeNudgeAvatarBridge === bridge) activeNudgeAvatarBridge = null;
      hooks?.onError?.();
    },
  };
}

async function playNudgeSource(
  source: Blob | string,
  hooks: AudioPlaybackHooks | undefined,
  label: string
): Promise<boolean> {
  const audio = getReusableNudgeAudio();
  if (!audio) return false;
  let objectUrl: string | null = null;
  let controller: AbortController | null = null;
  try {
    stopNudgeSound();
    if (typeof source === "string") {
      audio.src = source;
    } else {
      objectUrl = URL.createObjectURL(source);
      activeNudgeObjectUrl = objectUrl;
      audio.src = objectUrl;
    }
    audio.load();
    activeNudgeAudio = audio;
    controller = new AbortController();
    activeNudgeAbort = controller;
    const { signal } = controller;
    const cleanup = () => {
      if (activeNudgeAbort === controller) stopNudgeSound();
    };
    let durationReported = false;
    let pendingDurationMs: number | null = null;
    let started = false;
    let errorReported = false;
    let endedReported = false;
    const reportStarted = () => {
      if (started || errorReported) return;
      started = true;
      hooks?.onStart?.();
      if (pendingDurationMs !== null) hooks?.onDuration?.(pendingDurationMs);
    };
    const reportDuration = () => {
      if (durationReported) return;
      const seconds = audio.duration;
      if (Number.isFinite(seconds) && seconds > 0) {
        durationReported = true;
        const durationMs = seconds * 1000;
        if (started) {
          hooks?.onDuration?.(durationMs);
        } else {
          pendingDurationMs = durationMs;
        }
      }
    };
    const reportError = () => {
      if (errorReported || endedReported) return;
      errorReported = true;
      hooks?.onError?.();
    };
    audio.addEventListener("loadedmetadata", reportDuration, { signal });
    audio.addEventListener("durationchange", reportDuration, { signal });
    audio.addEventListener(
      "ended",
      () => {
        if (endedReported) return;
        endedReported = true;
        reportStarted();
        hooks?.onEnded?.();
        cleanup();
      },
      { once: true, signal }
    );
    audio.addEventListener(
      "error",
      () => {
        reportError();
        cleanup();
      },
      { once: true, signal }
    );
    try {
      await audio.play();
      reportStarted();
    } catch (playError) {
      if (activeNudgeAbort === controller) reportError();
      throw playError;
    }
    return true;
  } catch (error) {
    console.warn(
      `[Nudge] ${label}:`,
      typeof source === "string" ? source : "blob",
      error
    );
    if (controller && activeNudgeAbort === controller) {
      stopNudgeSound();
    } else if (objectUrl) {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // Ignore URL cleanup errors.
      }
    }
    return false;
  }
}

async function playStoredNudgeSound(blob: Blob, hooks?: AudioPlaybackHooks): Promise<boolean> {
  return playNudgeSource(blob, hooks, "Custom sound playback failed");
}

async function playAudioUrl(url: string, hooks?: AudioPlaybackHooks): Promise<boolean> {
  return playNudgeSource(url, hooks, "Default sound playback failed");
}

function nextDefaultNudgeVariant(): 0 | 1 {
  if (typeof window === "undefined") return 0;
  let last: 0 | 1 | null = null;
  try {
    const raw = window.localStorage.getItem(NUDGE_ALTERNATE_INDEX_KEY);
    if (raw === "0" || raw === "1") last = raw === "1" ? 1 : 0;
  } catch {
    // Storage unavailable; still alternate within this session.
  }
  const next: 0 | 1 = last === null ? 0 : last === 0 ? 1 : 0;
  try {
    window.localStorage.setItem(NUDGE_ALTERNATE_INDEX_KEY, String(next));
  } catch {
    // Keep alternating in memory when storage is blocked.
  }
  return next;
}

async function playDefaultNudgeSound(
  allowPrivateDefault: boolean,
  hooks?: AudioPlaybackHooks
): Promise<boolean> {
  if (!allowPrivateDefault) return playDefaultNudgeChime();
  const variant = nextDefaultNudgeVariant();
  const primary =
    variant === 0 ? PRIVATE_NUDGE_DEFAULT_URL : NUDGE_ALTERNATE_DEFAULT_URL;
  const fallback =
    variant === 0 ? NUDGE_ALTERNATE_DEFAULT_URL : PRIVATE_NUDGE_DEFAULT_URL;
  if (await playAudioUrl(primary, hooks)) return true;
  if (await playAudioUrl(fallback, hooks)) return true;
  return playDefaultNudgeChime();
}

function shuffled<T>(items: readonly T[]): T[] {
  const list = [...items];
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

async function tryStoredSlotSound(
  slot: FriendSoundSlot,
  hooks?: AudioPlaybackHooks
): Promise<boolean> {
  const stored = await getSlotSound(slot);
  if (!stored) return false;
  return playStoredNudgeSound(stored.blob, hooks);
}

async function playFirstAvailableUrl(
  urls: readonly string[],
  hooks?: AudioPlaybackHooks
): Promise<boolean> {
  for (const url of urls) {
    if (await playAudioUrl(url, hooks)) return true;
  }
  return false;
}

async function playScreamDefault(hooks?: AudioPlaybackHooks): Promise<boolean> {
  return playFirstAvailableUrl([SCREAM_DEFAULT_URL], hooks);
}

async function playCelebrateDefault(hooks?: AudioPlaybackHooks): Promise<boolean> {
  return playFirstAvailableUrl(shuffled(CELEBRATE_DEFAULT_URLS), hooks);
}

export async function playNudgeSound(options?: {
  force?: boolean;
  allowPrivateDefault?: boolean;
  eventId?: string | null;
  syncAvatar?: boolean;
}): Promise<void> {
  if (!options?.force && !readNudgeEnabled()) return;
  const hooks = withAvatarSoundSync(undefined, options);
  try {
    await unlockNudgeAudio();
    if (await tryStoredSlotSound("nudge", hooks)) return;
    if (await playDefaultNudgeSound(Boolean(options?.allowPrivateDefault), hooks)) return;
  } catch (error) {
    console.warn("[Nudge] Sound playback failed:", error);
    try {
      playDefaultNudgeChime();
    } catch {
      // Autoplay restrictions or unsupported audio context; stay silent.
    }
  }
}

export async function previewNudgeSound(options?: {
  allowPrivateDefault?: boolean;
}): Promise<boolean> {
  try {
    await unlockNudgeAudio();
    if (await tryStoredSlotSound("nudge")) return true;
    return playDefaultNudgeSound(Boolean(options?.allowPrivateDefault));
  } catch (error) {
    console.warn("[Nudge] Test sound failed:", error);
    return false;
  }
}

export async function playScreamSound(options?: {
  allowPrivateDefault?: boolean;
  eventId?: string | null;
  syncAvatar?: boolean;
}): Promise<boolean> {
  if (!options?.allowPrivateDefault) return false;
  const hooks = withAvatarSoundSync(undefined, options);
  try {
    if (await tryStoredSlotSound("scream", hooks)) return true;
    return playScreamDefault(hooks);
  } catch (error) {
    console.warn("[Scream] Sound playback failed:", error);
    return false;
  }
}

export async function playCelebrateSound(options?: {
  allowPrivateDefault?: boolean;
  eventId?: string | null;
  syncAvatar?: boolean;
}): Promise<boolean> {
  if (!options?.allowPrivateDefault) return false;
  const hooks = withAvatarSoundSync(undefined, options);
  try {
    if (await tryStoredSlotSound("celebrate", hooks)) return true;
    return playCelebrateDefault(hooks);
  } catch (error) {
    console.warn("[Celebrate] Sound playback failed:", error);
    return false;
  }
}

export async function playCoinsSound(options?: {
  allowPrivateDefault?: boolean;
}): Promise<boolean> {
  if (!options?.allowPrivateDefault) return false;
  try {
    if (await tryStoredSlotSound("coins")) return true;
    return playAudioUrl(COINS_DEFAULT_URL);
  } catch (error) {
    console.warn("[Coins] Sound playback failed:", error);
    return false;
  }
}

export async function playCryReactionSound(options?: {
  force?: boolean;
  eventId?: string | null;
  syncAvatar?: boolean;
}): Promise<boolean> {
  if (!options?.force && !readSocialNotifSoundEnabled()) return false;
  const hooks = withAvatarSoundSync(undefined, options);
  try {
    await unlockNudgeAudio();
    return await playAudioUrl(CRY_REACTION_SOUND_URL, hooks);
  } catch (error) {
    console.warn("[Cry] Sound playback failed:", error);
    return false;
  }
}

export async function playCoffeeSound(options?: {
  allowPrivateDefault?: boolean;
  eventId?: string | null;
  syncAvatar?: boolean;
  onDuration?: (durationMs: number) => void;
  onEnded?: () => void;
  onError?: () => void;
}): Promise<boolean> {
  if (!options?.allowPrivateDefault) return false;
  const hooks = withAvatarSoundSync(
    {
      onDuration: options.onDuration,
      onEnded: options.onEnded,
      onError: options.onError,
    },
    options
  ) as AudioPlaybackHooks;
  try {
    const stored = await getSlotSound("coffee");
    if (stored) return playStoredNudgeSound(stored.blob, hooks);
    return playAudioUrl(COFFEE_DEFAULT_URL, hooks);
  } catch (error) {
    console.warn("[Coffee Break] Sound playback failed:", error);
    hooks.onError?.();
    return false;
  }
}

export async function previewSlotSound(
  slot: FriendSoundSlot,
  options?: { allowPrivateDefault?: boolean }
): Promise<boolean> {
  try {
    await unlockNudgeAudio();
    if (slot === "nudge") {
      if (await tryStoredSlotSound("nudge")) return true;
      return playDefaultNudgeSound(Boolean(options?.allowPrivateDefault));
    }
    if (!options?.allowPrivateDefault) return false;
    if (slot === "scream") {
      if (await tryStoredSlotSound("scream")) return true;
      return playScreamDefault();
    }
    if (slot === "coffee") {
      if (await tryStoredSlotSound("coffee")) return true;
      return playAudioUrl(COFFEE_DEFAULT_URL);
    }
    if (slot === "coins") {
      if (await tryStoredSlotSound("coins")) return true;
      return playAudioUrl(COINS_DEFAULT_URL);
    }
    if (await tryStoredSlotSound("celebrate")) return true;
    return playCelebrateDefault();
  } catch (error) {
    console.warn(`[${slot}] Test sound failed:`, error);
    return false;
  }
}
