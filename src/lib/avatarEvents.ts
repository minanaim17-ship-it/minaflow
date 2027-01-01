"use client";

import { supabaseBrowser } from "@/lib/supabase/client";
import {
  isPrivatePairEmail,
  normalizePairEmail,
  type PrivatePairAction,
} from "@/lib/privatePairConfig";

export type MinaAvatarPose =
  | "idle"
  | "side"
  | "jump_celebrate"
  | "thumbs_up"
  | "crossed_arms"
  | "walk"
  | "run"
  | "soccer"
  | "think"
  | "surprised"
  | "cry"
  | "sleep"
  | "study_laptop"
  | "heart"
  | "pray"
  | "celebrate"
  | "point"
  | "wave"
  | "angry"
  | "blush";

export type ClaraAvatarPose =
  | "idle"
  | "wave"
  | "thumbs_up"
  | "angry"
  | "run"
  | "jump_celebrate"
  | "blush"
  | "think"
  | "surprised"
  | "cry"
  | "sleep"
  | "study_laptop"
  | "heart"
  | "pray"
  | "celebrate"
  | "point";

export type DuoAvatarPose =
  | "coffee"
  | "gaming"
  | "study_engineering"
  | "birthday"
  | "high_five"
  | "build_robot"
  | "reading"
  | "trophy"
  | "pillow_fight"
  | "cry";

export type AvatarActor = "mina" | "clara" | "duo";
export type AvatarPose = MinaAvatarPose | ClaraAvatarPose | DuoAvatarPose;

export type AvatarMotion =
  | "run"
  | "walk"
  | "pop"
  | "bounce"
  | "slide"
  | "float"
  | "heart"
  | "wave"
  | "shake"
  | "tilt";

export type AvatarEventInput =
  | {
      actor: "mina";
      pose: MinaAvatarPose;
      motion?: AvatarMotion;
      caption?: string;
      broadcast?: boolean;
      soundSync?: boolean;
    }
  | {
      actor: "clara";
      pose: ClaraAvatarPose;
      motion?: AvatarMotion;
      caption?: string;
      broadcast?: boolean;
      soundSync?: boolean;
    }
  | {
      actor: "duo";
      pose: DuoAvatarPose;
      motion?: AvatarMotion;
      caption?: string;
      broadcast?: boolean;
      soundSync?: boolean;
    };

export type MyAvatarEventInput = {
  pose: AvatarPose;
  motion?: AvatarMotion;
  caption?: string;
  broadcast?: boolean;
  soundSync?: boolean;
};

export type AvatarEvent = {
  id: string;
  actor: AvatarActor;
  pose: AvatarPose;
  motion: AvatarMotion;
  caption?: string;
  soundSync?: boolean;
  senderId: string;
  senderEmail: string;
  createdAt: number;
};

export type AvatarSoundSyncUpdate = {
  phase: "start" | "duration" | "ended" | "error";
  soundId: string;
  eventId: string | null;
  durationMs?: number;
  timestamp: number;
};

export type AvatarSoundHandle = {
  soundId: string;
  eventId: string | null;
  readonly finished: boolean;
  updateDuration: (durationMs: number) => void;
  finish: (reason?: "ended" | "error") => void;
};

export type AvatarSoundBridge = {
  readonly handle: AvatarSoundHandle | null;
  onStart: () => void;
  onDuration: (durationMs: number) => void;
  onEnded: () => void;
  onError: () => void;
  finish: (reason?: "ended" | "error") => void;
};

const soundSyncListeners = new Set<(update: AvatarSoundSyncUpdate) => void>();
let soundSequence = 0;

export function subscribeAvatarSoundSync(
  listener: (update: AvatarSoundSyncUpdate) => void
): () => void {
  soundSyncListeners.add(listener);
  return () => {
    soundSyncListeners.delete(listener);
  };
}

function emitAvatarSoundSync(update: AvatarSoundSyncUpdate): void {
  for (const listener of soundSyncListeners) {
    try {
      listener(update);
    } catch {
      // A broken sound-sync listener must never break audio playback.
    }
  }
}

