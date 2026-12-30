"use client";

import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { isPetSoundDefaultAllowedEmail } from "@/lib/petSound";

export type PetDisplayMode = "animated" | "photo";

export const EXCLUSIVE_DOG_PET_TYPE = "my_dog";
const LEGACY_EXCLUSIVE_DOG_PET_TYPE = "my-dog";
export const BUNDOQ_PIXEL_PET_TYPE = "bundoq_pixel";
const BUNDOQ_PIXEL_EMAILS = new Set(["naimmina464@gmail.com", "claraaa17aa@gmail.com"]);

export function isExclusiveDogPetType(type: string | null | undefined): boolean {
  const value = (type ?? "").trim();
  return value === EXCLUSIVE_DOG_PET_TYPE || value === LEGACY_EXCLUSIVE_DOG_PET_TYPE;
}

export function isBundoqPixelPetType(type: string | null | undefined): boolean {
  return (type ?? "").trim() === BUNDOQ_PIXEL_PET_TYPE;
}

export function isBundoqPixelAllowedEmail(email: string | null | undefined): boolean {
  return BUNDOQ_PIXEL_EMAILS.has((email ?? "").trim().toLowerCase());
}

export type GamificationState = {
  loaded: boolean;
  name: string;
  avatarUrl: string | null;
  coverUrl: string | null;
  petType: string;
  petName: string;
  petImageUrl: string | null;
  petDisplayMode: PetDisplayMode;
  companionVisible: boolean;
  canUseExclusiveDog: boolean;
  canUseBundoqPixel: boolean;
  petSoundDefaultAllowed: boolean;
  currencyEmoji: string;
  points: number;
  streak: number;
  lastActiveDate: string | null;
  modalOpen: boolean;
};

export type PointsToast = {
  id: number;
  amount: number;
  text: string;
  label: string;
};

const STORAGE_KEY = "minaflow.gamification.v1";
const SUBTASK_REWARD_KEY = "minaflow.subtaskRewards.v1";
export const DEFAULT_CURRENCY_EMOJI = "⭐";

function readSubtaskRewardsLocal(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(SUBTASK_REWARD_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!key) continue;
      if (value === true) {
        result[key] = 1;
        continue;
      }
      const n = Number(value);
      if (Number.isFinite(n) && n > 0) result[key] = Math.round(n);
    }
    return result;
  } catch {
    return {};
  }
}

function saveSubtaskRewardsLocal() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SUBTASK_REWARD_KEY, JSON.stringify(subtaskRewards));
  } catch {
    /* quota or private mode */
  }
}

let subtaskRewards: Record<string, number> = readSubtaskRewardsLocal();
let subtaskRewardsReady = false;

function mergeSubtaskRewards(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  let changed = false;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key) continue;
    const amount =
      value === true ? 1 : Math.round(Number(value));
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const current = subtaskRewards[key];
    const missing = current === undefined;
    const replaceLegacySeed = current === 1 && amount !== 1;
    if (missing || replaceLegacySeed) {
      subtaskRewards[key] = amount;
      changed = true;
    }
  }
  if (changed) saveSubtaskRewardsLocal();
}

const INITIAL: GamificationState = {
  loaded: false,
  name: "User",
  avatarUrl: null,
  coverUrl: null,
  petType: "puppy",
  petName: "Buddy",
  petImageUrl: null,
  petDisplayMode: "animated",
  companionVisible: true,
  canUseExclusiveDog: false,
  canUseBundoqPixel: false,
  petSoundDefaultAllowed: false,
  currencyEmoji: DEFAULT_CURRENCY_EMOJI,
  points: 0,
  streak: 0,
  lastActiveDate: null,
  modalOpen: false,
};

let memoryState: GamificationState = { ...INITIAL };
let mutationCount = 0;
let currentUserEmail: string | null = null;
const listeners = new Set<() => void>();

export function getState() {
  return memoryState;
}

export function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function emit() {
  listeners.forEach((fn) => fn());
}

