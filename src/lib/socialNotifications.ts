"use client";

import { useEffect, useState } from "react";
import {
  createAvatarSoundBridge,
  type AvatarSoundBridge,
} from "@/lib/avatarEvents";
import {
  installNudgeAudioUnlock,
  parseNudgeComment,
  playCelebrateSound,
  playCoffeeSound,
  playCryReactionSound,
  playNudgeSound,
  playScreamSound,
  readNudgeEnabled,
  stopNudgeSound,
  writeNudgeEnabled,
} from "@/lib/nudge";
import { supabaseBrowser } from "@/lib/supabase/client";
import { notifySocialUpdated } from "@/lib/social";
import { formatGiftNotificationBody, normalizeGiftMessage } from "@/lib/giftNotifications";
import { isPrivatePairWith } from "@/lib/privatePairClient";
import { PRIVATE_PAIR_EFFECT_DURATION_MS } from "@/lib/privatePairConfig";

export const SOCIAL_NOTIF_SOUND_MAX_BYTES = 3 * 1024 * 1024;
export const SOCIAL_NOTIF_ALLOWED_EXTENSIONS = ["mp3", "wav", "ogg", "m4a"] as const;

export type SocialNotificationKind =
  | "gift"
  | "reaction"
  | "comment"
  | "nudge"
  | "scream"
  | "coffee"
  | "celebrate";

export type PrivatePairEffectKind = "scream" | "coffee" | "celebrate";

export type PrivatePairEffect = {
  id: string;
  kind: PrivatePairEffectKind;
  senderName?: string;
  closing?: boolean;
};

export type SocialNotification = {
  id: string;
  kind: SocialNotificationKind;
  senderId: string;
  senderName: string;
  title?: string;
  message: string;
  emoji?: string;
  createdAt: string;
  read: boolean;
};

export type SocialNotificationToast = {
  id: string;
  notificationId: string;
  kind: SocialNotificationKind;
  title?: string;
  message: string;
};

export type SocialNotificationsState = {
  loaded: boolean;
  enabled: boolean;
  nudgeEnabled: boolean;
  soundUrl: string | null;
  soundName: string | null;
  notifications: SocialNotification[];
  toasts: SocialNotificationToast[];
  effects: PrivatePairEffect[];
  unreadCount: number;
  realtimeConnected: boolean;
};

export type BrowserNotificationPermission = NotificationPermission | "unsupported";

export type UploadSocialSoundResult = {
  error: string | null;
  url?: string;
  name?: string;
  source?: "cloud" | "local";
  warning?: string | null;
};

const SETTINGS_KEY = "minaflow.social-notif.settings.v1";
const LIST_KEY = "minaflow.social-notif.recent.v1";
const LIST_LIMIT = 30;
const POLL_INTERVAL_MS = 60000;

const DEFAULT_STATE: SocialNotificationsState = {
  loaded: false,
  enabled: true,
  nudgeEnabled: true,
  soundUrl: null,
  soundName: null,
  notifications: [],
  toasts: [],
  effects: [],
  unreadCount: 0,
  realtimeConnected: false,
};

let state: SocialNotificationsState = { ...DEFAULT_STATE };
const listeners = new Set<() => void>();
const seenNotificationIds = new Set<string>();
let settingsVersion = 0;
let initPromise: Promise<void> | null = null;

function emit() {
  for (const listener of listeners) listener();
}

function updateState(patch: Partial<SocialNotificationsState>) {
  const next = { ...state, ...patch };
  next.unreadCount = next.notifications.reduce(
    (count, item) =>
      count +
      (!item.read && !(item.kind === "nudge" && !next.nudgeEnabled) ? 1 : 0),
    0
  );
  state = next;
  emit();
}

export function subscribeSocialNotifications(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSocialNotificationsState(): SocialNotificationsState {
  return state;
}

export function useSocialNotifications(): SocialNotificationsState {
  const [snapshot, setSnapshot] = useState<SocialNotificationsState>(getSocialNotificationsState);

  useEffect(() => {
    const unsubscribe = subscribeSocialNotifications(() => {
      setSnapshot(getSocialNotificationsState());
    });
    setSnapshot(getSocialNotificationsState());
    void initSocialNotifications();
    return unsubscribe;
  }, []);

  return snapshot;
}

// ── Persistence ──────────────────────────────────────────────────────────────

type LocalSettings = {
  social_notif_enabled: boolean;
  social_notif_sound_url: string | null;
  sound_name?: string | null;
};

function readLocalSettings(): LocalSettings | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    const url =
      typeof parsed.social_notif_sound_url === "string" && parsed.social_notif_sound_url.trim()
        ? parsed.social_notif_sound_url
        : null;
    const name =
      typeof parsed.sound_name === "string" && parsed.sound_name.trim()
        ? parsed.sound_name
        : deriveSoundName(url);
    return {
      social_notif_enabled: parsed.social_notif_enabled !== false,
      social_notif_sound_url: url,
      sound_name: name,
    };
  } catch {
    return null;
  }
}

function writeLocalSettings(settings: LocalSettings): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

function readLocalList(): SocialNotification[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const items: SocialNotification[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as Record<string, unknown>;
      const kind =
        item.kind === "gift" ||
        item.kind === "reaction" ||
        item.kind === "comment" ||
        item.kind === "nudge" ||
        item.kind === "scream" ||
        item.kind === "coffee" ||
        item.kind === "celebrate"
          ? item.kind
          : null;
      if (
        !kind ||
        typeof item.id !== "string" ||
        !item.id ||
        typeof item.message !== "string" ||
        typeof item.createdAt !== "string"
      ) {
        continue;
      }
      items.push({
        id: item.id,
        kind,
        senderId: typeof item.senderId === "string" ? item.senderId : "",
        senderName: typeof item.senderName === "string" ? item.senderName : "A friend",
        title:
          typeof item.title === "string" && item.title.trim() ? item.title.trim() : undefined,
        message: item.message,
        emoji:
          typeof item.emoji === "string" && item.emoji.trim() ? item.emoji.trim() : undefined,
        createdAt: item.createdAt,
        read: Boolean(item.read),
      });
    }
    return items.sort(sortNewestFirst).slice(0, LIST_LIMIT);
  } catch {
    return [];
  }
}

