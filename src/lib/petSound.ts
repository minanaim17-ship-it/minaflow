"use client";

export const PET_DEFAULT_SOUND_URL = "/sounds/pet-default.mp3";
export const PET_SOUND_MAX_BYTES = 3 * 1024 * 1024;
export const PET_SOUND_ALLOWED_EXTENSIONS = ["mp3", "wav", "ogg", "m4a"] as const;

const PET_SOUND_DEFAULT_EMAILS = new Set([
  "naimmina464@gmail.com",
  "claraaa17aa@gmail.com",
]);

export function isPetSoundDefaultAllowedEmail(email: string | null | undefined): boolean {
  return PET_SOUND_DEFAULT_EMAILS.has((email ?? "").trim().toLowerCase());
}

const PET_SOUND_SETTINGS_KEY = "minaflow.petSound.settings.v1";
const PET_SOUND_DB_NAME = "minaflow-pet-sound";
const PET_SOUND_DB_VERSION = 1;
const PET_SOUND_STORE = "sounds";
const PET_SOUND_KEY = "pet";
const PET_CLICK_THROTTLE_MS = 120;

// ── Mute setting (device-local) ───────────────────────────────────────────────

export function readPetSoundEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(PET_SOUND_SETTINGS_KEY);
    if (!raw) return true;
    const parsed = JSON.parse(raw) as { enabled?: unknown };
    return parsed?.enabled !== false;
  } catch {
    return true;
  }
}

export function writePetSoundEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PET_SOUND_SETTINGS_KEY, JSON.stringify({ enabled }));
  } catch {
    // Non-critical preference; keep in-memory state.
  }
}

// ── Custom sound validation ───────────────────────────────────────────────────

function fileExtension(file: File): string {
  const fromName = file.name.split(".").pop()?.toLowerCase() || "";
  if ((PET_SOUND_ALLOWED_EXTENSIONS as readonly string[]).includes(fromName)) return fromName;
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

export function validatePetSoundFile(file: File): string | null {
  if (!file || file.size <= 0) return "Choose an audio file to upload.";
  if (file.size > PET_SOUND_MAX_BYTES) {
    return "Sound file is too large. Maximum size is 3 MB.";
  }
  const ext = fileExtension(file);
  const extAllowed = (PET_SOUND_ALLOWED_EXTENSIONS as readonly string[]).includes(ext);
  const mimeAllowed = isAllowedAudioMime(file.type);
  if (!extAllowed && !mimeAllowed) {
    return "Use an MP3, WAV, OGG, or M4A audio file.";
  }
  return null;
}

// ── IndexedDB storage (device-local, no Supabase Storage needed) ──────────────

type StoredPetSound = {
  blob: Blob;
  name: string;
  type: string;
  updatedAt: number;
};

function openPetSoundDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || typeof window.indexedDB === "undefined") {
      reject(new Error("Audio storage is not available in this browser."));
      return;
    }
    const request = window.indexedDB.open(PET_SOUND_DB_NAME, PET_SOUND_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PET_SOUND_STORE)) {
        db.createObjectStore(PET_SOUND_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open audio storage."));
    request.onblocked = () => reject(new Error("Audio storage is blocked by another tab."));
  });
}

export async function getPetSound(): Promise<{ blob: Blob; name: string } | null> {
  try {
    const db = await openPetSoundDb();
    try {
      const result = await new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction(PET_SOUND_STORE, "readonly");
        const request = tx.objectStore(PET_SOUND_STORE).get(PET_SOUND_KEY);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("Could not read the saved sound."));
      });
      if (!result || typeof result !== "object") return null;
      const record = result as Partial<StoredPetSound>;
      if (!(record.blob instanceof Blob)) return null;
      return {
        blob: record.blob,
        name: typeof record.name === "string" && record.name.trim() ? record.name : "Custom pet sound",
      };
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

export async function getPetSoundInfo(): Promise<{ name: string } | null> {
  const stored = await getPetSound();
  return stored ? { name: stored.name } : null;
}