function localIso(d = new Date()) {
  try {
    return d.toLocaleDateString("en-CA");
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

function prevDayIso() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return localIso(d);
}

function effectiveStreak(rawStreak: number, lastActiveDate: string | null, today: string) {
  if (!lastActiveDate) return 0;
  if (lastActiveDate === today || lastActiveDate === prevDayIso()) {
    return Math.max(0, Math.round(rawStreak));
  }
  return 0;
}

type Cached = Pick<
  GamificationState,
  | "name"
  | "avatarUrl"
  | "coverUrl"
  | "petType"
  | "petName"
  | "petImageUrl"
  | "petDisplayMode"
  | "companionVisible"
  | "currencyEmoji"
  | "points"
  | "streak"
  | "lastActiveDate"
>;

function readLocal(): Cached | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Cached>;
    if (!parsed || typeof parsed !== "object") return null;
    const petImageUrl =
      typeof parsed.petImageUrl === "string" && parsed.petImageUrl ? parsed.petImageUrl : null;
    const petDisplayMode: PetDisplayMode =
      parsed.petDisplayMode === "animated" || parsed.petDisplayMode === "photo"
        ? parsed.petDisplayMode
        : petImageUrl
        ? "photo"
        : "animated";
    return {
      name: typeof parsed.name === "string" && parsed.name.trim() ? parsed.name : INITIAL.name,
      avatarUrl: typeof parsed.avatarUrl === "string" && parsed.avatarUrl ? parsed.avatarUrl : null,
      coverUrl: typeof parsed.coverUrl === "string" && parsed.coverUrl ? parsed.coverUrl : null,
      petType:
        typeof parsed.petType === "string" && parsed.petType.trim()
          ? parsed.petType.trim()
          : INITIAL.petType,
      petName:
        typeof parsed.petName === "string" && parsed.petName.trim()
          ? parsed.petName.trim()
          : INITIAL.petName,
      petImageUrl,
      petDisplayMode,
      companionVisible: parsed.companionVisible !== false,
      currencyEmoji:
        typeof parsed.currencyEmoji === "string" && parsed.currencyEmoji.trim()
          ? parsed.currencyEmoji
          : DEFAULT_CURRENCY_EMOJI,
      points:
        typeof parsed.points === "number" && Number.isFinite(parsed.points)
          ? Math.max(0, Math.round(parsed.points))
          : 0,
      streak:
        typeof parsed.streak === "number" && Number.isFinite(parsed.streak)
          ? Math.max(0, Math.round(parsed.streak))
          : 0,
      lastActiveDate:
        typeof parsed.lastActiveDate === "string" && parsed.lastActiveDate
          ? parsed.lastActiveDate
          : null,
    };
  } catch {
    return null;
  }
}

function saveLocal() {
  if (typeof window === "undefined") return;
  try {
    const s = memoryState;
    const cached: Cached = {
      name: s.name,
      avatarUrl: s.avatarUrl,
      coverUrl: s.coverUrl,
      petType: s.petType,
      petName: s.petName,
      petImageUrl: s.petImageUrl,
      petDisplayMode: s.petDisplayMode,
      companionVisible: s.companionVisible,
      currencyEmoji: s.currencyEmoji,
      points: s.points,
      streak: s.streak,
      lastActiveDate: s.lastActiveDate,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cached));
  } catch {
    /* quota or private mode */
  }
}

// ── Toast queue ───────────────────────────────────────────────────────────────
let toasts: PointsToast[] = [];
const toastListeners = new Set<() => void>();
let toastSeq = 0;

function emitToasts() {
  toastListeners.forEach((fn) => fn());
}

export function getToasts() {
  return toasts;
}

export function subscribeToasts(fn: () => void) {
  toastListeners.add(fn);
  return () => {
    toastListeners.delete(fn);
  };
}

function pushToast(amount: number, label: string) {
  const toast: PointsToast = {
    id: ++toastSeq,
    amount,
    text: `${amount > 0 ? "+" : ""}${amount} ${memoryState.currencyEmoji}`,
    label,
  };
  toasts = [...toasts, toast];
  emitToasts();
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== toast.id);
    emitToasts();
  }, 2600);
}