function writeLocalList(items: SocialNotification[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LIST_KEY, JSON.stringify(items.slice(0, LIST_LIMIT)));
  } catch {
    // Recent history is non-critical; notification delivery still works.
  }
}

function sortNewestFirst(a: SocialNotification, b: SocialNotification): number {
  return (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
}

function mergeNotificationLists(
  existing: SocialNotification[],
  incoming: SocialNotification[]
): SocialNotification[] {
  const map = new Map<string, SocialNotification>();
  for (const item of existing) map.set(item.id, item);
  for (const item of incoming) {
    if (!map.has(item.id)) map.set(item.id, item);
  }
  return Array.from(map.values()).sort(sortNewestFirst).slice(0, LIST_LIMIT);
}

function deriveSoundName(url: string | null): string | null {
  if (!url) return null;
  if (url.startsWith("data:")) return "Custom sound";
  try {
    const clean = url.split("?")[0];
    const rawName = decodeURIComponent(clean.split("/").pop() || "");
    if (!rawName) return "Custom sound";
    if (/^social-notif-\d+\./i.test(rawName)) return "Custom sound";
    return rawName;
  } catch {
    return "Custom sound";
  }
}

async function updateProfileSettings(patch: {
  social_notif_enabled?: boolean;
  social_notif_sound_url?: string | null;
}): Promise<string | null> {
  try {
    const sb = supabaseBrowser();
    const { data: authData, error: authError } = await sb.auth.getUser();
    if (authError || !authData.user) return "You need to be signed in.";
    const { error } = await sb.from("profiles").update(patch).eq("user_id", authData.user.id);
    if (error) {
      console.warn("[SocialNotifications] Could not save notification settings:", error.message);
      return error.message;
    }
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Could not save notification settings.";
  }
}

// ── Init ─────────────────────────────────────────────────────────────────────

export function initSocialNotifications(): Promise<void> {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const localSettings = readLocalSettings();
    const localList = readLocalList();

    const initialPatch: Partial<SocialNotificationsState> = {
      loaded: true,
      nudgeEnabled: readNudgeEnabled(),
    };
    if (localSettings) {
      initialPatch.enabled = localSettings.social_notif_enabled;
      initialPatch.soundUrl = localSettings.social_notif_sound_url;
      initialPatch.soundName = localSettings.sound_name ?? deriveSoundName(localSettings.social_notif_sound_url);
    }
    if (localList.length) {
      initialPatch.notifications = mergeNotificationLists(localList, state.notifications);
    }
    updateState(initialPatch);

    const versionAtStart = settingsVersion;
    try {
      const sb = supabaseBrowser();
      const { data: authData, error: authError } = await sb.auth.getUser();
      if (authError || !authData.user) return;

      const { data, error } = await sb
        .from("profiles")
        .select("social_notif_enabled,social_notif_sound_url")
        .eq("user_id", authData.user.id)
        .maybeSingle();

      if (error) {
        console.warn(
          "[SocialNotifications] Run supabase/social_notifications.sql to enable synced settings:",
          error.message
        );
        return;
      }
      if (!data || settingsVersion !== versionAtStart) return;

      const row = data as Record<string, unknown>;
      const remoteEnabled = typeof row.social_notif_enabled === "boolean" ? row.social_notif_enabled : state.enabled;
      const remoteUrl =
        typeof row.social_notif_sound_url === "string" && row.social_notif_sound_url.trim()
          ? row.social_notif_sound_url.trim()
          : null;

      const keepLocalFallback = !remoteUrl && Boolean(state.soundUrl?.startsWith("data:"));
      const nextUrl = keepLocalFallback ? state.soundUrl : remoteUrl;
      const nextName = nextUrl === state.soundUrl ? state.soundName : deriveSoundName(nextUrl);

      updateState({
        enabled: remoteEnabled,
        soundUrl: nextUrl,
        soundName: nextName,
      });
      writeLocalSettings({
        social_notif_enabled: remoteEnabled,
        social_notif_sound_url: nextUrl,
        sound_name: nextName,
      });
    } catch (error) {
      console.warn("[SocialNotifications] Failed to load cloud settings:", error);
    }
  })();

  return initPromise;
}

// ── Mute toggle ──────────────────────────────────────────────────────────────

export async function setSocialNotifEnabled(enabled: boolean): Promise<string | null> {
  settingsVersion += 1;
  if (!enabled) {
    clearSocialToasts();
    stopSocialSound();
  }
  updateState({ enabled });
  writeLocalSettings({
    social_notif_enabled: enabled,
    social_notif_sound_url: state.soundUrl,
    sound_name: state.soundName,
  });
  return updateProfileSettings({ social_notif_enabled: enabled });
}

export function setNudgeEnabled(enabled: boolean): void {
  if (!enabled) {
    clearNudgeToasts();
    stopNudgeSound();
  }
  writeNudgeEnabled(enabled);
  updateState({ nudgeEnabled: enabled });
}

// ── Sound upload / reset / test ──────────────────────────────────────────────

function fileExtension(file: File): string {
  const fromName = file.name.split(".").pop()?.toLowerCase() || "";
  if ((SOCIAL_NOTIF_ALLOWED_EXTENSIONS as readonly string[]).includes(fromName)) return fromName;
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

export function validateSocialNotificationSoundFile(file: File): string | null {
  if (!file || file.size <= 0) return "Choose an audio file to upload.";
  if (file.size > SOCIAL_NOTIF_SOUND_MAX_BYTES) {
    return "Sound file is too large. Maximum size is 3 MB.";
  }
  const ext = fileExtension(file);
  const extAllowed = (SOCIAL_NOTIF_ALLOWED_EXTENSIONS as readonly string[]).includes(ext);
  const mimeAllowed = isAllowedAudioMime(file.type);
  if (!extAllowed && !mimeAllowed) {
    return "Use an MP3, WAV, OGG, or M4A audio file.";
  }
  return null;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new Error("Could not read that sound file."));
    reader.readAsDataURL(file);
  });
}

