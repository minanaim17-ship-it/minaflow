"use client";

import { useEffect, useState } from "react";

export type BuiltInToneId = "bell" | "chime" | "beep" | "gong";
export type AlarmSoundId = BuiltInToneId | "custom";
export type AlarmKind = "focus" | "short_break" | "long_break";

export type AlarmSettings = {
  enabled: boolean;
  volume: number;
  sound: AlarmSoundId;
  customName: string | null;
};

export type AlarmUiState = AlarmSettings & {
  playing: boolean;
  customAvailable: boolean;
};

export const BUILT_IN_TONES: {
  id: BuiltInToneId;
  name: string;
  description: string;
}[] = [
  { id: "bell", name: "Classic Bell", description: "Warm repeating bell" },
  { id: "chime", name: "Soft Chime", description: "Gentle ascending notes" },
  { id: "beep", name: "Digital Beep", description: "Crisp timer beeps" },
  { id: "gong", name: "Gentle Gong", description: "Deep calming resonance" },
];

export const MAX_CUSTOM_SOUND_BYTES = 3 * 1024 * 1024;

const STORAGE_KEY = "minaflow.alarm.v1";
const DB_NAME = "minaflow-alarm-db";
const STORE_NAME = "sounds";
const CUSTOM_KEY = "custom";
const MAX_PLAY_MS = 12000;

const DEFAULT_SETTINGS: AlarmSettings = {
  enabled: true,
  volume: 0.7,
  sound: "bell",
  customName: null,
};

const DEFAULT_UI: AlarmUiState = {
  ...DEFAULT_SETTINGS,
  playing: false,
  customAvailable: false,
};

let settings: AlarmSettings = { ...DEFAULT_SETTINGS };
let loaded = false;
let playing = false;
let customAvailable = false;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((fn) => fn());
}

function loadSettingsFromStorage() {
  if (loaded) return;
  loaded = true;
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<AlarmSettings>;
    if (!parsed || typeof parsed !== "object") return;
    const sound =
      parsed.sound === "bell" ||
      parsed.sound === "chime" ||
      parsed.sound === "beep" ||
      parsed.sound === "gong" ||
      parsed.sound === "custom"
        ? parsed.sound
        : DEFAULT_SETTINGS.sound;
    settings = {
      enabled:
        typeof parsed.enabled === "boolean"
          ? parsed.enabled
          : DEFAULT_SETTINGS.enabled,
      volume:
        typeof parsed.volume === "number" && Number.isFinite(parsed.volume)
          ? Math.min(1, Math.max(0, parsed.volume))
          : DEFAULT_SETTINGS.volume,
      sound,
      customName:
        typeof parsed.customName === "string" && parsed.customName
          ? parsed.customName
          : null,
    };
    if (settings.sound === "custom" && !settings.customName) {
      settings.sound = DEFAULT_SETTINGS.sound;
    }
  } catch {
    settings = { ...DEFAULT_SETTINGS };
  }
}

function saveSettingsToStorage() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* storage unavailable */
  }
}

export function getAlarmSettings(): AlarmSettings {
  loadSettingsFromStorage();
  return settings;
}

export function getAlarmState(): AlarmUiState {
  loadSettingsFromStorage();
  return { ...settings, playing, customAvailable };
}

export function subscribeAlarm(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

// ── IndexedDB custom sound storage ────────────────────────────────────────────
type StoredCustomSound = {
  blob: Blob;
  name: string;
  type: string;
  size: number;
  updatedAt: number;
};

function openAlarmDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("Local audio storage is not available on this device."));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error("Could not open local audio storage."));
  });
}

async function putCustomSound(blob: Blob, name: string): Promise<void> {
  const db = await openAlarmDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(
      {
        blob,
        name,
        type: blob.type,
        size: blob.size,
        updatedAt: Date.now(),
      } satisfies StoredCustomSound,
      CUSTOM_KEY
    );
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Could not save the custom sound."));
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error ?? new Error("Could not save the custom sound."));
    };
  });
}