export function showNoticeToast(text: string, label = "") {
  const toast: PointsToast = {
    id: ++toastSeq,
    amount: 0,
    text,
    label,
  };
  toasts = [...toasts, toast];
  emitToasts();
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== toast.id);
    emitToasts();
  }, 2600);
}

// ── Supabase metadata persistence ─────────────────────────────────────────────
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let pendingPersist = false;
let persistChain: Promise<void> = Promise.resolve();

async function pushMetadata(extra?: Record<string, unknown>): Promise<string | null> {
  const s = memoryState;
  try {
    const sb = supabaseBrowser();
    const { error } = await sb.auth.updateUser({
      data: {
        points: s.points,
        daily_streak: s.streak,
        last_active_date: s.lastActiveDate,
        currency_emoji: s.currencyEmoji,
        avatar_url: s.avatarUrl,
        cover_url: s.coverUrl,
        pet_type: s.petType,
        pet_name: s.petName,
        pet_image_url: s.petImageUrl,
        pet_display_mode: s.petDisplayMode,
        companion_visible: s.companionVisible,
        ...(subtaskRewardsReady ? { subtask_rewards: subtaskRewards } : {}),
        ...(extra ?? {}),
      },
    });
    if (error) {
      console.error("[Gamification] Failed to sync to Supabase:", error);
      return error.message;
    }
    return null;
  } catch (e) {
    console.error("[Gamification] Failed to sync to Supabase:", e);
    return e instanceof Error ? e.message : "Failed to sync profile";
  }
}

function schedulePersist() {
  pendingPersist = true;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    if (!pendingPersist) return;
    pendingPersist = false;
    persistChain = persistChain.then(async () => {
      await pushMetadata();
    });
  }, 500);
}

async function pushNow(extra?: Record<string, unknown>): Promise<string | null> {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  pendingPersist = false;
  const task = persistChain.then(() => pushMetadata(extra));
  persistChain = task.then(
    () => undefined,
    () => undefined
  );
  return task;
}

// ── Init ──────────────────────────────────────────────────────────────────────
let initPromise: Promise<void> | null = null;