export async function uploadSocialNotificationSound(file: File): Promise<UploadSocialSoundResult> {
  const validation = validateSocialNotificationSoundFile(file);
  if (validation) return { error: validation };

  const sb = supabaseBrowser();
  const { data: authData, error: authError } = await sb.auth.getUser();
  if (authError || !authData.user) {
    return { error: "You need to be signed in to upload a sound." };
  }
  const userId = authData.user.id;
  const ext = fileExtension(file);
  const path = `${userId}/social-notif-${Date.now()}.${ext}`;

  settingsVersion += 1;
  const previousUrl = state.soundUrl;
  const previousName = state.soundName;

  let url = "";
  let source: "cloud" | "local" = "cloud";
  let warning: string | null = null;

  try {
    const { error: uploadError } = await sb.storage.from("avatars").upload(path, file, {
      upsert: true,
      cacheControl: "3600",
      contentType: file.type || undefined,
    });
    if (uploadError) {
      console.warn("[SocialNotifications] Storage upload failed; trying local fallback:", uploadError.message);
    } else {
      const { data: publicData } = sb.storage.from("avatars").getPublicUrl(path);
      if (publicData?.publicUrl) url = publicData.publicUrl;
    }
  } catch (error) {
    console.warn("[SocialNotifications] Storage upload threw; trying local fallback:", error);
  }

  if (!url) {
    source = "local";
    try {
      const dataUrl = await readFileAsDataUrl(file);
      if (!dataUrl) return { error: "Could not read that sound file." };
      if (dataUrl.length > 4_500_000) {
        return {
          error:
            "Cloud storage upload failed and the file is too large to save locally. Try a shorter sound under 3 MB.",
        };
      }
      url = dataUrl;
      warning = "Cloud storage upload was unavailable, so the sound was saved on this device.";
    } catch (error) {
      return {
        error: error instanceof Error ? error.message : "Could not read that sound file.",
      };
    }
  }

  const name = file.name || deriveSoundName(url) || "Custom sound";
  updateState({ soundUrl: url, soundName: name });
  const savedLocally = writeLocalSettings({
    social_notif_enabled: state.enabled,
    social_notif_sound_url: url,
    sound_name: name,
  });
  if (!savedLocally) {
    updateState({ soundUrl: previousUrl, soundName: previousName });
    return { error: "Could not save the sound on this device. Browser storage may be full." };
  }

  const dbError = await updateProfileSettings({ social_notif_sound_url: url });
  if (dbError) {
    warning = warning
      ? `${warning} Profile sync also failed.`
      : "Sound uploaded, but profile sync failed. It will still play on this device.";
  }

  return { error: null, url, name, source, warning };
}

export async function resetSocialNotificationSound(): Promise<string | null> {
  settingsVersion += 1;
  const previousUrl = state.soundUrl;
  stopSocialSound();
  updateState({ soundUrl: null, soundName: null });
  writeLocalSettings({
    social_notif_enabled: state.enabled,
    social_notif_sound_url: null,
    sound_name: null,
  });

  if (previousUrl && !previousUrl.startsWith("data:")) {
    try {
      const marker = "/storage/v1/object/public/avatars/";
      const index = previousUrl.indexOf(marker);
      if (index >= 0) {
        const oldPath = decodeURIComponent(
          previousUrl.slice(index + marker.length).split("?")[0]
        );
        if (oldPath) {
          void supabaseBrowser().storage.from("avatars").remove([oldPath]).catch(() => {});
        }
      }
    } catch {
      // Best-effort cleanup only.
    }
  }

  return updateProfileSettings({ social_notif_sound_url: null });
}

// ── Audio (social-only; completely independent from Pomodoro alarm audio) ─────

let socialAudioCtx: AudioContext | null = null;
let activeCustomAudio: HTMLAudioElement | null = null;
let activeCustomAbort: AbortController | null = null;
let activeSocialBridge: AvatarSoundBridge | null = null;
let audioUnlockInstalled = false;

function getSocialAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (socialAudioCtx) return socialAudioCtx;
  try {
    const Ctor =
      window.AudioContext ||
      (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    socialAudioCtx = new Ctor();
    return socialAudioCtx;
  } catch {
    return null;
  }
}

export async function unlockSocialNotificationAudio(): Promise<void> {
  const ctx = getSocialAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch {
      // Will retry on a later gesture.
    }
  }
}

function installSocialAudioUnlock() {
  if (typeof window === "undefined" || audioUnlockInstalled) return;
  audioUnlockInstalled = true;
  const unlock = () => void unlockSocialNotificationAudio();
  window.addEventListener("pointerdown", unlock, { passive: true });
  window.addEventListener("keydown", unlock);
}

function stopSocialSound() {
  if (activeSocialBridge) {
    const bridge = activeSocialBridge;
    activeSocialBridge = null;
    bridge.finish("error");
  }
  if (activeCustomAbort) {
    activeCustomAbort.abort();
    activeCustomAbort = null;
  }
  if (activeCustomAudio) {
    try {
      activeCustomAudio.pause();
      activeCustomAudio.currentTime = 0;
    } catch {
      // Ignore audio element cleanup errors.
    }
    activeCustomAudio = null;
  }
}