export function startAvatarSoundSync(eventId?: string | null): AvatarSoundHandle {
  const cleanEventId = typeof eventId === "string" && eventId.trim() ? eventId.trim() : null;
  const soundId = `avs-${Date.now().toString(36)}-${++soundSequence}`;
  let finished = false;
  const handle: AvatarSoundHandle = {
    soundId,
    eventId: cleanEventId,
    get finished() {
      return finished;
    },
    updateDuration(durationMs: number) {
      if (finished || !Number.isFinite(durationMs) || durationMs <= 0) return;
      emitAvatarSoundSync({
        phase: "duration",
        soundId,
        eventId: cleanEventId,
        durationMs,
        timestamp: Date.now(),
      });
    },
    finish(reason: "ended" | "error" = "ended") {
      if (finished) return;
      finished = true;
      emitAvatarSoundSync({
        phase: reason === "error" ? "error" : "ended",
        soundId,
        eventId: cleanEventId,
        timestamp: Date.now(),
      });
    },
  };
  emitAvatarSoundSync({
    phase: "start",
    soundId,
    eventId: cleanEventId,
    timestamp: Date.now(),
  });
  return handle;
}

export function createAvatarSoundBridge(options?: {
  eventId?: string | null;
}): AvatarSoundBridge {
  const eventId =
    typeof options?.eventId === "string" && options.eventId.trim()
      ? options.eventId.trim()
      : null;
  let handle: AvatarSoundHandle | null = null;
  return {
    get handle() {
      return handle;
    },
    onStart() {
      if (!handle || handle.finished) {
        handle = startAvatarSoundSync(eventId);
      }
    },
    onDuration(durationMs: number) {
      if (handle && !handle.finished) handle.updateDuration(durationMs);
    },
    onEnded() {
      if (handle && !handle.finished) handle.finish("ended");
    },
    onError() {
      if (handle && !handle.finished) handle.finish("error");
    },
    finish(reason: "ended" | "error" = "error") {
      if (handle && !handle.finished) handle.finish(reason);
    },
  };
}

const AVATAR_CHANNEL_NAME = "minaflow-avatar-events:v1";
const AVATAR_BROADCAST_EVENT = "avatar_event";
const AVATAR_IDENTITY_KEY = "minaflow.avatarIdentity.v1";
const CELEBRATION_POSE_STORAGE_KEY = "minaflow.avatar.celebrationPose.v1";
const CELEBRATION_DUO_POSES: readonly DuoAvatarPose[] = [
  "trophy",
  "high_five",
  "birthday",
];
let celebrationPoseMemoryIndex = -1;

const MINA_POSES: readonly MinaAvatarPose[] = [
  "idle",
  "side",
  "jump_celebrate",
  "thumbs_up",
  "crossed_arms",
  "walk",
  "run",
  "soccer",
  "think",
  "surprised",
  "cry",
  "sleep",
  "study_laptop",
  "heart",
  "pray",
  "celebrate",
  "point",
  "wave",
  "angry",
  "blush",
];

const MINA_POSE_ALIASES: Partial<Record<MinaAvatarPose, MinaAvatarPose>> = {
  wave: "thumbs_up",
  angry: "crossed_arms",
  blush: "pray",
};

const CLARA_POSES: readonly ClaraAvatarPose[] = [
  "idle",
  "wave",
  "thumbs_up",
  "angry",
  "run",
  "jump_celebrate",
  "blush",
  "think",
  "surprised",
  "cry",
  "sleep",
  "study_laptop",
  "heart",
  "pray",
  "celebrate",
  "point",
];

const DUO_POSES: readonly DuoAvatarPose[] = [
  "coffee",
  "gaming",
  "study_engineering",
  "birthday",
  "high_five",
  "build_robot",
  "reading",
  "trophy",
  "pillow_fight",
  "cry",
];

const ACTOR_POSE_SETS: Record<AvatarActor, ReadonlySet<string>> = {
  mina: new Set(MINA_POSES),
  clara: new Set(CLARA_POSES),
  duo: new Set(DUO_POSES),
};