export function initGamification(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const startMutations = mutationCount;
    const cached = readLocal();
    if (cached) {
      memoryState = { ...memoryState, ...cached };
      emit();
    }
    try {
      const sb = supabaseBrowser();
      const { data, error } = await sb.auth.getUser();
      if (error || !data.user) return;
      currentUserEmail = data.user.email ?? null;
      const meta = (data.user.user_metadata ?? {}) as Record<string, unknown>;
      mergeSubtaskRewards(meta.subtask_rewards);
      subtaskRewardsReady = true;
      if (mutationCount !== startMutations) {
        // A productive action or profile save happened before remote metadata
        // finished loading — keep the fresh local state and push it instead.
        memoryState = {
          ...memoryState,
          loaded: true,
          canUseBundoqPixel:
            memoryState.canUseExclusiveDog || isBundoqPixelAllowedEmail(currentUserEmail),
          petSoundDefaultAllowed: isPetSoundDefaultAllowedEmail(currentUserEmail),
        };
        saveLocal();
        emit();
        schedulePersist();
        return;
      }
      const today = localIso();
      const emailName = data.user.email?.split("@")[0] ?? "";

      const metaName =
        typeof meta.full_name === "string" && meta.full_name.trim()
          ? meta.full_name.trim()
          : typeof meta.name === "string" && meta.name.trim()
          ? meta.name.trim()
          : null;
      const fallbackName = cached?.name ?? (emailName ? emailName.charAt(0).toUpperCase() + emailName.slice(1) : INITIAL.name);
      const name = metaName ?? fallbackName;

      const avatarUrl =
        "avatar_url" in meta
          ? typeof meta.avatar_url === "string" && meta.avatar_url
            ? meta.avatar_url
            : null
          : cached?.avatarUrl ?? null;

      const currencyEmoji =
        "currency_emoji" in meta
          ? typeof meta.currency_emoji === "string" && meta.currency_emoji.trim()
            ? meta.currency_emoji.trim()
            : DEFAULT_CURRENCY_EMOJI
          : cached?.currencyEmoji ?? DEFAULT_CURRENCY_EMOJI;

      const coverUrl =
        "cover_url" in meta
          ? typeof meta.cover_url === "string" && meta.cover_url
            ? meta.cover_url
            : null
          : cached?.coverUrl ?? null;

      const petType =
        "pet_type" in meta
          ? typeof meta.pet_type === "string" && meta.pet_type.trim()
            ? meta.pet_type.trim()
            : INITIAL.petType
          : cached?.petType ?? INITIAL.petType;

      const petName =
        "pet_name" in meta
          ? typeof meta.pet_name === "string" && meta.pet_name.trim()
            ? meta.pet_name.trim()
            : INITIAL.petName
          : cached?.petName ?? INITIAL.petName;

      const petImageUrl =
        "pet_image_url" in meta
          ? typeof meta.pet_image_url === "string" && meta.pet_image_url
            ? meta.pet_image_url
            : null
          : cached?.petImageUrl ?? null;

      const petDisplayMode: PetDisplayMode =
        meta.pet_display_mode === "animated" || meta.pet_display_mode === "photo"
          ? meta.pet_display_mode
          : cached?.petDisplayMode ?? (petImageUrl ? "photo" : "animated");

      const companionVisible =
        "companion_visible" in meta
          ? meta.companion_visible !== false
          : cached?.companionVisible ?? true;

      const hasPoints = typeof meta.points === "number" && Number.isFinite(meta.points);
      const points = hasPoints
        ? Math.max(0, Math.round(meta.points as number))
        : cached?.points ?? 0;

      const rawStreak =
        typeof meta.daily_streak === "number" && Number.isFinite(meta.daily_streak)
          ? Math.max(0, Math.round(meta.daily_streak))
          : cached?.streak ?? 0;
      const lastActiveDate =
        "last_active_date" in meta
          ? typeof meta.last_active_date === "string" && meta.last_active_date
            ? meta.last_active_date
            : null
          : cached?.lastActiveDate ?? null;
      const streak = effectiveStreak(rawStreak, lastActiveDate, today);

      memoryState = {
        ...memoryState,
        loaded: true,
        name,
        avatarUrl,
        coverUrl,
        petType,
        petName,
        petImageUrl,
        petDisplayMode,
        companionVisible,
        canUseBundoqPixel:
          memoryState.canUseExclusiveDog || isBundoqPixelAllowedEmail(currentUserEmail),
        petSoundDefaultAllowed: isPetSoundDefaultAllowedEmail(currentUserEmail),
        currencyEmoji,
        points,
        streak,
        lastActiveDate,
      };
      saveLocal();
      emit();

      const needsSeed =
        !hasPoints ||
        !("daily_streak" in meta) ||
        !("currency_emoji" in meta) ||
        !("last_active_date" in meta) ||
        !("avatar_url" in meta) ||
        !("cover_url" in meta) ||
        !("pet_type" in meta) ||
        !("pet_name" in meta) ||
        !("pet_image_url" in meta) ||
        !("pet_display_mode" in meta) ||
        !("companion_visible" in meta) ||
        (!("subtask_rewards" in meta) && Object.keys(subtaskRewards).length > 0) ||
        streak !== rawStreak;
      if (needsSeed) schedulePersist();
    } catch (e) {
      console.error("[Gamification] Init failed:", e);
      memoryState = { ...memoryState, loaded: true };
      emit();
    }
  })();
  return initPromise;
}