export async function readCustomSound(): Promise<{
  blob: Blob;
  name: string;
} | null> {
  try {
    const db = await openAlarmDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(CUSTOM_KEY);
      req.onsuccess = () => {
        const result = req.result as Partial<StoredCustomSound> | undefined;
        db.close();
        if (result && result.blob instanceof Blob) {
          resolve({
            blob: result.blob,
            name:
              typeof result.name === "string" && result.name
                ? result.name
                : "Custom sound",
          });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  } catch {
    return null;
  }
}

async function deleteCustomFromDb(): Promise<void> {
  try {
    const db = await openAlarmDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(CUSTOM_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    /* nothing stored */
  }
}

export function validateCustomSoundFile(file: File): string | null {
  const allowedExtensions = [".mp3", ".wav", ".ogg", ".m4a"];
  const lowerName = file.name.toLowerCase();
  const extensionOk = allowedExtensions.some((ext) => lowerName.endsWith(ext));
  const allowedTypes = new Set([
    "audio/mpeg",
    "audio/mp3",
    "audio/wav",
    "audio/x-wav",
    "audio/wave",
    "audio/ogg",
    "audio/mp4",
    "audio/x-m4a",
    "audio/m4a",
  ]);
  const typeOk = allowedTypes.has((file.type || "").toLowerCase());

  if (!extensionOk && !typeOk) {
    return "Unsupported file type. Please choose an MP3, WAV, OGG, or M4A file.";
  }
  if (file.size <= 0) {
    return "That audio file is empty. Please choose another file.";
  }
  if (file.size > MAX_CUSTOM_SOUND_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    return `File is too large (${mb} MB). Maximum size is 3 MB.`;
  }
  return null;
}

export async function saveCustomSound(
  file: File
): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  const validation = validateCustomSoundFile(file);
  if (validation) return { ok: false, error: validation };

  try {
    await initAlarm();
    await putCustomSound(file, file.name);
    loadSettingsFromStorage();
    customAvailable = true;
    settings = {
      ...settings,
      sound: "custom",
      customName: file.name,
    };
    saveSettingsToStorage();
    emit();
    return { ok: true, name: file.name };
  } catch (e) {
    return {
      ok: false,
      error:
        e instanceof Error
          ? e.message
          : "Could not save the custom sound on this device.",
    };
  }
}

export async function removeCustomSound(): Promise<void> {
  await deleteCustomFromDb();
  loadSettingsFromStorage();
  customAvailable = false;
  settings = {
    ...settings,
    customName: null,
    sound: settings.sound === "custom" ? DEFAULT_SETTINGS.sound : settings.sound,
  };
  saveSettingsToStorage();
  if (playing) stopAlarm();
  emit();
}

export function updateAlarmSettings(
  patch: Partial<Pick<AlarmSettings, "enabled" | "volume" | "sound">>
) {
  loadSettingsFromStorage();
  const next: AlarmSettings = { ...settings };
  if (typeof patch.enabled === "boolean") next.enabled = patch.enabled;
  if (typeof patch.volume === "number" && Number.isFinite(patch.volume)) {
    next.volume = Math.min(1, Math.max(0, patch.volume));
  }
  if (typeof patch.sound === "string") {
    if (patch.sound === "custom") {
      if (customAvailable) next.sound = "custom";
    } else if (
      patch.sound === "bell" ||
      patch.sound === "chime" ||
      patch.sound === "beep" ||
      patch.sound === "gong"
    ) {
      next.sound = patch.sound;
    }
  }
  settings = next;
  saveSettingsToStorage();
  applyVolumeToActive();
  if (patch.enabled === false && playing) stopAlarm();
  emit();
}

// ── Audio engine ──────────────────────────────────────────────────────────────
let audioCtx: AudioContext | null = null;
let activeMaster: GainNode | null = null;
let activeSource: AudioBufferSourceNode | null = null;
let activeHtmlAudio: HTMLAudioElement | null = null;
const activeOscillators = new Set<OscillatorNode>();
let autoStopTimer: ReturnType<typeof setTimeout> | null = null;
let playSeq = 0;
let unlockInstalled = false;

function getAudioContext(): AudioContext | null {
  if (audioCtx) return audioCtx;
  if (typeof window === "undefined") return null;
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

export async function unlockAlarmAudio(): Promise<AudioContext | null> {
  const ctx = getAudioContext();
  if (!ctx) return null;
  try {
    if (ctx.state === "suspended") await ctx.resume();
    const buffer = ctx.createBuffer(1, 1, 22050);
    const ping = ctx.createBufferSource();
    ping.buffer = buffer;
    ping.connect(ctx.destination);
    ping.start(0);
    return ctx;
  } catch {
    return null;
  }
}

/** Call once from a global effect so the first tap/keypress unlocks audio. */
export function installAlarmUnlock() {
  if (unlockInstalled || typeof window === "undefined") return;
  unlockInstalled = true;
  const handler = () => {
    void unlockAlarmAudio();
  };
  window.addEventListener("pointerdown", handler, {
    capture: true,
    passive: true,
    once: true,
  });
  window.addEventListener("keydown", handler, { capture: true, once: true });
}

function applyVolumeToActive() {
  if (activeMaster && audioCtx) {
    try {
      const now = audioCtx.currentTime;
      activeMaster.gain.cancelScheduledValues(now);
      activeMaster.gain.setTargetAtTime(settings.volume, now, 0.02);
    } catch {
      try {
        activeMaster.gain.value = settings.volume;
      } catch {
        /* context closed */
      }
    }
  }
  if (activeHtmlAudio) {
    try {
      activeHtmlAudio.volume = settings.volume;
    } catch {
      /* ignore */
    }
  }
}

type NoteOptions = {
  freq: number;
  type?: OscillatorType;
  start: number;
  duration: number;
  gain: number;
  attack?: number;
};

function scheduleNote(
  ctx: AudioContext,
  dest: AudioNode,
  opts: NoteOptions
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const attack = Math.max(0.005, opts.attack ?? 0.012);
  const duration = Math.max(attack + 0.05, opts.duration);
  osc.type = opts.type ?? "sine";
  osc.frequency.setValueAtTime(opts.freq, opts.start);
  gain.gain.setValueAtTime(0.0001, opts.start);
  gain.gain.exponentialRampToValueAtTime(
    Math.max(0.0002, opts.gain),
    opts.start + attack
  );
  gain.gain.exponentialRampToValueAtTime(0.0001, opts.start + duration);
  osc.connect(gain);
  gain.connect(dest);
  osc.start(opts.start);
  osc.stop(opts.start + duration + 0.03);
  activeOscillators.add(osc);
  osc.onended = () => {
    activeOscillators.delete(osc);
    try {
      osc.disconnect();
    } catch {
      /* ignore */
    }
    try {
      gain.disconnect();
    } catch {
      /* ignore */
    }
  };
}

type ToneSpec = {
  cycleSeconds: number;
  alarmCycles: number;
  schedule: (ctx: AudioContext, dest: AudioNode, startAt: number) => void;
};

const TONES: Record<BuiltInToneId, ToneSpec> = {
  bell: {
    cycleSeconds: 2.6,
    alarmCycles: 4,
    schedule(ctx, dest, t0) {
      for (let i = 0; i < 2; i++) {
        const st = t0 + i * 0.85;
        scheduleNote(ctx, dest, { freq: 880, start: st, duration: 1.4, gain: 0.5 });
        scheduleNote(ctx, dest, {
          freq: 1760,
          start: st,
          duration: 1.0,
          gain: 0.16,
        });
        scheduleNote(ctx, dest, {
          freq: 2637,
          start: st,
          duration: 0.7,
          gain: 0.06,
        });
      }
    },
  },
  chime: {
    cycleSeconds: 2.4,
    alarmCycles: 5,
    schedule(ctx, dest, t0) {
      const notes = [659.25, 783.99, 987.77, 1318.51];
      notes.forEach((freq, i) => {
        const st = t0 + i * 0.21;
        scheduleNote(ctx, dest, {
          freq,
          type: "triangle",
          start: st,
          duration: 1.35,
          gain: 0.28,
        });
        scheduleNote(ctx, dest, {
          freq: freq * 2,
          start: st,
          duration: 0.75,
          gain: 0.05,
        });
      });
    },
  },
  beep: {
    cycleSeconds: 1.1,
    alarmCycles: 9,
    schedule(ctx, dest, t0) {
      for (let i = 0; i < 3; i++) {
        scheduleNote(ctx, dest, {
          freq: i === 1 ? 1174.66 : 987.77,
          type: "square",
          start: t0 + i * 0.22,
          duration: 0.11,
          gain: 0.09,
          attack: 0.008,
        });
      }
    },
  },
  gong: {
    cycleSeconds: 3.6,
    alarmCycles: 3,
    schedule(ctx, dest, t0) {
      scheduleNote(ctx, dest, { freq: 196, start: t0, duration: 3.1, gain: 0.5 });
      scheduleNote(ctx, dest, {
        freq: 293.66,
        start: t0,
        duration: 2.5,
        gain: 0.2,
      });
      scheduleNote(ctx, dest, {
        freq: 392,
        type: "triangle",
        start: t0,
        duration: 1.9,
        gain: 0.11,
      });
      scheduleNote(ctx, dest, {
        freq: 587.33,
        start: t0,
        duration: 1.3,
        gain: 0.05,
      });
    },
  },
};

function clearActiveNodes() {
  if (autoStopTimer) {
    clearTimeout(autoStopTimer);
    autoStopTimer = null;
  }
  if (activeMaster && audioCtx) {
    try {
      const now = audioCtx.currentTime;
      activeMaster.gain.cancelScheduledValues(now);
      activeMaster.gain.setValueAtTime(
        Math.max(0.0001, activeMaster.gain.value),
        now
      );
      activeMaster.gain.linearRampToValueAtTime(0.0001, now + 0.06);
    } catch {
      /* ignore */
    }
  }
  for (const osc of Array.from(activeOscillators)) {
    try {
      osc.stop();
    } catch {
      /* already stopped */
    }
  }
  activeOscillators.clear();
  if (activeSource) {
    try {
      activeSource.onended = null;
      activeSource.stop();
    } catch {
      /* already stopped */
    }
    activeSource = null;
  }
  if (activeHtmlAudio) {
    const audio = activeHtmlAudio;
    activeHtmlAudio = null;
    try {
      audio.onended = null;
      audio.pause();
      const src = audio.src;
      audio.removeAttribute("src");
      audio.load();
      if (src.startsWith("blob:")) URL.revokeObjectURL(src);
    } catch {
      /* ignore */
    }
  }
  if (activeMaster) {
    const master = activeMaster;
    activeMaster = null;
    setTimeout(() => {
      try {
        master.disconnect();
      } catch {
        /* ignore */
      }
    }, 120);
  }
}

function finishPlayback() {
  playSeq += 1;
  clearActiveNodes();
  if (playing) {
    playing = false;
    emit();
  }
}

export function stopAlarm() {
  playSeq += 1;
  clearActiveNodes();
  if (playing) {
    playing = false;
    emit();
  }
}

function scheduleAutoStop(ms: number, seq: number) {
  if (autoStopTimer) clearTimeout(autoStopTimer);
  autoStopTimer = setTimeout(() => {
    if (seq === playSeq) finishPlayback();
  }, ms);
}

function startHtmlAudio(
  blob: Blob,
  volume: number,
  loop: boolean,
  seq: number
): boolean {
  try {
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.volume = Math.min(1, Math.max(0, volume));
    audio.loop = loop;
    audio.onended = () => {
      if (seq === playSeq) finishPlayback();
    };
    activeHtmlAudio = audio;
    const promise = audio.play();
    if (promise && typeof promise.catch === "function") {
      promise.catch(() => {
        if (seq === playSeq) finishPlayback();
      });
    }
    return true;
  } catch {
    return false;
  }
}

async function playCustomSound(
  ctx: AudioContext,
  blob: Blob,
  volume: number,
  loop: boolean,
  seq: number
): Promise<{ started: boolean; durationMs: number }> {
  try {
    const arr = await blob.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arr);
    if (seq !== playSeq) return { started: false, durationMs: 0 };
    const gain = ctx.createGain();
    gain.gain.value = Math.min(1, Math.max(0, volume));
    gain.connect(ctx.destination);
    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.loop = loop;
    source.connect(gain);
    source.onended = () => {
      if (seq === playSeq) finishPlayback();
    };
    source.start(0);
    activeMaster = gain;
    activeSource = source;
    return {
      started: true,
      durationMs: Math.max(1000, audioBuffer.duration * 1000),
    };
  } catch (err) {
    console.warn(
      "[Alarm] Could not decode custom sound; trying audio element fallback.",
      err
    );
    if (seq !== playSeq) return { started: false, durationMs: 0 };
    const started = startHtmlAudio(blob, volume, loop, seq);
    return { started, durationMs: MAX_PLAY_MS };
  }
}

async function startPlayback(preview: boolean) {
  loadSettingsFromStorage();
  if (!preview && !settings.enabled) return;

  const seq = ++playSeq;
  clearActiveNodes();
  const ctx = getAudioContext();
  if (!ctx) {
    if (playing) {
      playing = false;
      emit();
    }
    return;
  }
  try {
    if (ctx.state === "suspended") await ctx.resume();
  } catch {
    if (playing) {
      playing = false;
      emit();
    }
    return;
  }
  if (seq !== playSeq) return;

  let started = false;
  let durationMs = 0;

  if (settings.sound === "custom") {
    const saved = await readCustomSound();
    if (seq !== playSeq) return;
    if (saved) {
      const result = await playCustomSound(
        ctx,
        saved.blob,
        settings.volume,
        !preview,
        seq
      );
      if (seq !== playSeq) return;
      if (result.started) {
        started = true;
        durationMs = preview
          ? Math.min(MAX_PLAY_MS, result.durationMs)
          : MAX_PLAY_MS;
      }
    }
  }

  if (!started) {
    const toneId: BuiltInToneId =
      settings.sound === "custom" ? "bell" : settings.sound;
    const spec = TONES[toneId] ?? TONES.bell;
    const cycles = preview ? 1 : spec.alarmCycles;
    const master = ctx.createGain();
    master.gain.value = settings.volume;
    master.connect(ctx.destination);
    activeMaster = master;
    const startAt = ctx.currentTime + 0.03;
    for (let i = 0; i < cycles; i++) {
      spec.schedule(ctx, master, startAt + i * spec.cycleSeconds);
    }
    started = true;
    durationMs = cycles * spec.cycleSeconds * 1000;
  }

  if (seq !== playSeq) return;
  if (!started) {
    if (playing) {
      playing = false;
      emit();
    }
    return;
  }

  playing = true;
  emit();
  const stopAfter = Math.min(MAX_PLAY_MS, Math.max(1200, durationMs)) + 400;
  scheduleAutoStop(stopAfter, seq);
}

export function triggerAlarm(_kind: AlarmKind = "focus") {
  loadSettingsFromStorage();
  if (!settings.enabled) return;
  try {
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.vibrate === "function"
    ) {
      navigator.vibrate([300, 150, 300]);
    }
  } catch {
    /* vibration unsupported */
  }
  void startPlayback(false);
}

export function previewAlarmSound() {
  void startPlayback(true);
}

// ── Initialisation + hook ─────────────────────────────────────────────────────
let initPromise: Promise<void> | null = null;

export function initAlarm(): Promise<void> {
  loadSettingsFromStorage();
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const saved = await readCustomSound();
    if (saved) {
      customAvailable = true;
      if (settings.sound === "custom" || !settings.customName) {
        settings = { ...settings, customName: saved.name };
      }
    } else {
      customAvailable = false;
      if (settings.sound === "custom") {
        settings = {
          ...settings,
          sound: DEFAULT_SETTINGS.sound,
          customName: null,
        };
        saveSettingsToStorage();
      }
    }
    emit();
  })();
  return initPromise;
}

export function usePomodoroAlarm(): AlarmUiState {
  const [state, setState] = useState<AlarmUiState>(DEFAULT_UI);
  useEffect(() => {
    const sync = () => setState(getAlarmState());
    const unsub = subscribeAlarm(sync);
    sync();
    void initAlarm();
    return unsub;
  }, []);
  return state;
}