const AVATAR_MOTIONS: readonly AvatarMotion[] = [
  "run",
  "walk",
  "pop",
  "bounce",
  "slide",
  "float",
  "heart",
  "wave",
  "shake",
  "tilt",
];

const ACTOR_BY_EMAIL: Record<string, "mina" | "clara"> = {
  "naimmina464@gmail.com": "mina",
  "claraaa17aa@gmail.com": "clara",
};

type AvatarIdentity = { uid: string; email: string };
type AvatarEventListener = (event: AvatarEvent) => void;
type AvatarRealtimeChannel = ReturnType<ReturnType<typeof supabaseBrowser>["channel"]>;

function readStoredIdentity(): AvatarIdentity | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(AVATAR_IDENTITY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { uid?: unknown; email?: unknown };
    const uid = typeof parsed.uid === "string" ? parsed.uid.trim() : "";
    const email = normalizePairEmail(
      typeof parsed.email === "string" ? parsed.email : ""
    );
    if (!uid || !isPrivatePairEmail(email)) return null;
    return { uid, email };
  } catch {
    return null;
  }
}

function storeIdentity(value: AvatarIdentity | null): void {
  if (typeof window === "undefined") return;
  try {
    if (value) {
      window.sessionStorage.setItem(AVATAR_IDENTITY_KEY, JSON.stringify(value));
    } else {
      window.sessionStorage.removeItem(AVATAR_IDENTITY_KEY);
    }
  } catch {
    // Storage may be unavailable in private browsing; keep in-memory identity.
  }
}

let identity: AvatarIdentity | null = readStoredIdentity();
let channel: AvatarRealtimeChannel | null = null;
let channelSubscribed = false;
let channelOwnerUid: string | null = null;
let channelGeneration = 0;
let reconnectTimer: number | null = null;
let reconnectAttempts = 0;
let recoveryListenersInstalled = false;
const outboundQueue: AvatarEvent[] = [];
const listeners = new Set<AvatarEventListener>();
const pendingLocal: AvatarEvent[] = [];
const seenEventIds = new Map<string, number>();

export function avatarActorForEmail(email: string | null | undefined): "mina" | "clara" | null {
  return ACTOR_BY_EMAIL[normalizePairEmail(email)] ?? null;
}

export function isAvatarPoseForActor(actor: AvatarActor, pose: unknown): pose is AvatarPose {
  return typeof pose === "string" && ACTOR_POSE_SETS[actor].has(pose);
}

export function isAnimatedAvatarPose(actor: AvatarActor, pose: AvatarPose): boolean {
  return actor === "duo" && (pose === "coffee" || pose === "cry");
}

export function avatarSpriteSrc(actor: AvatarActor, pose: AvatarPose): string {
  if (actor === "duo" && (pose === "coffee" || pose === "cry")) {
    return `/avatars/duo/${pose}.webp`;
  }
  if (actor === "mina") {
    const minaPose = pose as MinaAvatarPose;
    const resolved = MINA_POSE_ALIASES[minaPose] ?? minaPose;
    return `/avatars/mina/${resolved}.png`;
  }
  return `/avatars/${actor}/${pose}.png`;
}

function isAvatarMotion(value: unknown): value is AvatarMotion {
  return typeof value === "string" && (AVATAR_MOTIONS as readonly string[]).includes(value);
}

function defaultAvatarMotion(actor: AvatarActor, pose: AvatarPose): AvatarMotion {
  if (actor !== "duo" && pose === "run") return "run";
  if (actor !== "duo" && pose === "walk") return "walk";
  if (pose === "wave") return "wave";
  if (pose === "heart" || pose === "blush") return "heart";
  if (pose === "angry") return "shake";
  if (pose === "pillow_fight") return "tilt";
  if (pose === "sleep" || pose === "think" || pose === "cry" || pose === "pray") return "float";
  if (
    pose === "study_laptop" ||
    pose === "study_engineering" ||
    pose === "reading" ||
    pose === "coffee" ||
    pose === "build_robot" ||
    pose === "gaming"
  ) {
    return "slide";
  }
  if (
    pose === "celebrate" ||
    pose === "jump_celebrate" ||
    pose === "birthday" ||
    pose === "trophy" ||
    pose === "high_five" ||
    pose === "thumbs_up" ||
    pose === "point" ||
    pose === "surprised" ||
    pose === "soccer"
  ) {
    return "bounce";
  }
  return "pop";
}