async function playCustomSoundUrl(
  url: string,
  bridge?: AvatarSoundBridge | null
): Promise<boolean> {
  let controller: AbortController | null = null;
  let audio: HTMLAudioElement | null = null;
  const cleanup = () => {
    if (controller && activeCustomAbort === controller) activeCustomAbort = null;
    if (audio && activeCustomAudio === audio) activeCustomAudio = null;
    controller?.abort();
  };
  try {
    stopSocialSound();
    audio = new Audio(url);
    audio.preload = "auto";
    audio.volume = 0.8;
    activeCustomAudio = audio;
    controller = new AbortController();
    const { signal } = controller;
    activeCustomAbort = controller;
    let durationReported = false;
    let pendingDurationMs: number | null = null;
    let started = false;
    let errorReported = false;
    let endedReported = false;
    const reportStarted = () => {
      if (started || errorReported) return;
      started = true;
      if (bridge) activeSocialBridge = bridge;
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
        if (activeSocialBridge === bridge) activeSocialBridge = null;
        bridge?.onEnded();
      },
      { once: true, signal }
    );
    audio.addEventListener(
      "error",
      () => {
        if (errorReported) return;
        errorReported = true;
        cleanup();
        if (activeSocialBridge === bridge) activeSocialBridge = null;
        bridge?.onError();
      },
      { once: true, signal }
    );
    await audio.play();
    if (activeCustomAbort !== controller) return false;
    reportStarted();
    return true;
  } catch (error) {
    cleanup();
    if (activeSocialBridge === bridge) activeSocialBridge = null;
    bridge?.onError();
    console.warn("[SocialNotifications] Custom sound playback failed; using chime:", error);
    return false;
  }
}

function playBuiltInChime() {
  const ctx = getSocialAudioContext();
  if (!ctx) return;
  void ctx.resume().catch(() => {});
  const start = ctx.currentTime + 0.02;
  const master = ctx.createGain();
  master.gain.value = 0.16;
  master.connect(ctx.destination);

  const notes: Array<{ frequency: number; offset: number; duration: number }> = [
    { frequency: 880, offset: 0, duration: 0.22 },
    { frequency: 1174.66, offset: 0.14, duration: 0.28 },
    { frequency: 1396.91, offset: 0.28, duration: 0.42 },
  ];

  for (const note of notes) {
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(note.frequency, start + note.offset);
    gain.gain.setValueAtTime(0.0001, start + note.offset);
    gain.gain.exponentialRampToValueAtTime(0.55, start + note.offset + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + note.offset + note.duration);
    oscillator.connect(gain);
    gain.connect(master);
    oscillator.start(start + note.offset);
    oscillator.stop(start + note.offset + note.duration + 0.05);
  }
}

export async function playSocialNotificationSound(options?: {
  force?: boolean;
  syncAvatar?: boolean;
}): Promise<void> {
  if (!options?.force && !state.enabled) return;
  const url = state.soundUrl;
  if (url) {
    const bridge = options?.syncAvatar
      ? createAvatarSoundBridge()
      : null;
    const played = await playCustomSoundUrl(url, bridge);
    if (played) return;
  }
  playBuiltInChime();
}

export async function previewSocialNotificationSound(): Promise<void> {
  await unlockSocialNotificationAudio();
  await playSocialNotificationSound({ force: true });
}

// ── Browser notifications ────────────────────────────────────────────────────

export function getBrowserNotificationPermission(): BrowserNotificationPermission {
  if (typeof window === "undefined" || typeof Notification === "undefined") return "unsupported";
  try {
    return Notification.permission;
  } catch {
    return "unsupported";
  }
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (typeof window === "undefined" || typeof Notification === "undefined") return "unsupported";
  try {
    return await Notification.requestPermission();
  } catch {
    return getBrowserNotificationPermission();
  }
}

function fireBrowserNotification(notification: SocialNotification) {
  const alertsEnabled =
    notification.kind === "nudge" ? state.nudgeEnabled : state.enabled;
  if (!alertsEnabled) return;
  if (typeof window === "undefined" || typeof Notification === "undefined") return;
  if (!document.hidden) return;
  let permission: NotificationPermission;
  try {
    permission = Notification.permission;
  } catch {
    return;
  }
  if (permission !== "granted") return;

  try {
    const title =
      notification.title ??
      (notification.kind === "nudge"
        ? "👋 Study nudge from a friend"
        : notification.kind === "gift"
          ? "🎁 New gift on MinaFlow"
          : notification.kind === "reaction"
            ? "New reaction on MinaFlow"
            : notification.kind === "scream"
              ? "😱 Scream on MinaFlow"
              : notification.kind === "coffee"
                ? "☕ Coffee break on MinaFlow"
                : notification.kind === "celebrate"
                  ? "🎉 Celebration on MinaFlow"
                  : "New support message on MinaFlow");
    const browserNotification = new Notification(title, {
      body: notification.message,
      tag: notification.id,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      silent: true,
    });
    browserNotification.onclick = () => {
      try {
        window.focus();
        browserNotification.close();
        if (notification.kind === "nudge") {
          window.location.assign("/pomodoro");
        }
      } catch {
        // Ignore focus errors.
      }
    };
  } catch (error) {
    console.warn("[SocialNotifications] Browser notification failed:", error);
  }
}

// ── Toasts and notification list ─────────────────────────────────────────────

const toastTimers = new Map<string, ReturnType<typeof setTimeout>>();

function clearSocialToasts() {
  for (const timer of toastTimers.values()) clearTimeout(timer);
  toastTimers.clear();
  if (state.toasts.length) updateState({ toasts: [] });
}

function clearNudgeToasts() {
  let changed = false;
  for (const toast of state.toasts) {
    if (toast.kind !== "nudge") continue;
    const timer = toastTimers.get(toast.id);
    if (timer) {
      clearTimeout(timer);
      toastTimers.delete(toast.id);
    }
    changed = true;
  }
  if (changed) {
    updateState({ toasts: state.toasts.filter((toast) => toast.kind !== "nudge") });
  }
}