// ── Actions ───────────────────────────────────────────────────────────────────
export function awardPoints(
  delta: number,
  label: string,
  options?: { silent?: boolean }
): number {
  if (!Number.isFinite(delta) || delta === 0) return 0;
  mutationCount += 1;
  const today = localIso();
  const prev = memoryState;
  const nextPoints = Math.max(0, prev.points + delta);
  const applied = nextPoints - prev.points;

  let streak = prev.streak;
  let lastActiveDate = prev.lastActiveDate;
  if (delta > 0) {
    if (lastActiveDate !== today) {
      streak = lastActiveDate === prevDayIso() ? Math.max(1, streak) + 1 : 1;
      lastActiveDate = today;
    } else if (streak < 1) {
      streak = 1;
    }
  }

  memoryState = { ...prev, points: nextPoints, streak, lastActiveDate };
  saveLocal();
  emit();

  if (applied !== 0) {
    if (!options?.silent) pushToast(applied, label);
    schedulePersist();
  } else if (delta > 0) {
    schedulePersist();
  }
  return applied;
}

/** Seeds completed rewards so legacy completed items never award points twice. */
export function registerCompletedRewards(
  ids: Array<string | null | undefined>,
  defaultAmount = 1
) {
  const amount = Math.max(1, Math.round(defaultAmount));
  let changed = false;
  for (const raw of ids) {
    const id = typeof raw === "string" ? raw.trim() : "";
    if (!id || subtaskRewards[id] !== undefined) continue;
    subtaskRewards[id] = amount;
    changed = true;
  }
  if (changed) {
    saveSubtaskRewardsLocal();
    if (memoryState.loaded) schedulePersist();
  }
}

export function registerCompletedSubtasks(ids: Array<string | null | undefined>) {
  registerCompletedRewards(ids, 1);
}

export function registerCompletedTasks(ids: Array<string | null | undefined>) {
  registerCompletedRewards(ids, 1);
}

export function awardTrackedPoints(key: string, amount: number, label: string): number {
  const id = (key ?? "").trim();
  if (!id) return 0;
  if (subtaskRewards[id] !== undefined) return 0;
  const reward = Math.max(1, Math.round(Number.isFinite(amount) ? amount : 1));
  subtaskRewards = { ...subtaskRewards, [id]: reward };
  saveSubtaskRewardsLocal();
  const applied = awardPoints(reward, label);
  return applied > 0 ? applied : 0;
}

export function reverseTrackedPoints(
  key: string,
  label: string,
  fallbackAmount = 0
): number {
  const id = (key ?? "").trim();
  if (!id) return 0;
  const hasAward = subtaskRewards[id] !== undefined;
  if (!hasAward && fallbackAmount <= 0) return 0;
  const awarded = hasAward
    ? subtaskRewards[id]
    : Math.max(1, Math.round(fallbackAmount));
  const applied = awardPoints(-awarded, label);
  if (applied < 0) {
    if (hasAward) {
      const next = { ...subtaskRewards };
      delete next[id];
      subtaskRewards = next;
      saveSubtaskRewardsLocal();
    }
    return applied;
  }
  // Points were already at zero, so the deduction could not apply.
  // Keep the ledger entry so checking again cannot grant duplicate points.
  return 0;
}

/**
 * Idempotent subtask points:
 * - checking grants the supplied base reward once while completed
 * - unchecking reverses the exact amount that was awarded
 */
export function awardSubtaskPoints(
  subtaskId: string,
  completed: boolean,
  label: string,
  amount = 1
): number {
  const id = (subtaskId ?? "").trim();
  if (!id) return 0;
  if (completed) return awardTrackedPoints(id, amount, label);
  return reverseTrackedPoints(id, label, 0);
}

export function awardTaskPoints(taskId: string, amount: number, label: string): number {
  return awardTrackedPoints(taskId, amount, label);
}

export function reverseTaskPoints(taskId: string, label: string): number {
  return reverseTrackedPoints(taskId, label, 1);
}

export function openProfileModal() {
  memoryState = { ...memoryState, modalOpen: true };
  emit();
}

export function closeProfileModal() {
  memoryState = { ...memoryState, modalOpen: false };
  emit();
}

/** Keeps the shared header/sidebar name in sync when the dashboard edits it. */
export function syncDisplayName(name: string) {
  const trimmed = name.trim();
  if (!trimmed || trimmed === memoryState.name) return;
  mutationCount += 1;
  memoryState = { ...memoryState, name: trimmed };
  saveLocal();
  emit();
}