export function resolveAvatarMotion(
  actor: AvatarActor,
  pose: AvatarPose,
  motion?: AvatarMotion
): AvatarMotion {
  const chosen = isAvatarMotion(motion) ? motion : defaultAvatarMotion(actor, pose);
  if (actor === "duo" && (chosen === "run" || chosen === "walk")) return "bounce";
  if (actor === "clara" && chosen === "walk") return "run";
  return chosen;
}

export function getAvatarEventDurationMs(event: Pick<AvatarEvent, "motion">): number {
  switch (event.motion) {
    case "walk":
      return 4800;
    case "run":
      return 4600;
    case "bounce":
      return 4200;
    case "slide":
      return 4500;
    case "heart":
      return 4000;
    case "wave":
      return 3900;
    case "shake":
      return 3700;
    case "tilt":
      return 4300;
    case "float":
      return 4200;
    default:
      return 3800;
  }
}

function stableHash(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash;
}

export function pickDuoStudyPose(challengeId: string): DuoAvatarPose {
  return stableHash(challengeId) % 2 === 0 ? "study_engineering" : "reading";
}

function readLastCelebrationPoseIndex(): number {
  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(CELEBRATION_POSE_STORAGE_KEY);
      const index = CELEBRATION_DUO_POSES.indexOf(raw as DuoAvatarPose);
      if (index >= 0) return index;
    } catch {
      // Storage may be unavailable; fall back to the in-memory rotation.
    }
  }
  return celebrationPoseMemoryIndex;
}

export function pickNextDuoCelebrationPose(): DuoAvatarPose {
  const lastIndex = readLastCelebrationPoseIndex();
  const nextIndex = (lastIndex + 1) % CELEBRATION_DUO_POSES.length;
  const pose = CELEBRATION_DUO_POSES[nextIndex];
  celebrationPoseMemoryIndex = nextIndex;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(CELEBRATION_POSE_STORAGE_KEY, pose);
    } catch {
      // Keep rotating in memory when storage is blocked.
    }
  }
  return pose;
}

export function pickDuoCompletionPose(_challengeId: string): DuoAvatarPose {
  return pickNextDuoCelebrationPose();
}