export async function uploadPetSound(file: File): Promise<{ error: string | null; name?: string }> {
  const validation = validatePetSoundFile(file);
  if (validation) return { error: validation };
  const name = file.name?.trim() || "Custom pet sound";
  try {
    const db = await openPetSoundDb();
    try {
      const record: StoredPetSound = {
        blob: file,
        name,
        type: file.type || "audio/mpeg",
        updatedAt: Date.now(),
      };
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(PET_SOUND_STORE, "readwrite");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("Could not save the sound."));
        tx.onabort = () => reject(tx.error ?? new Error("Could not save the sound."));
        const request = tx.objectStore(PET_SOUND_STORE).put(record, PET_SOUND_KEY);
        request.onerror = () => reject(request.error ?? new Error("Could not save the sound."));
      });
    } finally {
      db.close();
    }
    return { error: null, name };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Could not save the pet sound on this device.",
    };
  }
}

export async function resetPetSound(): Promise<string | null> {
  stopPetSound();
  try {
    const db = await openPetSoundDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(PET_SOUND_STORE, "readwrite");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("Could not reset the sound."));
        tx.onabort = () => reject(tx.error ?? new Error("Could not reset the sound."));
        const request = tx.objectStore(PET_SOUND_STORE).delete(PET_SOUND_KEY);
        request.onerror = () => reject(request.error ?? new Error("Could not reset the sound."));
      });
    } finally {
      db.close();
    }
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Could not reset the pet sound.";
  }
}

// ── Playback on pet click/tap ─────────────────────────────────────────────────

let activePetAudio: HTMLAudioElement | null = null;
let activePetObjectUrl: string | null = null;
let lastPetClickAt = 0;
let petPlaySeq = 0;

function cleanupActivePetAudio(): void {
  if (activePetAudio) {
    try {
      activePetAudio.pause();
      activePetAudio.currentTime = 0;
    } catch {
      // Ignore audio cleanup errors.
    }
    activePetAudio = null;
  }
  if (activePetObjectUrl) {
    try {
      URL.revokeObjectURL(activePetObjectUrl);
    } catch {
      // Ignore URL cleanup errors.
    }
    activePetObjectUrl = null;
  }
}

export function stopPetSound(): void {
  petPlaySeq += 1;
  cleanupActivePetAudio();
}

async function playPetAudio(
  audio: HTMLAudioElement,
  objectUrl: string | null,
  token: number
): Promise<boolean> {
  try {
    cleanupActivePetAudio();
    if (token !== petPlaySeq) {
      if (objectUrl) {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
          // Ignore URL cleanup errors.
        }
      }
      return false;
    }
    audio.preload = "auto";
    audio.volume = 0.85;
    activePetAudio = audio;
    activePetObjectUrl = objectUrl;
    const cleanup = () => {
      if (activePetAudio !== audio) return;
      cleanupActivePetAudio();
    };
    audio.addEventListener("ended", cleanup, { once: true });
    audio.addEventListener("error", cleanup, { once: true });
    await audio.play();
    return true;
  } catch (error) {
    console.warn("[PetSound] Playback failed:", error);
    if (activePetAudio === audio) {
      cleanupActivePetAudio();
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

async function resolveAndPlayPetSound(
  allowDefault: boolean,
  token: number
): Promise<boolean> {
  try {
    const stored = await getPetSound();
    if (token !== petPlaySeq) return false;
    if (stored) {
      const url = URL.createObjectURL(stored.blob);
      if (token !== petPlaySeq) {
        URL.revokeObjectURL(url);
        return false;
      }
      return await playPetAudio(new Audio(url), url, token);
    }
    if (!allowDefault) return false;
    if (token !== petPlaySeq) return false;
    return await playPetAudio(new Audio(PET_DEFAULT_SOUND_URL), null, token);
  } catch (error) {
    console.warn("[PetSound] Sound playback failed:", error);
    return false;
  }
}

export async function playPetClickSound(options: {
  allowDefault: boolean;
  force?: boolean;
}): Promise<boolean> {
  if (!options.force && !readPetSoundEnabled()) return false;
  const now = Date.now();
  if (!options.force && now - lastPetClickAt < PET_CLICK_THROTTLE_MS) return false;
  lastPetClickAt = now;
  const token = ++petPlaySeq;
  return resolveAndPlayPetSound(options.allowDefault, token);
}

export async function previewPetSound(options: {
  allowDefault: boolean;
}): Promise<boolean> {
  const token = ++petPlaySeq;
  cleanupActivePetAudio();
  return resolveAndPlayPetSound(options.allowDefault, token);
}