export async function saveProfile(input: {
  name: string;
  currencyEmoji: string;
  avatarUrl?: string | null;
  coverUrl?: string | null;
  petType?: string;
  petName?: string;
  petImageUrl?: string | null;
  petDisplayMode?: PetDisplayMode;
  companionVisible?: boolean;
}): Promise<string | null> {
  const name = input.name.trim();
  if (!name) return "Display name is required.";
  const rawEmoji = input.currencyEmoji.trim() || DEFAULT_CURRENCY_EMOJI;
  const currencyEmoji = Array.from(rawEmoji).slice(0, 8).join("");
  const hasAvatar = Object.prototype.hasOwnProperty.call(input, "avatarUrl");
  const hasCover = Object.prototype.hasOwnProperty.call(input, "coverUrl");
  const hasPetType = typeof input.petType === "string" && input.petType.trim() !== "";
  const requestedPetType = hasPetType ? input.petType!.trim() : memoryState.petType;
  const safePetType = isExclusiveDogPetType(requestedPetType)
    ? memoryState.canUseExclusiveDog
      ? EXCLUSIVE_DOG_PET_TYPE
      : "puppy"
    : isBundoqPixelPetType(requestedPetType)
    ? memoryState.canUseBundoqPixel
      ? BUNDOQ_PIXEL_PET_TYPE
      : "puppy"
    : requestedPetType;
  const hasPetName = typeof input.petName === "string";
  const hasPetImage = Object.prototype.hasOwnProperty.call(input, "petImageUrl");
  const hasPetDisplayMode =
    input.petDisplayMode === "animated" || input.petDisplayMode === "photo";
  const hasCompanionVisible = typeof input.companionVisible === "boolean";
  const petName = hasPetName
    ? Array.from(input.petName!.trim()).slice(0, 24).join("") || INITIAL.petName
    : memoryState.petName;
  mutationCount += 1;

  memoryState = {
    ...memoryState,
    name,
    currencyEmoji,
    ...(hasAvatar ? { avatarUrl: input.avatarUrl ?? null } : {}),
    ...(hasCover ? { coverUrl: input.coverUrl ?? null } : {}),
    petType: safePetType,
    ...(hasPetName ? { petName } : {}),
    ...(hasPetImage ? { petImageUrl: input.petImageUrl ?? null } : {}),
    ...(hasPetDisplayMode ? { petDisplayMode: input.petDisplayMode! } : {}),
    ...(hasCompanionVisible ? { companionVisible: input.companionVisible! } : {}),
  };
  saveLocal();
  emit();

  return pushNow({ full_name: name });
}

export function setExclusiveDogAccess(allowed: boolean): void {
  const next = allowed === true;
  const nextPixel = next || isBundoqPixelAllowedEmail(currentUserEmail);
  const nextPetSound = isPetSoundDefaultAllowedEmail(currentUserEmail);
  if (
    memoryState.canUseExclusiveDog === next &&
    memoryState.canUseBundoqPixel === nextPixel &&
    memoryState.petSoundDefaultAllowed === nextPetSound
  ) {
    return;
  }
  memoryState = {
    ...memoryState,
    canUseExclusiveDog: next,
    canUseBundoqPixel: nextPixel,
    petSoundDefaultAllowed: nextPetSound,
  };
  emit();
}

export function setCompanionVisible(visible: boolean): void {
  if (memoryState.companionVisible === visible) return;
  mutationCount += 1;
  memoryState = { ...memoryState, companionVisible: visible };
  saveLocal();
  emit();
  schedulePersist();
}

export function syncPointsFromServer(points: number): void {
  if (!Number.isFinite(points)) return;
  const next = Math.max(0, Math.round(points));
  if (next === memoryState.points) return;
  mutationCount += 1;
  memoryState = { ...memoryState, points: next };
  saveLocal();
  emit();
  schedulePersist();
}