export function dismissSocialToast(id: string) {
  const timer = toastTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    toastTimers.delete(id);
  }
  if (!state.toasts.some((toast) => toast.id === id)) return;
  updateState({ toasts: state.toasts.filter((toast) => toast.id !== id) });
}

function showSocialToast(notification: SocialNotification) {
  const toast: SocialNotificationToast = {
    id: `toast-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    notificationId: notification.id,
    kind: notification.kind,
    title: notification.title,
    message: notification.message,
  };
  const next = [...state.toasts.slice(-2), toast];
  updateState({ toasts: next });
  const timer = setTimeout(() => {
    toastTimers.delete(toast.id);
    dismissSocialToast(toast.id);
  }, 6000);
  toastTimers.set(toast.id, timer);
}

export function markSocialNotificationRead(id: string) {
  if (!state.notifications.some((item) => item.id === id && !item.read)) return;
  const next = state.notifications.map((item) =>
    item.id === id ? { ...item, read: true } : item
  );
  updateState({ notifications: next });
  writeLocalList(next);
}

export function markAllSocialNotificationsRead() {
  if (!state.notifications.some((item) => !item.read)) return;
  const next = state.notifications.map((item) =>
    item.read ? item : { ...item, read: true }
  );
  updateState({ notifications: next });
  writeLocalList(next);
}

const effectTimers = new Map<string, ReturnType<typeof setTimeout>>();
const effectFadeTimers = new Map<string, ReturnType<typeof setTimeout>>();
const EFFECT_FADE_MS = 220;
const COFFEE_FALLBACK_DURATION_MS = 4000;
const COFFEE_DURATION_PADDING_MS = 300;

function clearEffectDismissTimer(id: string) {
  const timer = effectTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    effectTimers.delete(id);
  }
}

function removePrivatePairEffect(id: string) {
  if (!state.effects.some((effect) => effect.id === id)) return;
  updateState({ effects: state.effects.filter((effect) => effect.id !== id) });
}

function scheduleEffectDismiss(id: string, delayMs: number) {
  if (!state.effects.some((effect) => effect.id === id && !effect.closing)) return;
  clearEffectDismissTimer(id);
  const timer = setTimeout(() => {
    effectTimers.delete(id);
    dismissPrivatePairEffect(id);
  }, Math.max(0, delayMs));
  effectTimers.set(id, timer);
}

export function dismissPrivatePairEffect(id: string) {
  clearEffectDismissTimer(id);
  const effect = state.effects.find((item) => item.id === id);
  if (!effect) return;
  if (effect.kind === "coffee") stopNudgeSound();
  if (effect.closing) return;
  updateState({
    effects: state.effects.map((item) =>
      item.id === id ? { ...item, closing: true } : item
    ),
  });
  const existingFade = effectFadeTimers.get(id);
  if (existingFade) clearTimeout(existingFade);
  const fadeTimer = setTimeout(() => {
    effectFadeTimers.delete(id);
    removePrivatePairEffect(id);
  }, EFFECT_FADE_MS);
  effectFadeTimers.set(id, fadeTimer);
}

function pushPrivatePairEffect(
  kind: PrivatePairEffectKind,
  senderName: string | undefined,
  durationMs: number
): string {
  const id = `effect-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const effect: PrivatePairEffect = { id, kind, senderName };
  updateState({ effects: [...state.effects.slice(-2), effect] });
  scheduleEffectDismiss(id, durationMs);
  return id;
}

export function triggerPrivatePairEffect(
  kind: PrivatePairEffectKind,
  senderName?: string
) {
  if (kind === "coffee") {
    const id = pushPrivatePairEffect("coffee", senderName, COFFEE_FALLBACK_DURATION_MS);
    const scheduleFallback = () =>
      scheduleEffectDismiss(id, COFFEE_FALLBACK_DURATION_MS);
    let errorReported = false;
    void playCoffeeSound({
      allowPrivateDefault: true,
      onDuration: (durationMs) => {
        if (!Number.isFinite(durationMs) || durationMs <= 0) return;
        scheduleEffectDismiss(id, durationMs + COFFEE_DURATION_PADDING_MS);
      },
      onEnded: () => dismissPrivatePairEffect(id),
      onError: () => {
        if (errorReported) return;
        errorReported = true;
        scheduleFallback();
      },
    })
      .then((played) => {
        if (!played) scheduleFallback();
      })
      .catch((error) => {
        console.warn("[Coffee Break] Sound playback failed:", error);
        scheduleFallback();
      });
    return;
  }

  if (kind === "scream") {
    pushPrivatePairEffect(kind, senderName, PRIVATE_PAIR_EFFECT_DURATION_MS);
    void playScreamSound({ allowPrivateDefault: true }).catch((error) => {
      console.warn("[Scream] Sound playback failed:", error);
    });
    return;
  }

  pushPrivatePairEffect(kind, senderName, PRIVATE_PAIR_EFFECT_DURATION_MS);
  if (kind === "celebrate") {
    void playCelebrateSound({ allowPrivateDefault: true }).catch((error) => {
      console.warn("[Celebrate] Sound playback failed:", error);
    });
  }
}

function addNotification(notification: SocialNotification, live: boolean) {
  if (state.notifications.some((item) => item.id === notification.id)) return;
  seenNotificationIds.add(notification.id);
  const next = [notification, ...state.notifications].sort(sortNewestFirst).slice(0, LIST_LIMIT);
  updateState({ notifications: next });
  writeLocalList(next);

  if (live) {
    if (notification.kind === "nudge") {
      if (state.nudgeEnabled) {
        showSocialToast(notification);
        fireBrowserNotification(notification);
        void isPrivatePairWith(notification.senderId)
          .then((allowed) => playNudgeSound({ allowPrivateDefault: allowed }))
          .catch((error) => {
            console.warn("[Nudge] Incoming nudge sound failed:", error);
          });
      }
    } else if (
      notification.kind === "scream" ||
      notification.kind === "coffee" ||
      notification.kind === "celebrate"
    ) {
      const kind = notification.kind;
      void isPrivatePairWith(notification.senderId)
        .then((allowed) => {
          if (!allowed || !state.enabled) return;
          showSocialToast(notification);
          fireBrowserNotification(notification);
          triggerPrivatePairEffect(kind, notification.senderName);
        })
        .catch((error) => {
          console.warn("[PrivatePair] Incoming action effect failed:", error);
        });
    } else if (state.enabled) {
      showSocialToast(notification);
      fireBrowserNotification(notification);
      if (notification.kind === "reaction" && notification.emoji === "😭") {
        void playCryReactionSound({ force: true }).catch((error) => {
          console.warn("[Cry] Incoming reaction sound failed:", error);
        });
      } else {
        void playSocialNotificationSound({
          syncAvatar: notification.kind === "reaction",
        });
      }
    }
    notifySocialUpdated();
  }
}

// ── Row parsing and sender name cache ────────────────────────────────────────

type ParsedGift = {
  id: string;
  senderId: string;
  receiverId: string;
  amount: number;
  currencyEmoji: string;
  message: string;
  createdAt: string;
};

type ParsedInteraction = {
  id: string;
  senderId: string;
  targetUserId: string;
  type: "reaction" | "comment" | "nudge" | "scream" | "coffee" | "celebrate";
  emoji: string;
  comment: string;
  createdAt: string;
};

const senderNameCache = new Map<string, string>();

async function resolveSenderName(senderId: string): Promise<string> {
  const cached = senderNameCache.get(senderId);
  if (cached) return cached;
  try {
    const { data, error } = await supabaseBrowser()
      .from("profiles")
      .select("display_name")
      .eq("user_id", senderId)
      .maybeSingle();
    if (!error && data && typeof (data as { display_name?: unknown }).display_name === "string") {
      const name = (data as { display_name: string }).display_name.trim();
      if (name) {
        if (senderNameCache.size > 200) senderNameCache.clear();
        senderNameCache.set(senderId, name);
        return name;
      }
    }
  } catch {
    // Fall back to a neutral name below.
  }
  return "A friend";
}

async function fetchSenderNames(senderIds: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const missing: string[] = [];
  for (const id of senderIds) {
    if (names.has(id)) continue;
    const cached = senderNameCache.get(id);
    if (cached) {
      names.set(id, cached);
    } else if (!missing.includes(id)) {
      missing.push(id);
    }
  }
  if (!missing.length) return names;

  try {
    const { data, error } = await supabaseBrowser()
      .from("profiles")
      .select("user_id,display_name")
      .in("user_id", missing);
    if (!error && Array.isArray(data)) {
      for (const row of data as Array<Record<string, unknown>>) {
        const id = typeof row.user_id === "string" ? row.user_id : "";
        const name = typeof row.display_name === "string" ? row.display_name.trim() : "";
        if (id && name) {
          if (senderNameCache.size > 200) senderNameCache.clear();
          senderNameCache.set(id, name);
          names.set(id, name);
        }
      }
    }
  } catch {
    // Neutral fallback name is used for any unresolved sender.
  }
  return names;
}

function parseGiftRow(row: Record<string, unknown>): ParsedGift | null {
  const id = typeof row.id === "string" ? row.id : "";
  const senderId = typeof row.sender_id === "string" ? row.sender_id : "";
  const receiverId = typeof row.receiver_id === "string" ? row.receiver_id : "";
  const createdAt = typeof row.created_at === "string" ? row.created_at : "";
  if (!id || !senderId || !receiverId || !createdAt) return null;
  const rawAmount = Number(row.amount);
  const amount = Number.isFinite(rawAmount) && rawAmount > 0 ? Math.round(rawAmount) : 1;
  const currencyEmoji =
    typeof row.currency_emoji === "string" && row.currency_emoji.trim()
      ? row.currency_emoji.trim()
      : "⭐";
  const message = normalizeGiftMessage(row.message);
  return { id, senderId, receiverId, amount, currencyEmoji, message, createdAt };
}

function parseInteractionRow(row: Record<string, unknown>): ParsedInteraction | null {
  const id = typeof row.id === "string" ? row.id : "";
  const senderId = typeof row.sender_id === "string" ? row.sender_id : "";
  const targetUserId = typeof row.target_user_id === "string" ? row.target_user_id : "";
  const createdAt = typeof row.created_at === "string" ? row.created_at : "";
  const type =
    row.type === "reaction" ||
    row.type === "comment" ||
    row.type === "scream" ||
    row.type === "coffee" ||
    row.type === "celebrate"
      ? row.type
      : null;
  if (!id || !senderId || !targetUserId || !createdAt || !type) return null;
  const emoji = typeof row.emoji === "string" ? row.emoji.trim() : "";
  const comment = typeof row.comment === "string" ? row.comment.trim() : "";
  if (type === "scream" || type === "coffee" || type === "celebrate") {
    return {
      id,
      senderId,
      targetUserId,
      type,
      emoji: type === "scream" ? "😱" : type === "coffee" ? "☕" : "🎉",
      comment: "",
      createdAt,
    };
  }
  if (type === "comment") {
    if (!comment) return null;
    const nudgeMessage = parseNudgeComment(comment);
    if (nudgeMessage) {
      return {
        id,
        senderId,
        targetUserId,
        type: "nudge",
        emoji: "👋",
        comment: nudgeMessage,
        createdAt,
      };
    }
  }
  return {
    id,
    senderId,
    targetUserId,
    type,
    emoji: emoji || "🔥",
    comment,
    createdAt,
  };
}

function buildGiftNotification(
  gift: ParsedGift,
  senderName: string,
  read: boolean
): SocialNotification {
  return {
    id: `gift:${gift.id}`,
    kind: "gift",
    senderId: gift.senderId,
    senderName,
    title: `New gift from ${senderName}`,
    message: formatGiftNotificationBody(gift.amount, gift.currencyEmoji, gift.message),
    createdAt: gift.createdAt,
    read,
  };
}

function buildInteractionNotification(
  interaction: ParsedInteraction,
  senderName: string,
  read: boolean
): SocialNotification {
  if (interaction.type === "nudge") {
    return {
      id: `interaction:${interaction.id}`,
      kind: "nudge",
      senderId: interaction.senderId,
      senderName,
      message: `👋 ${senderName} nudged you: ${interaction.comment}`,
      createdAt: interaction.createdAt,
      read,
    };
  }
  if (
    interaction.type === "scream" ||
    interaction.type === "coffee" ||
    interaction.type === "celebrate"
  ) {
    const title =
      interaction.type === "scream"
        ? "Scream"
        : interaction.type === "coffee"
          ? "Coffee Break"
          : "Celebrate";
    const message =
      interaction.type === "scream"
        ? `😱 ${senderName} sent you a scream!`
        : interaction.type === "coffee"
          ? `☕ ${senderName} invites you for a coffee break!`
          : `🎉 ${senderName} sent you a celebration!`;
    return {
      id: `interaction:${interaction.id}`,
      kind: interaction.type,
      senderId: interaction.senderId,
      senderName,
      title,
      message,
      createdAt: interaction.createdAt,
      read,
    };
  }
  const message =
    interaction.type === "reaction"
      ? `${interaction.emoji} ${senderName} reacted to you`
      : `💬 ${senderName}: ${interaction.comment}`;
  return {
    id: `interaction:${interaction.id}`,
    kind: interaction.type,
    senderId: interaction.senderId,
    senderName,
    message,
    emoji: interaction.type === "reaction" ? interaction.emoji : undefined,
    createdAt: interaction.createdAt,
    read,
  };
}

// ── Realtime + polling engine ────────────────────────────────────────────────

export async function startSocialNotificationsEngine(): Promise<() => void> {
  await initSocialNotifications();

  const sb = supabaseBrowser();
  let userId: string | null = null;
  try {
    const { data } = await sb.auth.getUser();
    userId = data.user?.id ?? null;
  } catch {
    userId = null;
  }
  if (!userId) return () => {};

  const uid = userId;
  installSocialAudioUnlock();
  installNudgeAudioUnlock();

  for (const item of state.notifications) seenNotificationIds.add(item.id);

  let stopped = false;
  let polling = false;
  let warningLogged = false;
  let pollCursor = new Date(Date.now() - 5000).toISOString();

  function advanceCursor(createdAt: string) {
    const timestamp = Date.parse(createdAt);
    if (!Number.isFinite(timestamp)) return;
    const candidate = new Date(Math.max(0, timestamp - 2000)).toISOString();
    if (candidate > pollCursor) pollCursor = candidate;
  }

  async function deliverGift(gift: ParsedGift, read = false) {
    const notificationId = `gift:${gift.id}`;
    if (seenNotificationIds.has(notificationId)) return;
    seenNotificationIds.add(notificationId);
    advanceCursor(gift.createdAt);
    const senderName = await resolveSenderName(gift.senderId);
    if (stopped) return;
    addNotification(buildGiftNotification(gift, senderName, read), !read);
  }

  async function isDeliverableInteraction(interaction: ParsedInteraction): Promise<boolean> {
    if (
      interaction.type === "scream" ||
      interaction.type === "coffee" ||
      interaction.type === "celebrate"
    ) {
      return isPrivatePairWith(interaction.senderId);
    }
    return true;
  }

  async function deliverInteraction(interaction: ParsedInteraction, read = false) {
    const notificationId = `interaction:${interaction.id}`;
    if (seenNotificationIds.has(notificationId)) return;
    if (!(await isDeliverableInteraction(interaction))) return;
    seenNotificationIds.add(notificationId);
    advanceCursor(interaction.createdAt);
    const senderName = await resolveSenderName(interaction.senderId);
    if (stopped) return;
    addNotification(buildInteractionNotification(interaction, senderName, read), !read);
  }

  // Load recent history into the dropdown list without firing stale alerts.
  try {
    const [giftRes, interactionRes] = await Promise.all([
      sb
        .from("gifts")
        .select("id,sender_id,receiver_id,amount,currency_emoji,message,created_at")
        .eq("receiver_id", uid)
        .order("created_at", { ascending: false })
        .limit(15),
      sb
        .from("friend_interactions")
        .select("id,target_user_id,sender_id,type,emoji,comment,created_at")
        .eq("target_user_id", uid)
        .order("created_at", { ascending: false })
        .limit(15),
    ]);

    if (giftRes.error || interactionRes.error) {
      if (!warningLogged) {
        warningLogged = true;
        console.warn(
          "[SocialNotifications] History fetch unavailable:",
          giftRes.error?.message || interactionRes.error?.message
        );
      }
    }

    const gifts = Array.isArray(giftRes.data)
      ? giftRes.data
          .map((row) => parseGiftRow(row as Record<string, unknown>))
          .filter((row): row is ParsedGift => Boolean(row && row.receiverId === uid && row.senderId !== uid))
      : [];
    const interactions = Array.isArray(interactionRes.data)
      ? interactionRes.data
          .map((row) => parseInteractionRow(row as Record<string, unknown>))
          .filter((row): row is ParsedInteraction =>
            Boolean(row && row.targetUserId === uid && row.senderId !== uid)
          )
      : [];

    const names = await fetchSenderNames([
      ...gifts.map((gift) => gift.senderId),
      ...interactions.map((item) => item.senderId),
    ]);
    const history: SocialNotification[] = [];
    for (const gift of gifts) {
      const notificationId = `gift:${gift.id}`;
      seenNotificationIds.add(notificationId);
      if (state.notifications.some((item) => item.id === notificationId)) continue;
      history.push(
        buildGiftNotification(
          gift,
          names.get(gift.senderId) ?? senderNameCache.get(gift.senderId) ?? "A friend",
          true
        )
      );
    }
    for (const interaction of interactions) {
      if (!(await isDeliverableInteraction(interaction))) continue;
      const notificationId = `interaction:${interaction.id}`;
      seenNotificationIds.add(notificationId);
      if (state.notifications.some((item) => item.id === notificationId)) continue;
      history.push(
        buildInteractionNotification(
          interaction,
          names.get(interaction.senderId) ?? senderNameCache.get(interaction.senderId) ?? "A friend",
          true
        )
      );
    }
    if (history.length) {
      const merged = mergeNotificationLists(state.notifications, history);
      updateState({ notifications: merged });
      writeLocalList(merged);
    }

    const newest = [...gifts, ...interactions]
      .map((item) => Date.parse(item.createdAt))
      .filter((value) => Number.isFinite(value))
      .sort((a, b) => b - a)[0];
    if (typeof newest === "number") {
      pollCursor = new Date(Math.max(0, newest - 2000)).toISOString();
    }
  } catch (error) {
    if (!warningLogged) {
      warningLogged = true;
      console.warn("[SocialNotifications] Could not load recent interactions:", error);
    }
  }

  const handleLiveGift = async (row: Record<string, unknown>) => {
    if (stopped) return;
    const gift = parseGiftRow(row);
    if (!gift || gift.receiverId !== uid || gift.senderId === uid) return;
    await deliverGift(gift);
  };

  const handleLiveInteraction = async (row: Record<string, unknown>) => {
    if (stopped) return;
    const interaction = parseInteractionRow(row);
    if (!interaction || interaction.targetUserId !== uid || interaction.senderId === uid) return;
    await deliverInteraction(interaction);
  };

  async function pollNow() {
    if (stopped || polling || document.hidden) return;
    polling = true;
    try {
      const [giftRes, interactionRes] = await Promise.all([
        sb
          .from("gifts")
          .select("id,sender_id,receiver_id,amount,currency_emoji,message,created_at")
          .eq("receiver_id", uid)
          .gte("created_at", pollCursor)
          .order("created_at", { ascending: true })
          .limit(50),
        sb
          .from("friend_interactions")
          .select("id,target_user_id,sender_id,type,emoji,comment,created_at")
          .eq("target_user_id", uid)
          .gte("created_at", pollCursor)
          .order("created_at", { ascending: true })
          .limit(50),
      ]);

      if (giftRes.error || interactionRes.error) {
        if (!warningLogged) {
          warningLogged = true;
          console.warn(
            "[SocialNotifications] Polling unavailable:",
            giftRes.error?.message || interactionRes.error?.message
          );
        }
        return;
      }

      const gifts = Array.isArray(giftRes.data)
        ? giftRes.data
            .map((row) => parseGiftRow(row as Record<string, unknown>))
            .filter((row): row is ParsedGift => Boolean(row && row.receiverId === uid && row.senderId !== uid))
        : [];
      const interactions = Array.isArray(interactionRes.data)
        ? interactionRes.data
            .map((row) => parseInteractionRow(row as Record<string, unknown>))
            .filter((row): row is ParsedInteraction =>
              Boolean(row && row.targetUserId === uid && row.senderId !== uid)
            )
        : [];

      type PollItem =
        | { kind: "gift"; createdAt: string; gift: ParsedGift }
        | { kind: "interaction"; createdAt: string; interaction: ParsedInteraction };
      const items: PollItem[] = [
        ...gifts.map((gift) => ({ kind: "gift" as const, createdAt: gift.createdAt, gift })),
        ...interactions.map((interaction) => ({
          kind: "interaction" as const,
          createdAt: interaction.createdAt,
          interaction,
        })),
      ].sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));

      if (!items.length) {
        const fresh = new Date(Date.now() - 5000).toISOString();
        if (fresh > pollCursor) pollCursor = fresh;
        return;
      }

      let maxCreated = 0;
      for (const item of items) {
        const timestamp = Date.parse(item.createdAt);
        if (Number.isFinite(timestamp) && timestamp > maxCreated) maxCreated = timestamp;
        if (stopped) return;
        if (item.kind === "gift") {
          await deliverGift(item.gift);
        } else {
          await deliverInteraction(item.interaction);
        }
      }
      if (maxCreated > 0) {
        pollCursor = new Date(Math.max(0, maxCreated - 2000)).toISOString();
      }
    } catch (error) {
      if (!warningLogged) {
        warningLogged = true;
        console.warn("[SocialNotifications] Polling failed:", error);
      }
    } finally {
      polling = false;
    }
  }

  const channel = sb
    .channel(`social-notifications:${uid}`)
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "gifts",
        filter: `receiver_id=eq.${uid}`,
      },
      (payload) => {
        void handleLiveGift(payload.new as Record<string, unknown>);
      }
    )
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "friend_interactions",
        filter: `target_user_id=eq.${uid}`,
      },
      (payload) => {
        void handleLiveInteraction(payload.new as Record<string, unknown>);
      }
    )
    .subscribe((status) => {
      if (stopped) return;
      updateState({ realtimeConnected: status === "SUBSCRIBED" });
      if (status === "SUBSCRIBED") void pollNow();
    });

  const pollTimer = window.setInterval(() => {
    if (document.visibilityState === "visible") void pollNow();
  }, POLL_INTERVAL_MS);

  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") void pollNow();
  };
  const onFocus = () => {
    if (document.visibilityState === "visible") void pollNow();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("focus", onFocus);
  void pollNow();

  return () => {
    stopped = true;
    window.clearInterval(pollTimer);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("focus", onFocus);
    try {
      void sb.removeChannel(channel);
    } catch {
      // Channel may already be closed.
    }
    if (state.realtimeConnected) updateState({ realtimeConnected: false });
  };
}
