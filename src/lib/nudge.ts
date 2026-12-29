"use client";

export const NUDGE_COOLDOWN_MS = 60_000;
export const NUDGE_SOUND_MAX_BYTES = 3 * 1024 * 1024;
export const NUDGE_SOUND_ALLOWED_EXTENSIONS = ["mp3", "wav", "ogg", "m4a"] as const;

export const NUDGE_MESSAGES = [
  "Let's study! 📚",
  "Ready for a Pomodoro? ⏱️",
  "Keep your streak alive! 🔥",
] as const;

export type NudgeMessage = (typeof NUDGE_MESSAGES)[number];

const NUDGE_MARKER = "[nudge]";
const NUDGE_SETTINGS_KEY = "minaflow.nudge.settings.v1";
const NUDGE_COOLDOWN_KEY = "minaflow.nudge.cooldown.v1";
const NUDGE_DB_NAME = "minaflow-nudge-sound";
const NUDGE_DB_VERSION = 1;
const NUDGE_STORE = "sounds";
const NUDGE_SOUND_KEY = "nudge";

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

export async function getNudgeSound(): Promise<{ blob: Blob; name: string } | null> {
  try {
    const db = await openNudgeDb();
    try {
      const result = await new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction(NUDGE_STORE, "readonly");
        const request = tx.objectStore(NUDGE_STORE).get(NUDGE_SOUND_KEY);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("Could not read the saved sound."));
      });
      if (!result || typeof result !== "object") return null;
      const record = result as Partial<StoredNudgeSound>;
      if (!(record.blob instanceof Blob)) return null;
      return {
        blob: record.blob,
        name: typeof record.name === "string" && record.name.trim() ? record.name : "Custom nudge sound",
      };
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

export async function getNudgeSoundInfo(): Promise<{ name: string } | null> {
  const stored = await getNudgeSound();
  return stored ? { name: stored.name } : null;
}

export async function uploadNudgeSound(file: File): Promise<{ error: string | null; name?: string }> {
  const validation = validateNudgeSoundFile(file);
  if (validation) return { error: validation };
  const name = file.name?.trim() || "Custom nudge sound";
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
        const request = tx.objectStore(NUDGE_STORE).put(record, NUDGE_SOUND_KEY);
        request.onerror = () => reject(request.error ?? new Error("Could not save the sound."));
      });
    } finally {
      db.close();
    }
    return { error: null, name };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Could not save the nudge sound on this device.",
    };
  }
}

export async function resetNudgeSound(): Promise<string | null> {
  stopNudgeSound();
  try {
    const db = await openNudgeDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(NUDGE_STORE, "readwrite");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("Could not reset the sound."));
        tx.onabort = () => reject(tx.error ?? new Error("Could not reset the sound."));
        const request = tx.objectStore(NUDGE_STORE).delete(NUDGE_SOUND_KEY);
        request.onerror = () => reject(request.error ?? new Error("Could not reset the sound."));
      });
    } finally {
      db.close();
    }
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Could not reset the nudge sound.";
  }
}

// ── Nudge audio (independent from social & Pomodoro audio) ────────────────────

let nudgeAudioCtx: AudioContext | null = null;
let activeNudgeAudio: HTMLAudioElement | null = null;
let activeNudgeObjectUrl: string | null = null;
let nudgeUnlockInstalled = false;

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
  window.addEventListener("keydown", unlock);
}

export function stopNudgeSound(): void {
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

async function playStoredNudgeSound(blob: Blob): Promise<boolean> {
  let url: string | null = null;
  try {
    stopNudgeSound();
    url = URL.createObjectURL(blob);
    activeNudgeObjectUrl = url;
    const audio = new Audio(url);
    audio.preload = "auto";
    audio.volume = 0.85;
    activeNudgeAudio = audio;
    const cleanup = () => {
      if (activeNudgeAudio === audio) stopNudgeSound();
    };
    audio.addEventListener("ended", cleanup, { once: true });
    audio.addEventListener("error", cleanup, { once: true });
    await audio.play();
    return true;
  } catch (error) {
    console.warn("[Nudge] Custom sound playback failed; using default chime:", error);
    if (activeNudgeAudio && url && activeNudgeObjectUrl === url) {
      stopNudgeSound();
    } else if (url) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore URL cleanup errors.
      }
    }
    return false;
  }
}

export async function playNudgeSound(options?: { force?: boolean }): Promise<void> {
  if (!options?.force && !readNudgeEnabled()) return;
  try {
    const stored = await getNudgeSound();
    if (stored) {
      const played = await playStoredNudgeSound(stored.blob);
      if (played) return;
    }
    playDefaultNudgeChime();
  } catch (error) {
    console.warn("[Nudge] Sound playback failed:", error);
    try {
      playDefaultNudgeChime();
    } catch {
      // Autoplay restrictions or unsupported audio context; stay silent.
    }
  }
}

export async function previewNudgeSound(): Promise<boolean> {
  try {
    await unlockNudgeAudio();
    const stored = await getNudgeSound();
    if (stored) {
      const played = await playStoredNudgeSound(stored.blob);
      if (played) return true;
    }
    return playDefaultNudgeChime();
  } catch (error) {
    console.warn("[Nudge] Test sound failed:", error);
    return false;
  }
}