export async function refreshGamificationFromServer(): Promise<void> {
  try {
    const sb = supabaseBrowser();
    const { data, error } = await sb.auth.getUser();
    if (error || !data.user) return;
    currentUserEmail = data.user.email ?? null;
    const meta = (data.user.user_metadata ?? {}) as Record<string, unknown>;
    mergeSubtaskRewards(meta.subtask_rewards);
    subtaskRewardsReady = true;
    const metaPoints =
      typeof meta.points === "number" && Number.isFinite(meta.points)
        ? Math.max(0, Math.round(meta.points))
        : null;

    let profilePoints: number | null = null;
    let canUseExclusiveDog = false;
    try {
      const { data: row, error: rowError } = await sb
        .from("profiles")
        .select("points,can_use_exclusive_dog")
        .eq("user_id", data.user.id)
        .maybeSingle();
      if (!rowError && row) {
        if (typeof row.points === "number" && Number.isFinite(row.points)) {
          profilePoints = Math.max(0, Math.round(row.points));
        }
        canUseExclusiveDog = row.can_use_exclusive_dog === true;
      }
    } catch {
      /* profile table may not be set up yet */
    }

    setExclusiveDogAccess(canUseExclusiveDog);

    const serverPoints = Math.max(metaPoints ?? 0, profilePoints ?? 0);
    const previous = memoryState.points;
    if (serverPoints > previous) {
      syncPointsFromServer(serverPoints);
      showNoticeToast(
        `+${serverPoints - previous} ${memoryState.currencyEmoji}`,
        "Points received"
      );
    }
  } catch {
    /* offline or unauthenticated */
  }
}

export async function resetPoints(): Promise<string | null> {
  mutationCount += 1;
  memoryState = {
    ...memoryState,
    points: 0,
    streak: 0,
    lastActiveDate: null,
  };
  saveLocal();
  emit();

  let syncError: string | null = null;
  const metaError = await pushNow({
    points: 0,
    daily_streak: 0,
    last_active_date: null,
    last_streak_date: null,
  });
  if (metaError) syncError = metaError;

  try {
    const sb = supabaseBrowser();
    const { data: authData, error: authError } = await sb.auth.getUser();
    if (authError || !authData.user) {
      return syncError ?? "Your session expired. Please sign in again.";
    }
    const user = authData.user;
    const uid = user.id;
    const now = new Date().toISOString();
    const emailName = user.email?.split("@")[0] ?? "";
    const displayName =
      memoryState.name?.trim() ||
      (emailName ? emailName.charAt(0).toUpperCase() + emailName.slice(1) : "Explorer");

    const { error: profileError } = await sb
      .from("profiles")
      .upsert(
        {
          user_id: uid,
          display_name: displayName,
          avatar_url: memoryState.avatarUrl ?? null,
          currency_emoji: (memoryState.currencyEmoji || "⭐").trim() || "⭐",
          email: user.email ?? null,
          points: 0,
          current_streak: 0,
          updated_at: now,
        },
        { onConflict: "user_id" }
      );
    if (profileError) {
      console.warn("[Gamification] Profile points/streak reset failed:", profileError);
      syncError = syncError ?? `Leaderboard profile sync failed: ${profileError.message}`;
    }

    const { error: statsError } = await sb
      .from("daily_stats")
      .update({ points_earned: 0, updated_at: now })
      .eq("user_id", uid);
    if (statsError) {
      console.warn("[Gamification] Daily stats points reset failed:", statsError);
      syncError = syncError ?? `Daily stats sync failed: ${statsError.message}`;
    }
  } catch (e) {
    console.warn("[Gamification] Points/streak reset sync failed:", e);
    syncError = syncError ?? (e instanceof Error ? e.message : "Points reset sync failed.");
  }

  return syncError;
}

export function useGamification(): GamificationState {
  const [state, setState] = useState<GamificationState>(getState);
  useEffect(() => {
    const unsub = subscribe(() => setState(getState()));
    setState(getState());
    void initGamification();
    return unsub;
  }, []);
  return state;
}