function makeEventId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    // Fall through to the timestamp id for older webviews.
  }
  return `av-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function sanitizeCaption(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (!trimmed) return undefined;
  return Array.from(trimmed).slice(0, 80).join("");
}

function markSeen(id: string): void {
  const now = Date.now();
  seenEventIds.set(id, now);
  if (seenEventIds.size > 96) {
    for (const [key, timestamp] of seenEventIds) {
      if (now - timestamp > 60_000) seenEventIds.delete(key);
    }
    while (seenEventIds.size > 96) {
      const first = seenEventIds.keys().next().value;
      if (!first) break;
      seenEventIds.delete(first);
    }
  }
}

function emitLocalAvatarEvent(event: AvatarEvent): void {
  if (listeners.size === 0) {
    if (pendingLocal.length >= 4) pendingLocal.shift();
    pendingLocal.push(event);
    return;
  }
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // A broken listener must never break completion or music flows.
    }
  }
}

function validatePayload(raw: unknown): AvatarEvent | null {
  if (!identity || !isPrivatePairEmail(identity.email)) return null;
  if (!raw || typeof raw !== "object") return null;
  const payload = raw as Record<string, unknown>;
  const id = typeof payload.id === "string" ? payload.id.trim() : "";
  const senderId = typeof payload.senderId === "string" ? payload.senderId.trim() : "";
  const senderEmail = normalizePairEmail(
    typeof payload.senderEmail === "string" ? payload.senderEmail : ""
  );
  if (!id || !senderId || senderId === identity.uid) return null;
  if (!isPrivatePairEmail(senderEmail)) return null;
  if (seenEventIds.has(id)) return null;

  const actor = payload.actor;
  if (actor !== "mina" && actor !== "clara" && actor !== "duo") return null;
  const senderActor = avatarActorForEmail(senderEmail);
  if (!senderActor) return null;
  if (actor !== "duo" && actor !== senderActor) return null;

  const pose = payload.pose;
  if (!isAvatarPoseForActor(actor, pose)) return null;

  const createdAt =
    typeof payload.createdAt === "number" && Number.isFinite(payload.createdAt)
      ? payload.createdAt
      : Date.now();
  if (Math.abs(Date.now() - createdAt) > 5 * 60 * 1000) return null;

  const motion = resolveAvatarMotion(
    actor,
    pose,
    isAvatarMotion(payload.motion) ? payload.motion : undefined
  );
  const caption = sanitizeCaption(payload.caption);
  return {
    id,
    actor,
    pose,
    motion,
    ...(caption ? { caption } : {}),
    ...(payload.soundSync === true ? { soundSync: true } : {}),
    senderId,
    senderEmail,
    createdAt,
  };
}

function handleRemoteAvatarEvent(raw: unknown): void {
  const event = validatePayload(raw);
  if (!event) return;
  markSeen(event.id);
  emitLocalAvatarEvent(event);
}

export function setAvatarIdentity(uid: string | null | undefined, email: string | null | undefined): void {
  const cleanUid = (uid ?? "").trim();
  const cleanEmail = normalizePairEmail(email);
  if (!cleanUid || !isPrivatePairEmail(cleanEmail)) {
    const hadIdentity = identity !== null;
    identity = null;
    storeIdentity(null);
    if (hadIdentity) disconnectAvatarRealtime();
    return;
  }
  if (!identity || identity.uid !== cleanUid || identity.email !== cleanEmail) {
    if (identity && identity.uid !== cleanUid) disconnectAvatarRealtime();
    identity = { uid: cleanUid, email: cleanEmail };
    storeIdentity(identity);
  }
}

export function clearAvatarSession(): void {
  identity = null;
  storeIdentity(null);
  pendingLocal.length = 0;
  disconnectAvatarRealtime();
}

function teardownChannel(clearQueue: boolean): void {
  channelGeneration += 1;
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  reconnectAttempts = 0;
  const current = channel;
  channel = null;
  channelSubscribed = false;
  channelOwnerUid = null;
  if (clearQueue) outboundQueue.length = 0;
  if (!current) return;
  try {
    const sb = supabaseBrowser();
    void sb.removeChannel(current).catch(() => undefined);
  } catch {
    // Ignore teardown failures during logout.
  }
}

function disconnectAvatarRealtime(): void {
  teardownChannel(true);
}

function scheduleReconnect(uid: string): void {
  if (typeof window === "undefined") return;
  if (!identity || identity.uid !== uid) return;
  if (reconnectTimer !== null) return;
  const delay = Math.min(10000, 1500 * 2 ** Math.min(reconnectAttempts, 3));
  reconnectAttempts += 1;
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    if (!identity || identity.uid !== uid) return;
    void connectAvatarChannel(uid);
  }, delay);
}

async function connectAvatarChannel(uid: string): Promise<void> {
  if (typeof window === "undefined") return;
  if (!identity || identity.uid !== uid) return;
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  const generation = ++channelGeneration;
  const sb = supabaseBrowser();
  try {
    try {
      await sb.realtime.setAuth();
    } catch {
      // Public broadcast still works when the auth sync is unavailable.
    }
    if (generation !== channelGeneration || !identity || identity.uid !== uid) return;

    if (channel) {
      const previous = channel;
      channel = null;
      try {
        void sb.removeChannel(previous).catch(() => undefined);
      } catch {
        // Ignore stale channel cleanup errors.
      }
    }

    const nextChannel = sb.channel(AVATAR_CHANNEL_NAME, {
      config: { broadcast: { self: false } },
    });
    channel = nextChannel;
    channelOwnerUid = uid;
    channelSubscribed = false;

    nextChannel.on("broadcast", { event: AVATAR_BROADCAST_EVENT }, (message) => {
      if (generation !== channelGeneration || channel !== nextChannel) return;
      if (!identity || identity.uid !== uid) return;
      handleRemoteAvatarEvent(message?.payload);
    });

    nextChannel.subscribe((status) => {
      if (generation !== channelGeneration || channel !== nextChannel) return;
      channelSubscribed = status === "SUBSCRIBED";
      if (channelSubscribed) {
        reconnectAttempts = 0;
        flushOutboundQueue();
        return;
      }
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        channel = null;
        channelSubscribed = false;
        channelOwnerUid = null;
        try {
          void sb.removeChannel(nextChannel).catch(() => undefined);
        } catch {
          // Ignore cleanup errors before reconnecting.
        }
        scheduleReconnect(uid);
      }
    });
  } catch {
    if (generation === channelGeneration) scheduleReconnect(uid);
  }
}

function reconnectAvatarChannelNow(): void {
  if (!identity) return;
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
  const uid = identity.uid;
  if (!channel || !channelSubscribed) {
    if (channel) teardownChannel(false);
    void connectAvatarChannel(uid);
  }
}

function installRealtimeRecovery(): void {
  if (recoveryListenersInstalled || typeof window === "undefined") return;
  recoveryListenersInstalled = true;
  window.addEventListener("online", () => {
    if (!identity) return;
    teardownChannel(false);
    void connectAvatarChannel(identity.uid);
  });
  window.addEventListener("focus", reconnectAvatarChannelNow);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") reconnectAvatarChannelNow();
  });
}

export function ensureAvatarRealtime(uid: string, email: string): void {
  if (typeof window === "undefined") return;
  const cleanUid = uid.trim();
  const cleanEmail = normalizePairEmail(email);
  if (!cleanUid || !isPrivatePairEmail(cleanEmail) || !identity || identity.uid !== cleanUid) {
    return;
  }
  installRealtimeRecovery();
  if (channel && channelOwnerUid === cleanUid) return;
  if (channel) teardownChannel(false);
  void connectAvatarChannel(cleanUid);
}

function sendAvatarEvent(event: AvatarEvent): void {
  if (!channel || !channelSubscribed) {
    if (outboundQueue.length >= 8) outboundQueue.shift();
    outboundQueue.push(event);
    return;
  }
  void channel
    .send({ type: "broadcast", event: AVATAR_BROADCAST_EVENT, payload: { ...event } })
    .catch(() => {
      if (outboundQueue.length >= 8) outboundQueue.shift();
      outboundQueue.push(event);
    });
}

function flushOutboundQueue(): void {
  if (!channel || !channelSubscribed) return;
  const queued = outboundQueue.splice(0);
  for (const event of queued) {
    void channel
      .send({ type: "broadcast", event: AVATAR_BROADCAST_EVENT, payload: { ...event } })
      .catch(() => undefined);
  }
}

export function subscribeAvatarEvents(listener: AvatarEventListener): () => void {
  listeners.add(listener);
  if (pendingLocal.length > 0) {
    const queued = pendingLocal.splice(0);
    for (const event of queued) {
      try {
        listener(event);
      } catch {
        // Ignore listener errors.
      }
    }
  }
  return () => {
    listeners.delete(listener);
  };
}

export function triggerAvatarEvent(input: AvatarEventInput): AvatarEvent | null {
  if (typeof window === "undefined") return null;
  if (!identity || !isPrivatePairEmail(identity.email)) return null;
  const myActor = avatarActorForEmail(identity.email);
  if (!myActor) return null;
  if (input.actor !== "duo" && input.actor !== myActor) return null;
  if (!isAvatarPoseForActor(input.actor, input.pose)) return null;

  const caption = sanitizeCaption(input.caption);
  const event: AvatarEvent = {
    id: makeEventId(),
    actor: input.actor,
    pose: input.pose,
    motion: resolveAvatarMotion(input.actor, input.pose, input.motion),
    ...(caption ? { caption } : {}),
    ...(input.soundSync === true ? { soundSync: true } : {}),
    senderId: identity.uid,
    senderEmail: identity.email,
    createdAt: Date.now(),
  };
  markSeen(event.id);
  emitLocalAvatarEvent(event);
  if (input.broadcast !== false) sendAvatarEvent(event);
  return event;
}

export function triggerMyAvatarEvent(input: MyAvatarEventInput): AvatarEvent | null {
  if (!identity || !isPrivatePairEmail(identity.email)) return null;
  const actor = avatarActorForEmail(identity.email);
  if (!actor) return null;
  if (!isAvatarPoseForActor(actor, input.pose)) return null;
  return triggerAvatarEvent({
    actor,
    pose: input.pose,
    motion: input.motion,
    caption: input.caption,
    broadcast: input.broadcast,
    soundSync: input.soundSync,
  } as AvatarEventInput);
}

export function triggerSoloCompletionAvatar(kind: "task" | "habit"): AvatarEvent | null {
  return triggerMyAvatarEvent(
    kind === "task"
      ? { pose: "celebrate", motion: "run", caption: "Task complete!" }
      : { pose: "thumbs_up", motion: "run", caption: "Habit done!" }
  );
}

const REACTION_AVATARS: Record<string, { pose: AvatarPose; motion: AvatarMotion; caption: string }> = {
  "❤️": { pose: "heart", motion: "heart", caption: "Sending love" },
  "🔥": { pose: "celebrate", motion: "bounce", caption: "On fire!" },
  "👏": { pose: "celebrate", motion: "bounce", caption: "Great job!" },
  "💪": { pose: "thumbs_up", motion: "bounce", caption: "You got this!" },
  "⚡": { pose: "point", motion: "pop", caption: "Keep going!" },
};

export function triggerAvatarReaction(emoji: string): AvatarEvent | null {
  const trimmed = emoji.trim();
  if (trimmed === "😭") {
    return triggerAvatarEvent({
      actor: "duo",
      pose: "cry",
      motion: "float",
      soundSync: true,
    });
  }
  const mapped = REACTION_AVATARS[trimmed];
  if (!mapped) return null;
  return triggerMyAvatarEvent({ ...mapped, soundSync: true });
}

const NUDGE_AVATARS: Record<string, { pose: AvatarPose; motion: AvatarMotion; caption: string }> = {
  "Let's study! 📚": { pose: "wave", motion: "wave", caption: "Let's study!" },
  "Ready for a Pomodoro? ⏱️": { pose: "think", motion: "float", caption: "Ready for a Pomodoro?" },
  "Keep your streak alive! 🔥": { pose: "heart", motion: "heart", caption: "Keep your streak alive!" },
};

export function triggerAvatarNudge(message: string): AvatarEvent | null {
  const mapped = NUDGE_AVATARS[message.trim()];
  if (!mapped) return null;
  return triggerMyAvatarEvent({ ...mapped, soundSync: true });
}

export function triggerPrivatePairAvatar(action: PrivatePairAction): AvatarEvent | null {
  if (action === "scream") {
    const actor = avatarActorForEmail(identity?.email);
    return triggerMyAvatarEvent({
      pose: actor === "clara" ? "angry" : "point",
      motion: "shake",
      caption: "Scream!",
      soundSync: true,
    });
  }
  if (action === "coffee") {
    return triggerAvatarEvent({
      actor: "duo",
      pose: "coffee",
      motion: "slide",
      caption: "Coffee break!",
      soundSync: true,
    });
  }
  return triggerAvatarEvent({
    actor: "duo",
    pose: pickNextDuoCelebrationPose(),
    motion: "bounce",
    caption: "Celebration time!",
    soundSync: true,
  });
}
