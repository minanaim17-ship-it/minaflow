"use client";

import { supabaseBrowser } from "@/lib/supabase/client";
import { formatNudgeComment, isNudgeMessage, playCryReactionSound } from "@/lib/nudge";
import type { PrivatePairAction } from "@/lib/privatePairConfig";
import {
  triggerAvatarNudge,
  triggerAvatarReaction,
  triggerPrivatePairAvatar,
} from "@/lib/avatarEvents";
import { buildGiftPreview } from "@/lib/rewardsPolicy";
import {
  BUNDOQ_PIXEL_PET_TYPE,
  EXCLUSIVE_DOG_PET_TYPE,
  getState as getGamificationState,
  initGamification,
  isBundoqPixelAllowedEmail,
  isBundoqPixelPetType,
  isExclusiveDogPetType,
  refreshGamificationFromServer,
  setExclusiveDogAccess,
  showNoticeToast,
  subscribe as subscribeGamification,
  syncPointsFromServer,
} from "@/lib/gamification";

export type Timeframe = "today" | "week" | "month";
export type RankingTab = "overall" | "tasks" | "habits" | "pomodoro";
export type FriendshipStatus = "pending" | "accepted";

export const SUPPORT_REACTIONS = ["❤️", "🔥", "👏", "💪", "⚡", "😭"];

export type ProfileRecord = {
  user_id: string;
  display_name: string;
  avatar_url: string | null;
  cover_url: string | null;
  currency_emoji: string;
  friend_code: string;
  points: number;
  current_streak: number;
  pet_type: string;
  pet_name: string;
  pet_image_url: string | null;
  companion_visible: boolean;
  can_use_exclusive_dog: boolean;
  is_focusing: boolean;
  focus_started_at: string | null;
  focus_ends_at: string | null;
  focus_label: string | null;
  gifts_received_count: number;
  reactions_received_count: number;
  updated_at?: string;
};

export type GiftRecord = {
  id: string;
  sender_id: string;
  receiver_id: string;
  amount: number;
  fee: number;
  currency_emoji: string;
  message: string | null;
  created_at: string;
};

export type FriendInteractionRecord = {
  id: string;
  target_user_id: string;
  sender_id: string;
  type: "reaction" | "comment";
  emoji: string | null;
  comment: string | null;
  created_at: string;
};

export type PersonSummary = {
  display_name: string;
  avatar_url: string | null;
};

export type WalletSummary = {
  ownEmoji: string;
  ownPoints: number;
  received: { emoji: string; amount: number; count: number }[];
  totalReceived: number;
  receivedGiftCount: number;
  sentGiftCount: number;
};

export type FriendProfileStats = {
  tasksDone: number;
  tasksTotal: number;
  tasksPct: number | null;
  habitsDone: number;
  habitsTotal: number;
  habitsPct: number | null;
  pomodoroSessions: number;
  pomodoroMinutes: number;
  giftsReceived: number;
  giftsSent: number;
  reactionsReceived: number;
};

export type AchievementBadge = {
  id: string;
  label: string;
  description: string;
  emoji: string;
  unlocked: boolean;
};

export type FriendProfileData = {
  profile: ProfileRecord;
  viewerId: string;
  isSelf: boolean;
  stats: FriendProfileStats;
  wallet: WalletSummary;
  badges: AchievementBadge[];
  gifts: GiftRecord[];
  interactions: FriendInteractionRecord[];
  people: Record<string, PersonSummary>;
};

export type SendGiftResult = {
  giftId: string;
  senderPoints: number;
  receiverPoints: number;
  currencyEmoji: string;
  amount: number;
  fee: number;
  total: number;
};

export type PendingRequest = {
  friendship_id: string;
  direction: "incoming" | "outgoing";
  other_user_id: string;
  display_name: string;
  avatar_url: string | null;
  friend_code: string;
  currency_emoji: string;
  created_at: string;
};

export type LookupResult = {
  user_id: string;
  display_name: string;
  avatar_url: string | null;
  friend_code: string;
  currency_emoji: string;
  current_streak: number;
};

export type DailyStatRow = {
  user_id: string;
  date: string;
  tasks_done: number;
  tasks_total: number;
  habits_done: number;
  habits_total: number;
  pomodoro_sessions: number;
  pomodoro_minutes: number;
  points_earned: number;
};

export type SocialOverview = {
  me: ProfileRecord;
  friends: ProfileRecord[];
  friendLinks: { friendship_id: string; user_id: string }[];
  pendingIncoming: PendingRequest[];
  pendingOutgoing: PendingRequest[];
  stats: DailyStatRow[];
  interactions: FriendInteractionRecord[];
};

export type LeaderboardEntry = {
  profile: ProfileRecord;
  isMe: boolean;
  tasksDone: number;
  tasksTotal: number;
  tasksPct: number | null;
  habitsDone: number;
  habitsTotal: number;
  habitsPct: number | null;
  pomodoroSessions: number;
  pomodoroMinutes: number;
};

export type LeaderboardResult = {
  entries: LeaderboardEntry[];
  maxValue: number;
  range: { start: string; end: string };
};

const PROFILE_COLUMNS =
  "user_id,display_name,avatar_url,cover_url,currency_emoji,friend_code,points,current_streak,pet_type,pet_name,pet_image_url,companion_visible,can_use_exclusive_dog,is_focusing,focus_started_at,focus_ends_at,focus_label,gifts_received_count,reactions_received_count,updated_at";

const INTERACTION_COLUMNS =
  "id,target_user_id,sender_id,type,emoji,comment,created_at";

const GIFT_COLUMNS =
  "id,sender_id,receiver_id,amount,currency_emoji,message,created_at";
const GIFT_COLUMNS_WITH_FEE =
  "id,sender_id,receiver_id,amount,fee,currency_emoji,message,created_at";

export function localIso(d = new Date()): string {
  try {
    return d.toLocaleDateString("en-CA");
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

export function timeframeRange(tf: Timeframe, now = new Date()) {
  const today = localIso(now);
  if (tf === "today") {
    return { start: today, end: today, days: 1 };
  }
  if (tf === "week") {
    const base = new Date(`${today}T00:00:00`);
    const mondayOffset = (base.getDay() + 6) % 7;
    base.setDate(base.getDate() - mondayOffset);
    const start = localIso(base);
    const days = Math.max(1, Math.round((new Date(`${today}T00:00:00`).getTime() - base.getTime()) / 86400000) + 1);
    return { start, end: today, days };
  }
  const base = new Date(`${today}T00:00:00`);
  const start = `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, "0")}-01`;
  const days = base.getDate();
  return { start, end: today, days };
}

export function timeframeLabel(tf: Timeframe): string {
  if (tf === "today") return "Today";
  if (tf === "week") return "This Week";
  return "This Month";
}

function friendlyTableError(message: string): string {
  const lower = message.toLowerCase();
  if (
    lower.includes("does not exist") ||
    lower.includes("could not find the table") ||
    lower.includes("schema cache") ||
    lower.includes("send_gift") ||
    lower.includes("friend_interactions") ||
    lower.includes("gifts") ||
    lower.includes("cover_url") ||
    lower.includes("pet_type") ||
    lower.includes("pet_image_url") ||
    lower.includes("can_use_exclusive_dog") ||
    lower.includes("is_focusing") ||
    lower.includes("gifts_received_count") ||
    lower.includes("reactions_received_count")
  ) {
    return "Friends & social features aren't set up in Supabase yet. Run the Friends and Social Features SQL scripts once, then refresh.";
  }
  return message;
}

function cleanCount(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
}

function safeLocalDay(value: unknown): string {
  if (typeof value !== "string" || !value) return "";
  const ts = Date.parse(value);
  if (!Number.isFinite(ts)) return "";
  return localIso(new Date(ts));
}

// ── Profile sync ──────────────────────────────────────────────────────────────
export async function syncMyProfile(): Promise<{
  data: ProfileRecord | null;
  error: string | null;
}> {
  try {
    await initGamification();
    await refreshGamificationFromServer();
    const sb = supabaseBrowser();
    const { data: authData, error: authError } = await sb.auth.getUser();
    if (authError || !authData.user) {
      return { data: null, error: authError?.message ?? "Not signed in." };
    }
    const user = authData.user;
    const g = getGamificationState();
    const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
    const metaName =
      typeof meta.full_name === "string" && meta.full_name.trim()
        ? meta.full_name.trim()
        : typeof meta.name === "string" && meta.name.trim()
        ? meta.name.trim()
        : null;
    const emailName = user.email?.split("@")[0] ?? "";
    const displayName =
      g.name?.trim() ||
      metaName ||
      (emailName ? emailName.charAt(0).toUpperCase() + emailName.slice(1) : "Explorer");

    const requestedPetType = g.petType || "puppy";
    const canUseBundoqPixel =
      g.canUseBundoqPixel || isBundoqPixelAllowedEmail(user.email);
    const petType = isExclusiveDogPetType(requestedPetType)
      ? g.canUseExclusiveDog
        ? EXCLUSIVE_DOG_PET_TYPE
        : "puppy"
      : isBundoqPixelPetType(requestedPetType)
      ? canUseBundoqPixel
        ? BUNDOQ_PIXEL_PET_TYPE
        : "puppy"
      : requestedPetType;
    const payload = {
      user_id: user.id,
      display_name: displayName,
      avatar_url: g.avatarUrl ?? null,
      cover_url: g.coverUrl ?? null,
      currency_emoji: (g.currencyEmoji || "⭐").trim() || "⭐",
      pet_type: petType,
      pet_name: (g.petName || "Buddy").trim().slice(0, 24) || "Buddy",
      pet_image_url: g.petImageUrl ?? null,
      companion_visible: g.companionVisible !== false,
      email: user.email ?? null,
      points: Math.max(0, Math.round(g.points || 0)),
      current_streak: Math.max(0, Math.round(g.streak || 0)),
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await sb
      .from("profiles")
      .upsert(payload, { onConflict: "user_id" })
      .select(PROFILE_COLUMNS)
      .single();

    if (error || !data) {
      console.warn("[Social] Profile sync failed:", error);
      return {
        data: null,
        error: friendlyTableError(error?.message ?? "Could not sync your profile."),
      };
    }

    const profile = normalizeProfile(data);
    setExclusiveDogAccess(profile.can_use_exclusive_dog);
    return { data: profile, error: null };
  } catch (e) {
    console.warn("[Social] Profile sync failed:", e);
    return {
      data: null,
      error: e instanceof Error ? e.message : "Could not sync your profile.",
    };
  }
}

function normalizeProfile(raw: unknown): ProfileRecord {
  const r = (raw ?? {}) as Record<string, unknown>;
  const displayName =
    typeof r.display_name === "string" && r.display_name.trim()
      ? r.display_name.trim()
      : "Explorer";
  const fallbackPrefix =
    displayName.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 20) || "user";
  const code =
    typeof r.friend_code === "string" && r.friend_code
      ? r.friend_code
      : `${fallbackPrefix}-0000`;
  return {
    user_id: String(r.user_id ?? ""),
    display_name: displayName,
    avatar_url: typeof r.avatar_url === "string" && r.avatar_url ? r.avatar_url : null,
    cover_url: typeof r.cover_url === "string" && r.cover_url ? r.cover_url : null,
    currency_emoji:
      typeof r.currency_emoji === "string" && r.currency_emoji.trim()
        ? r.currency_emoji.trim()
        : "⭐",
    friend_code: code,
    points: cleanCount(r.points),
    current_streak: cleanCount(r.current_streak),
    pet_type:
      typeof r.pet_type === "string" && r.pet_type.trim() ? r.pet_type.trim() : "puppy",
    pet_name:
      typeof r.pet_name === "string" && r.pet_name.trim()
        ? r.pet_name.trim().slice(0, 24)
        : "Buddy",
    pet_image_url:
      typeof r.pet_image_url === "string" && r.pet_image_url ? r.pet_image_url : null,
    companion_visible: r.companion_visible !== false,
    can_use_exclusive_dog: r.can_use_exclusive_dog === true,
    is_focusing: r.is_focusing === true,
    focus_started_at:
      typeof r.focus_started_at === "string" && r.focus_started_at
        ? r.focus_started_at
        : null,
    focus_ends_at:
      typeof r.focus_ends_at === "string" && r.focus_ends_at ? r.focus_ends_at : null,
    focus_label:
      typeof r.focus_label === "string" && r.focus_label.trim()
        ? r.focus_label.trim()
        : null,
    gifts_received_count: cleanCount(r.gifts_received_count),
    reactions_received_count: cleanCount(r.reactions_received_count),
    updated_at: typeof r.updated_at === "string" ? r.updated_at : undefined,
  };
}

function emptyProfile(id: string): ProfileRecord {
  return {
    user_id: id,
    display_name: "MinaFlow friend",
    avatar_url: null,
    cover_url: null,
    currency_emoji: "⭐",
    friend_code: "—",
    points: 0,
    current_streak: 0,
    pet_type: "puppy",
    pet_name: "Buddy",
    pet_image_url: null,
    companion_visible: true,
    can_use_exclusive_dog: false,
    is_focusing: false,
    focus_started_at: null,
    focus_ends_at: null,
    focus_label: null,
    gifts_received_count: 0,
    reactions_received_count: 0,
  };
}

function normalizeGift(raw: unknown): GiftRecord | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id : "";
  const senderId = typeof r.sender_id === "string" ? r.sender_id : "";
  const receiverId = typeof r.receiver_id === "string" ? r.receiver_id : "";
  if (!id || !senderId || !receiverId) return null;
  const amount = cleanCount(r.amount);
  if (amount <= 0) return null;
  return {
    id,
    sender_id: senderId,
    receiver_id: receiverId,
    amount,
    fee: cleanCount(r.fee),
    currency_emoji:
      typeof r.currency_emoji === "string" && r.currency_emoji.trim()
        ? r.currency_emoji.trim()
        : "⭐",
    message:
      typeof r.message === "string" && r.message.trim() ? r.message.trim() : null,
    created_at:
      typeof r.created_at === "string" && r.created_at
        ? r.created_at
        : new Date().toISOString(),
  };
}

function normalizeInteraction(raw: unknown): FriendInteractionRecord | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id : "";
  const targetId = typeof r.target_user_id === "string" ? r.target_user_id : "";
  const senderId = typeof r.sender_id === "string" ? r.sender_id : "";
  const type = r.type === "comment" ? "comment" : r.type === "reaction" ? "reaction" : null;
  if (!id || !targetId || !senderId || !type) return null;
  return {
    id,
    target_user_id: targetId,
    sender_id: senderId,
    type,
    emoji: typeof r.emoji === "string" && r.emoji.trim() ? r.emoji.trim() : null,
    comment:
      typeof r.comment === "string" && r.comment.trim()
        ? r.comment.trim().slice(0, 140)
        : null,
    created_at:
      typeof r.created_at === "string" && r.created_at
        ? r.created_at
        : new Date().toISOString(),
  };
}

function normalizeDailyStat(row: Record<string, unknown>): DailyStatRow {
  return {
    user_id: String(row.user_id ?? ""),
    date:
      typeof row.date === "string"
        ? row.date.slice(0, 10)
        : localIso(new Date(String(row.date ?? ""))),
    tasks_done: cleanCount(row.tasks_done),
    tasks_total: cleanCount(row.tasks_total),
    habits_done: cleanCount(row.habits_done),
    habits_total: cleanCount(row.habits_total),
    pomodoro_sessions: cleanCount(row.pomodoro_sessions),
    pomodoro_minutes: cleanCount(row.pomodoro_minutes),
    points_earned: Number(row.points_earned) || 0,
  };
}

// ── Daily aggregated stats sync ───────────────────────────────────────────────
let statsChain: Promise<void> = Promise.resolve();

export function syncDailyStats(): Promise<void> {
  statsChain = statsChain.then(performStatsSync, performStatsSync);
  return statsChain;
}

async function performStatsSync(): Promise<void> {
  try {
    const sb = supabaseBrowser();
    const { data: authData, error: authError } = await sb.auth.getUser();
    if (authError || !authData.user) return;
    const userId = authData.user.id;

    const now = new Date();
    const today = localIso(now);
    const weekStart = timeframeRange("week", now).start;
    const monthStart = timeframeRange("month", now).start;
    const start = weekStart < monthStart ? weekStart : monthStart;

    const dates: string[] = [];
    const cursor = new Date(`${start}T00:00:00`);
    const endDay = new Date(`${today}T00:00:00`);
    while (cursor.getTime() <= endDay.getTime()) {
      dates.push(localIso(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    if (dates.length === 0) return;

    const startInstant = new Date(`${start}T00:00:00`).toISOString();
    const endInstant = new Date(`${today}T23:59:59.999`).toISOString();

    const [habitsRes, logsRes, tasksRes, sessionsRes] = await Promise.all([
      sb.from("habits").select("id,created_at").eq("archived", false),
      sb.from("habit_logs").select("habit_id,day").gte("day", start).lte("day", today),
      sb.from("tasks").select("id,due_date,status").gte("due_date", start).lte("due_date", today),
      sb
        .from("study_sessions")
        .select("kind,seconds,started_at")
        .eq("kind", "focus")
        .gte("started_at", startInstant)
        .lte("started_at", endInstant),
    ]);

    let sessionRows = (sessionsRes.data ?? []) as {
      kind?: string;
      seconds?: number;
      started_at?: string;
    }[];
    if (sessionsRes.error) {
      const fallback = await sb
        .from("focus_sessions")
        .select("kind,seconds,started_at")
        .eq("kind", "focus")
        .gte("started_at", startInstant)
        .lte("started_at", endInstant);
      sessionRows = (fallback.data ?? []) as typeof sessionRows;
    }

    type DayBucket = {
      tasks_done: number;
      tasks_total: number;
      habits_done: number;
      habits_total: number;
      pomodoro_sessions: number;
      pomodoro_minutes: number;
      points_earned: number;
    };
    const buckets = new Map<string, DayBucket>();
    const secondsByDay = new Map<string, number>();
    for (const date of dates) {
      buckets.set(date, {
        tasks_done: 0,
        tasks_total: 0,
        habits_done: 0,
        habits_total: 0,
        pomodoro_sessions: 0,
        pomodoro_minutes: 0,
        points_earned: 0,
      });
    }

    const tasks = (tasksRes.data ?? []) as {
      id?: string;
      due_date?: string | null;
      status?: string;
    }[];
    for (const t of tasks) {
      const day = typeof t.due_date === "string" ? t.due_date.slice(0, 10) : "";
      const bucket = buckets.get(day);
      if (!bucket) continue;
      bucket.tasks_total += 1;
      if (t.status === "completed") bucket.tasks_done += 1;
    }

    const activeHabits = (habitsRes.data ?? []) as {
      id?: string;
      created_at?: string | null;
    }[];
    const habitCreated = new Map<string, string>();
    for (const h of activeHabits) {
      if (typeof h.id !== "string") continue;
      const ts = typeof h.created_at === "string" ? Date.parse(h.created_at) : NaN;
      habitCreated.set(h.id, Number.isFinite(ts) ? localIso(new Date(ts)) : "");
    }
    if (!habitsRes.error) {
      for (const date of dates) {
        const bucket = buckets.get(date);
        if (!bucket) continue;
        let total = 0;
        for (const createdDay of habitCreated.values()) {
          if (!createdDay || createdDay <= date) total += 1;
        }
        bucket.habits_total = total;
      }
    }

    const logs = (logsRes.data ?? []) as { habit_id?: string; day?: string }[];
    if (!logsRes.error) {
      const seen = new Set<string>();
      for (const log of logs) {
        if (typeof log.habit_id !== "string" || typeof log.day !== "string") continue;
        if (!habitCreated.has(log.habit_id)) continue;
        const key = `${log.habit_id}|${log.day}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const bucket = buckets.get(log.day);
        if (bucket) bucket.habits_done += 1;
      }
    }

    for (const s of sessionRows) {
      const day = safeLocalDay(s.started_at);
      const bucket = buckets.get(day);
      if (!bucket) continue;
      bucket.pomodoro_sessions += 1;
      secondsByDay.set(day, (secondsByDay.get(day) ?? 0) + Math.max(0, Number(s.seconds) || 0));
    }

    const rows = dates.map((date) => {
      const bucket = buckets.get(date)!;
      bucket.pomodoro_minutes = Math.round((secondsByDay.get(date) ?? 0) / 60);
      bucket.points_earned =
        bucket.tasks_done * 1 +
        bucket.habits_done * 2 +
        bucket.pomodoro_sessions * 3;
      return {
        user_id: userId,
        date,
        tasks_done: bucket.tasks_done,
        tasks_total: bucket.tasks_total,
        habits_done: bucket.habits_done,
        habits_total: bucket.habits_total,
        pomodoro_sessions: bucket.pomodoro_sessions,
        pomodoro_minutes: bucket.pomodoro_minutes,
        points_earned: bucket.points_earned,
        updated_at: new Date().toISOString(),
      };
    });

    const { error } = await sb
      .from("daily_stats")
      .upsert(rows, { onConflict: "user_id,date" });
    if (error) {
      console.warn("[Social] Daily stats sync failed:", error.message);
    }
  } catch (e) {
    console.warn("[Social] Daily stats sync failed:", e);
  }
}

// ── Debounced auto-sync ───────────────────────────────────────────────────────
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let pendingProfile = false;
let pendingStats = false;
let skipStatsForNextGamificationEmit = false;
let syncChain: Promise<void> = Promise.resolve();

const SOCIAL_UPDATED_EVENT = "minaflow:social-updated";

export function notifySocialUpdated() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(SOCIAL_UPDATED_EVENT));
}

export function subscribeSocialUpdates(fn: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(SOCIAL_UPDATED_EVENT, fn);
  return () => window.removeEventListener(SOCIAL_UPDATED_EVENT, fn);
}

/** Keeps an explicit points reset from being overwritten by the next auto stats recompute. */
export function suppressNextStatsAutoSync() {
  skipStatsForNextGamificationEmit = true;
}

export function scheduleSocialSync(opts: { profile?: boolean; stats?: boolean } = {}) {
  if (opts.profile) pendingProfile = true;
  if (opts.stats) pendingStats = true;
  if (!pendingProfile && !pendingStats) return;
  if (typeof window === "undefined") return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    const doProfile = pendingProfile;
    const doStats = pendingStats;
    pendingProfile = false;
    pendingStats = false;
    syncChain = syncChain
      .then(async () => {
        if (doProfile) await syncMyProfile();
        if (doStats) await syncDailyStats();
      })
      .catch(() => {
        /* offline or tables not created yet */
      });
  }, 800);
}

let initSocialPromise: Promise<void> | null = null;

export function initSocial(): Promise<void> {
  if (initSocialPromise) return initSocialPromise;
  initSocialPromise = (async () => {
    try {
      await initGamification();
    } catch {
      /* continue with local state */
    }
    await syncMyProfile();
    await syncDailyStats();
  })();
  return initSocialPromise;
}

export function installSocialAutoSync(): () => void {
  return subscribeGamification(() => {
    const skipStats = skipStatsForNextGamificationEmit;
    skipStatsForNextGamificationEmit = false;
    scheduleSocialSync({ profile: true, stats: !skipStats });
  });
}

// ── Overview loading ─────────────────────────────────────────────────────────
export async function fetchSocialOverview(): Promise<{
  data: SocialOverview | null;
  error: string | null;
}> {
  const sb = supabaseBrowser();
  const profileRes = await syncMyProfile();
  if (!profileRes.data) {
    return { data: null, error: profileRes.error ?? "Could not load your profile." };
  }
  const me = profileRes.data;
  const uid = me.user_id;

  await syncDailyStats();

  const [friendshipsRes, pendingRes] = await Promise.all([
    sb
      .from("friendships")
      .select("id,requester_id,addressee_id,status,created_at")
      .or(`requester_id.eq.${uid},addressee_id.eq.${uid}`),
    sb.rpc("get_pending_friendships"),
  ]);

  if (friendshipsRes.error) {
    return { data: null, error: friendlyTableError(friendshipsRes.error.message) };
  }
  if (pendingRes.error) {
    return { data: null, error: friendlyTableError(pendingRes.error.message) };
  }

  type FriendshipRow = {
    id: string;
    requester_id: string;
    addressee_id: string;
    status: FriendshipStatus;
  };
  const relationships = (friendshipsRes.data ?? []) as FriendshipRow[];
  const acceptedRelationships = relationships.filter((r) => r.status === "accepted");
  const acceptedIds = Array.from(
    new Set(
      acceptedRelationships
        .map((r) => (r.requester_id === uid ? r.addressee_id : r.requester_id))
        .filter((id) => id && id !== uid)
    )
  );
  const friendLinks = acceptedRelationships
    .map((r) => ({
      friendship_id: r.id,
      user_id: r.requester_id === uid ? r.addressee_id : r.requester_id,
    }))
    .filter((link) => link.friendship_id && link.user_id && link.user_id !== uid);

  const ids = [uid, ...acceptedIds];
  const now = new Date();
  const today = localIso(now);
  const weekStart = timeframeRange("week", now).start;
  const monthStart = timeframeRange("month", now).start;
  const statsStart = weekStart < monthStart ? weekStart : monthStart;

  const [profilesRes, statsRes, interactionsRes] = await Promise.all([
    sb.from("profiles").select(PROFILE_COLUMNS).in("user_id", ids),
    sb
      .from("daily_stats")
      .select(
        "user_id,date,tasks_done,tasks_total,habits_done,habits_total,pomodoro_sessions,pomodoro_minutes,points_earned"
      )
      .in("user_id", ids)
      .gte("date", statsStart)
      .lte("date", today),
    sb
      .from("friend_interactions")
      .select(INTERACTION_COLUMNS)
      .in("target_user_id", ids)
      .order("created_at", { ascending: false })
      .limit(500),
  ]);

  if (profilesRes.error) {
    return { data: null, error: friendlyTableError(profilesRes.error.message) };
  }
  if (statsRes.error) {
    return { data: null, error: friendlyTableError(statsRes.error.message) };
  }
  if (interactionsRes.error) {
    return {
      data: null,
      error: friendlyTableError(interactionsRes.error.message),
    };
  }

  const profileMap = new Map<string, ProfileRecord>();
  for (const raw of profilesRes.data ?? []) {
    const p = normalizeProfile(raw);
    if (p.user_id) profileMap.set(p.user_id, p);
  }
  profileMap.set(uid, me);

  const friends: ProfileRecord[] = acceptedIds.map(
    (id) => profileMap.get(id) ?? emptyProfile(id)
  );

  const pendingRows = (pendingRes.data ?? []) as Record<string, unknown>[];
  const pending: PendingRequest[] = pendingRows
    .map((row): PendingRequest => ({
      friendship_id: String(row.friendship_id ?? ""),
      direction: row.direction === "incoming" ? "incoming" : "outgoing",
      other_user_id: String(row.other_user_id ?? ""),
      display_name:
        typeof row.display_name === "string" && row.display_name.trim()
          ? row.display_name.trim()
          : "MinaFlow user",
      avatar_url: typeof row.avatar_url === "string" && row.avatar_url ? row.avatar_url : null,
      friend_code: typeof row.friend_code === "string" ? row.friend_code : "—",
      currency_emoji:
        typeof row.currency_emoji === "string" && row.currency_emoji.trim()
          ? row.currency_emoji.trim()
          : "⭐",
      created_at: typeof row.created_at === "string" ? row.created_at : "",
    }))
    .filter((row) => row.friendship_id);

  const stats: DailyStatRow[] = ((statsRes.data ?? []) as Record<string, unknown>[]).map(
    normalizeDailyStat
  );

  const interactions: FriendInteractionRecord[] = ((interactionsRes.data ?? []) as Record<
    string,
    unknown
  >[])
    .map(normalizeInteraction)
    .filter((x): x is FriendInteractionRecord => Boolean(x));

  return {
    data: {
      me,
      friends,
      friendLinks,
      pendingIncoming: pending.filter((p) => p.direction === "incoming"),
      pendingOutgoing: pending.filter((p) => p.direction === "outgoing"),
      stats,
      interactions,
    },
    error: null,
  };
}

// ── Friend actions ────────────────────────────────────────────────────────────
export async function lookupFriend(query: string): Promise<{
  data: LookupResult | null;
  error: string | null;
}> {
  const trimmed = query.trim();
  if (!trimmed) return { data: null, error: null };
  try {
    const sb = supabaseBrowser();
    const { data, error } = await sb.rpc("lookup_friend", { p_query: trimmed });
    if (error) return { data: null, error: friendlyTableError(error.message) };
    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
    if (!row) return { data: null, error: null };
    return {
      data: {
        user_id: String(row.user_id ?? ""),
        display_name:
          typeof row.display_name === "string" && row.display_name.trim()
            ? row.display_name.trim()
            : "MinaFlow user",
        avatar_url: typeof row.avatar_url === "string" && row.avatar_url ? row.avatar_url : null,
        friend_code: typeof row.friend_code === "string" ? row.friend_code : "—",
        currency_emoji:
          typeof row.currency_emoji === "string" && row.currency_emoji.trim()
            ? row.currency_emoji.trim()
            : "⭐",
        current_streak: cleanCount(row.current_streak),
      },
      error: null,
    };
  } catch (e) {
    return {
      data: null,
      error: e instanceof Error ? e.message : "Could not search for that friend.",
    };
  }
}

export async function sendFriendRequest(targetUserId: string): Promise<string | null> {
  try {
    const sb = supabaseBrowser();
    const { data: authData } = await sb.auth.getUser();
    const uid = authData.user?.id;
    if (!uid) return "Not signed in.";
    if (uid === targetUserId) return "You can't add yourself.";
    const { error } = await sb.from("friendships").insert({
      requester_id: uid,
      addressee_id: targetUserId,
      status: "pending",
    });
    if (!error) return null;
    if (error.code === "23505") return "A request or friendship already exists with this user.";
    if (error.code === "23514") return "You can't send a request to yourself.";
    return friendlyTableError(error.message);
  } catch (e) {
    return e instanceof Error ? e.message : "Could not send friend request.";
  }
}

export async function acceptFriendRequest(friendshipId: string): Promise<string | null> {
  try {
    const sb = supabaseBrowser();
    const { data: authData } = await sb.auth.getUser();
    const uid = authData.user?.id;
    if (!uid) return "Not signed in.";
    const { error } = await sb
      .from("friendships")
      .update({ status: "accepted" })
      .eq("id", friendshipId)
      .eq("addressee_id", uid);
    return error ? friendlyTableError(error.message) : null;
  } catch (e) {
    return e instanceof Error ? e.message : "Could not accept request.";
  }
}

export async function removeFriendship(friendshipId: string): Promise<string | null> {
  try {
    const sb = supabaseBrowser();
    const { error } = await sb.from("friendships").delete().eq("id", friendshipId);
    return error ? friendlyTableError(error.message) : null;
  } catch (e) {
    return e instanceof Error ? e.message : "Could not update friendship.";
  }
}

// ── Focus status, gifts, reactions & friend profiles ──────────────────────────
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isFocusingNow(
  profile: Pick<ProfileRecord, "is_focusing" | "focus_ends_at"> | null | undefined
): boolean {
  if (!profile || !profile.is_focusing || !profile.focus_ends_at) return false;
  const ends = Date.parse(profile.focus_ends_at);
  return Number.isFinite(ends) && ends > Date.now();
}

export async function setFocusStatus(input: {
  focusing: boolean;
  startedAt: string | null;
  endsAt: string | null;
}): Promise<void> {
  try {
    const sb = supabaseBrowser();
    const { data: authData, error: authError } = await sb.auth.getUser();
    if (authError || !authData.user) return;
    const focusing = input.focusing === true;
    const { error } = await sb
      .from("profiles")
      .update({
        is_focusing: focusing,
        focus_started_at: focusing ? input.startedAt : null,
        focus_ends_at: focusing ? input.endsAt : null,
        focus_label: focusing ? "Focus Session" : null,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", authData.user.id);
    if (!error) notifySocialUpdated();
  } catch {
    /* offline or profile table not ready yet */
  }
}

export async function sendInteraction(input: {
  targetUserId: string;
  type: "reaction" | "comment";
  emoji?: string;
  comment?: string;
}): Promise<string | null> {
  try {
    const targetUserId = input.targetUserId.trim();
    if (!UUID_RE.test(targetUserId)) return "That friend profile is not valid.";
    const sb = supabaseBrowser();
    const { data: authData, error: authError } = await sb.auth.getUser();
    const uid = authData.user?.id;
    if (authError || !uid) return "Not signed in.";
    if (uid === targetUserId) return "You can't support yourself here — share support with a friend.";

    let emoji: string | null = null;
    let comment: string | null = null;
    if (input.type === "reaction") {
      emoji = (input.emoji ?? "").trim();
      if (!emoji || !SUPPORT_REACTIONS.includes(emoji)) {
        return "Choose a reaction to send.";
      }
    } else if (input.type === "comment") {
      comment = Array.from((input.comment ?? "").trim()).slice(0, 140).join("");
      if (!comment) return "Write a short cheer first.";
    } else {
      return "Unsupported support type.";
    }

    const { error } = await sb.from("friend_interactions").insert({
      target_user_id: targetUserId,
      sender_id: uid,
      type: input.type,
      emoji,
      comment,
    });
    if (error) {
      if (error.code === "42501" || error.message.toLowerCase().includes("row-level security")) {
        return "You can only send support to accepted friends.";
      }
      if (error.code === "23514") return "That support message isn't valid.";
      return friendlyTableError(error.message);
    }
    if (input.type === "reaction" && emoji) {
      const avatarEvent = triggerAvatarReaction(emoji);
      if (emoji === "😭") {
        void playCryReactionSound({ eventId: avatarEvent?.id ?? null }).catch((error) => {
          console.warn("[Cry] Reaction sound failed:", error);
        });
      }
    }
    notifySocialUpdated();
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "Could not send support.";
  }
}

function triggerNudgePush(targetUserId: string, message: string): void {
  if (typeof window === "undefined") return;
  try {
    void fetch("/api/nudge/push", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      keepalive: true,
      body: JSON.stringify({ targetUserId, message }),
    }).catch((pushError) => {
      console.warn("[Nudge] Push request failed:", pushError);
    });
  } catch (pushError) {
    console.warn("[Nudge] Push request failed:", pushError);
  }
}

function triggerGiftPush(
  targetUserId: string,
  amount: number,
  currencyEmoji: string,
  message: string
): void {
  if (typeof window === "undefined") return;
  try {
    void fetch("/api/gift/push", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      keepalive: true,
      body: JSON.stringify({ targetUserId, amount, currencyEmoji, message }),
    }).catch((pushError) => {
      console.warn("[Gift] Push request failed:", pushError);
    });
  } catch (pushError) {
    console.warn("[Gift] Push request failed:", pushError);
  }
}

export async function sendNudge(
  targetUserId: string,
  message: string
): Promise<string | null> {
  const selected = message.trim();
  if (!isNudgeMessage(selected)) return "Choose a nudge message.";
  const error = await sendInteraction({
    targetUserId,
    type: "comment",
    comment: formatNudgeComment(selected),
  });
  if (!error) {
    triggerAvatarNudge(selected);
    triggerNudgePush(targetUserId.trim(), selected);
    return null;
  }
  if (error.toLowerCase().includes("accepted friends")) {
    return "You can only nudge accepted friends.";
  }
  if (error.toLowerCase().includes("support yourself")) {
    return "You can't nudge yourself.";
  }
  return error;
}

function triggerFriendActionPush(
  targetUserId: string,
  action: PrivatePairAction,
  actionId: string
): void {
  if (typeof window === "undefined") return;
  try {
    void fetch("/api/friend-action/push", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      keepalive: true,
      body: JSON.stringify({ targetUserId, action, actionId }),
    }).catch((pushError) => {
      console.warn("[FriendAction] Push request failed:", pushError);
    });
  } catch (pushError) {
    console.warn("[FriendAction] Push request failed:", pushError);
  }
}

export type SendPrivatePairActionResult = {
  ok: boolean;
  error: string | null;
  remainingSeconds?: number;
  id?: string;
  createdAt?: string;
};

export async function sendPrivatePairAction(
  targetUserId: string,
  action: PrivatePairAction
): Promise<SendPrivatePairActionResult> {
  try {
    const target = targetUserId.trim();
    if (!UUID_RE.test(target)) {
      return { ok: false, error: "That friend profile is not valid." };
    }
    const sb = supabaseBrowser();
    const { data: authData, error: authError } = await sb.auth.getUser();
    if (authError || !authData.user) return { ok: false, error: "Not signed in." };
    if (authData.user.id === target) {
      return { ok: false, error: "You can't send this to yourself." };
    }

    const { data, error } = await sb.rpc("send_friend_action", {
      p_target_user_id: target,
      p_action: action,
    });
    if (error) {
      const lower = (error.message ?? "").toLowerCase();
      if (lower.includes("approved accounts")) {
        return { ok: false, error: "This action is only available for approved accounts." };
      }
      if (lower.includes("accepted friends")) {
        return { ok: false, error: "You can only use this with accepted friends." };
      }
      if (lower.includes("yourself")) {
        return { ok: false, error: "You can't send this to yourself." };
      }
      if (error.code === "28000" || lower.includes("not authenticated")) {
        return { ok: false, error: "Not signed in." };
      }
      if (error.code === "42883" || lower.includes("send_friend_action")) {
        return { ok: false, error: "Private pair actions are not set up yet. Run the Supabase migration." };
      }
      return { ok: false, error: friendlyTableError(error.message) };
    }

    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
    if (!row) return { ok: false, error: "Could not send that action." };
    if (row.ok !== true) {
      if (row.reason === "cooldown") {
        const seconds = Number(row.remaining_seconds);
        return {
          ok: false,
          error: "Scream is on cooldown.",
          remainingSeconds:
            Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : undefined,
        };
      }
      return { ok: false, error: "Could not send that action." };
    }

    const actionId = typeof row.id === "string" ? row.id : "";
    const createdAt =
      typeof row.created_at === "string" && row.created_at
        ? row.created_at
        : new Date().toISOString();
    triggerPrivatePairAvatar(action);
    triggerFriendActionPush(target, action, actionId);
    notifySocialUpdated();
    return { ok: true, error: null, id: actionId, createdAt };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not send that action." };
  }
}

async function fetchGiftRows(
  sb: ReturnType<typeof supabaseBrowser>,
  userId: string
): Promise<{ data: Record<string, unknown>[] | null; error: { message: string } | null }> {
  const buildQuery = (columns: string) =>
    sb
      .from("gifts")
      .select(columns)
      .or(`sender_id.eq.${userId},receiver_id.eq.${userId}`)
      .order("created_at", { ascending: false })
      .limit(1000);

  const withFee = await buildQuery(GIFT_COLUMNS_WITH_FEE);
  if (!withFee.error) {
    return {
      data: (withFee.data ?? null) as unknown as Record<string, unknown>[] | null,
      error: null,
    };
  }
  const message = (withFee.error.message ?? "").toLowerCase();
  if (
    message.includes("fee") ||
    message.includes("column") ||
    message.includes("schema cache")
  ) {
    const fallback = await buildQuery(GIFT_COLUMNS);
    return {
      data: (fallback.data ?? null) as unknown as Record<string, unknown>[] | null,
      error: fallback.error,
    };
  }
  return { data: null, error: withFee.error };
}

function friendlyGiftError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("yourself")) return "You can't send a gift to yourself.";
  if (lower.includes("accepted friends")) {
    return "You can only send gifts to accepted friends.";
  }
  if (lower.includes("not enough") || lower.includes("insufficient")) {
    return message || "Not enough coins to cover the gift and its fee.";
  }
  if (lower.includes("row-level security") || lower.includes("permission")) {
    return "You can only send gifts to accepted friends.";
  }
  if (
    lower.includes("send_gift") ||
    lower.includes("gifts") ||
    lower.includes("does not exist") ||
    lower.includes("schema cache") ||
    lower.includes("could not find")
  ) {
    return friendlyTableError(message);
  }
  return message || "Could not send gift.";
}

export async function sendGift(input: {
  receiverId: string;
  receiverName?: string;
  amount: number;
  message?: string;
}): Promise<{ data: SendGiftResult | null; error: string | null }> {
  const receiverId = input.receiverId.trim();
  const receiverName = input.receiverName?.trim() ?? "";
  if (!UUID_RE.test(receiverId)) {
    return { data: null, error: "That friend profile is not valid." };
  }
  const amount = Math.floor(Number(input.amount));
  if (!Number.isFinite(amount) || amount <= 0) {
    return { data: null, error: "Enter a gift amount of at least 1." };
  }
  if (amount > 1000000) {
    return { data: null, error: "That gift amount is too large." };
  }

  try {
    const sb = supabaseBrowser();
    const synced = await syncMyProfile();
    if (synced.error && !synced.data) {
      return { data: null, error: synced.error };
    }
    const g = getGamificationState();
    const preview = buildGiftPreview(amount, g.points);
    if (!preview.canAfford) {
      return {
        data: null,
        error: `Not enough coins. You need ${preview.totalDeducted} coins to cover the fee.`,
      };
    }

    const message = Array.from((input.message ?? "").trim()).slice(0, 200).join("");
    const { data, error } = await sb.rpc("send_gift", {
      p_receiver_id: receiverId,
      p_amount: amount,
      p_message: message || null,
    });
    if (error) {
      console.warn("[Social] send_gift failed:", error);
      return { data: null, error: friendlyGiftError(error.message) };
    }

    let row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
    if (typeof row === "string") {
      try {
        row = JSON.parse(row) as Record<string, unknown>;
      } catch {
        row = null;
      }
    }
    const senderPointsRaw = Number(row?.sender_points);
    const senderPoints = Number.isFinite(senderPointsRaw)
      ? Math.max(0, Math.round(senderPointsRaw))
      : Math.max(0, Math.max(0, Math.round(Number(g.points) || 0)) - preview.totalDeducted);
    const feeRaw = Number(row?.fee);
    const fee = Number.isFinite(feeRaw) && feeRaw >= 0 ? Math.round(feeRaw) : preview.fee;
    const totalRaw = Number(row?.total_deducted);
    const total =
      Number.isFinite(totalRaw) && totalRaw >= 0
        ? Math.round(totalRaw)
        : preview.totalDeducted;
    const receiverPointsRaw = Number(row?.receiver_points);
    const result: SendGiftResult = {
      giftId: typeof row?.gift_id === "string" ? row.gift_id : "",
      senderPoints,
      receiverPoints: Number.isFinite(receiverPointsRaw)
        ? Math.max(0, Math.round(receiverPointsRaw))
        : 0,
      currencyEmoji:
        typeof row?.currency_emoji === "string" && row.currency_emoji.trim()
          ? row.currency_emoji.trim()
          : g.currencyEmoji,
      amount,
      fee,
      total,
    };

    syncPointsFromServer(senderPoints);
    notifySocialUpdated();
    triggerGiftPush(receiverId, amount, result.currencyEmoji, message);
    showNoticeToast(
      receiverName
        ? `Sent ${amount} coins to ${receiverName}! Fee deducted from you: ${fee} coins`
        : `Sent ${amount} coins! Fee deducted from you: ${fee} coins`,
      "Gift sent"
    );
    return { data: result, error: null };
  } catch (e) {
    console.warn("[Social] sendGift failed:", e);
    return {
      data: null,
      error: e instanceof Error ? friendlyGiftError(e.message) : "Could not send gift.",
    };
  }
}

async function fetchAllDailyStatsForUser(
  sb: ReturnType<typeof supabaseBrowser>,
  userId: string
): Promise<{ data: DailyStatRow[] | null; error: string | null }> {
  const pageSize = 1000;
  const all: Record<string, unknown>[] = [];
  for (let page = 0; page < 20; page += 1) {
    const from = page * pageSize;
    const { data, error } = await sb
      .from("daily_stats")
      .select(
        "user_id,date,tasks_done,tasks_total,habits_done,habits_total,pomodoro_sessions,pomodoro_minutes,points_earned"
      )
      .eq("user_id", userId)
      .order("date", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) return { data: null, error: error.message };
    const rows = (data ?? []) as Record<string, unknown>[];
    all.push(...rows);
    if (rows.length < pageSize) break;
  }
  return { data: all.map(normalizeDailyStat), error: null };
}

function computeAchievements(
  profile: ProfileRecord,
  stats: FriendProfileStats,
  statsRows: DailyStatRow[]
): AchievementBadge[] {
  const hasPerfectDay = statsRows.some(
    (row) =>
      (row.tasks_total > 0 && row.tasks_done >= row.tasks_total) ||
      (row.habits_total > 0 && row.habits_done >= row.habits_total)
  );
  return [
    {
      id: "first-session",
      label: "First Session",
      description: "Complete your first Pomodoro focus session.",
      emoji: "⏱️",
      unlocked: stats.pomodoroSessions >= 1,
    },
    {
      id: "streak-7",
      label: "7-Day Streak",
      description: "Keep a daily streak going for 7 days.",
      emoji: "🔥",
      unlocked: profile.current_streak >= 7,
    },
    {
      id: "perfect-day",
      label: "100% Day",
      description: "Finish every scheduled task or habit in a single day.",
      emoji: "🌟",
      unlocked: hasPerfectDay,
    },
    {
      id: "generous-friend",
      label: "Generous Friend",
      description: "Send a gift to a friend.",
      emoji: "🎁",
      unlocked: stats.giftsSent >= 1,
    },
    {
      id: "focus-master",
      label: "Focus Master",
      description: "Log at least 100 Pomodoro minutes.",
      emoji: "🧠",
      unlocked: stats.pomodoroMinutes >= 100,
    },
  ];
}

export async function fetchFriendProfile(targetUserId: string): Promise<{
  data: FriendProfileData | null;
  error: string | null;
}> {
  const userId = targetUserId.trim();
  if (!UUID_RE.test(userId)) {
    return { data: null, error: "Profile not found." };
  }
  try {
    const sb = supabaseBrowser();
    const { data: authData, error: authError } = await sb.auth.getUser();
    if (authError || !authData.user) {
      return { data: null, error: "Not signed in." };
    }
    const uid = authData.user.id;
    const isSelf = uid === userId;

    if (isSelf) {
      const synced = await syncMyProfile();
      if (!synced.data) {
        return {
          data: null,
          error: synced.error ?? "Could not load your profile.",
        };
      }
      await syncDailyStats();
    }

    const [profileRes, statsRes, giftsRes, interactionsRes] = await Promise.all([
      sb.from("profiles").select(PROFILE_COLUMNS).eq("user_id", userId).maybeSingle(),
      fetchAllDailyStatsForUser(sb, userId),
      fetchGiftRows(sb, userId),
      sb
        .from("friend_interactions")
        .select(INTERACTION_COLUMNS)
        .eq("target_user_id", userId)
        .order("created_at", { ascending: false })
        .limit(500),
    ]);

    if (profileRes.error) {
      return { data: null, error: friendlyTableError(profileRes.error.message) };
    }
    if (!profileRes.data) {
      return {
        data: null,
        error: isSelf
          ? "Could not find your profile."
          : "This profile is only visible to accepted friends.",
      };
    }
    if (statsRes.error) {
      return { data: null, error: friendlyTableError(statsRes.error) };
    }
    if (giftsRes.error) {
      return { data: null, error: friendlyTableError(giftsRes.error.message) };
    }
    if (interactionsRes.error) {
      return { data: null, error: friendlyTableError(interactionsRes.error.message) };
    }

    const profile = normalizeProfile(profileRes.data);
    const statsRows = statsRes.data ?? [];
    const gifts = ((giftsRes.data ?? []) as Record<string, unknown>[])
      .map(normalizeGift)
      .filter((x): x is GiftRecord => Boolean(x));
    const interactions = ((interactionsRes.data ?? []) as Record<string, unknown>[])
      .map(normalizeInteraction)
      .filter((x): x is FriendInteractionRecord => Boolean(x));

    const otherIds = Array.from(
      new Set(
        [
          ...gifts.flatMap((g) => [g.sender_id, g.receiver_id]),
          ...interactions.map((i) => i.sender_id),
        ].filter((id) => id && id !== userId)
      )
    );
    const people: Record<string, PersonSummary> = {
      [userId]: {
        display_name: profile.display_name,
        avatar_url: profile.avatar_url,
      },
    };
    if (otherIds.length > 0) {
      const { data: peopleRows } = await sb
        .from("profiles")
        .select("user_id,display_name,avatar_url")
        .in("user_id", otherIds);
      for (const raw of (peopleRows ?? []) as Record<string, unknown>[]) {
        const id = typeof raw.user_id === "string" ? raw.user_id : "";
        if (!id) continue;
        people[id] = {
          display_name:
            typeof raw.display_name === "string" && raw.display_name.trim()
              ? raw.display_name.trim()
              : "MinaFlow friend",
          avatar_url:
            typeof raw.avatar_url === "string" && raw.avatar_url ? raw.avatar_url : null,
        };
      }
    }

    let tasksDone = 0;
    let tasksTotal = 0;
    let habitsDone = 0;
    let habitsTotal = 0;
    let pomodoroSessions = 0;
    let pomodoroMinutes = 0;
    for (const row of statsRows) {
      tasksDone += row.tasks_done;
      tasksTotal += row.tasks_total;
      habitsDone += row.habits_done;
      habitsTotal += row.habits_total;
      pomodoroSessions += row.pomodoro_sessions;
      pomodoroMinutes += row.pomodoro_minutes;
    }

    const receivedByEmoji = new Map<string, { amount: number; count: number }>();
    let totalReceived = 0;
    let receivedRows = 0;
    let sentGiftCount = 0;
    for (const gift of gifts) {
      if (gift.receiver_id === userId) {
        receivedRows += 1;
        totalReceived += gift.amount;
        const key = gift.currency_emoji || "⭐";
        const current = receivedByEmoji.get(key) ?? { amount: 0, count: 0 };
        current.amount += gift.amount;
        current.count += 1;
        receivedByEmoji.set(key, current);
      }
      if (gift.sender_id === userId) sentGiftCount += 1;
    }
    const received = Array.from(receivedByEmoji.entries())
      .map(([emoji, value]) => ({ emoji, amount: value.amount, count: value.count }))
      .sort((a, b) => b.amount - a.amount);

    const reactionRows = interactions.filter(
      (i) => i.target_user_id === userId && i.type === "reaction"
    ).length;
    const giftsReceived = Math.max(profile.gifts_received_count, receivedRows);
    const reactionsReceived = Math.max(profile.reactions_received_count, reactionRows);

    const stats: FriendProfileStats = {
      tasksDone,
      tasksTotal,
      tasksPct: tasksTotal > 0 ? (tasksDone / tasksTotal) * 100 : null,
      habitsDone,
      habitsTotal,
      habitsPct: habitsTotal > 0 ? (habitsDone / habitsTotal) * 100 : null,
      pomodoroSessions,
      pomodoroMinutes,
      giftsReceived,
      giftsSent: sentGiftCount,
      reactionsReceived,
    };

    const wallet: WalletSummary = {
      ownEmoji: profile.currency_emoji,
      ownPoints: profile.points,
      received,
      totalReceived,
      receivedGiftCount: giftsReceived,
      sentGiftCount,
    };

    return {
      data: {
        profile,
        viewerId: uid,
        isSelf,
        stats,
        wallet,
        badges: computeAchievements(profile, stats, statsRows),
        gifts: gifts.slice(0, 40),
        interactions,
        people,
      },
      error: null,
    };
  } catch (e) {
    console.warn("[Social] fetchFriendProfile failed:", e);
    return {
      data: null,
      error: e instanceof Error ? e.message : "Could not load that profile.",
    };
  }
}

// ── Fair leaderboard aggregation ──────────────────────────────────────────────
export function buildLeaderboard(
  overview: SocialOverview,
  timeframe: Timeframe,
  tab: RankingTab
): LeaderboardResult {
  const { start, end } = timeframeRange(timeframe);
  const users: ProfileRecord[] = [overview.me, ...overview.friends];
  const unique = new Map<string, ProfileRecord>();
  for (const u of users) if (u?.user_id) unique.set(u.user_id, u);

  const totals = new Map<
    string,
    {
      tasksDone: number;
      tasksTotal: number;
      habitsDone: number;
      habitsTotal: number;
      pomodoroSessions: number;
      pomodoroMinutes: number;
    }
  >();
  for (const id of unique.keys()) {
    totals.set(id, {
      tasksDone: 0,
      tasksTotal: 0,
      habitsDone: 0,
      habitsTotal: 0,
      pomodoroSessions: 0,
      pomodoroMinutes: 0,
    });
  }

  for (const s of overview.stats) {
    if (s.date < start || s.date > end) continue;
    const agg = totals.get(s.user_id);
    if (!agg) continue;
    agg.tasksDone += s.tasks_done;
    agg.tasksTotal += s.tasks_total;
    agg.habitsDone += s.habits_done;
    agg.habitsTotal += s.habits_total;
    agg.pomodoroSessions += s.pomodoro_sessions;
    agg.pomodoroMinutes += s.pomodoro_minutes;
  }

  const entries: LeaderboardEntry[] = Array.from(unique.values()).map((profile) => {
    const agg = totals.get(profile.user_id)!;
    return {
      profile,
      isMe: profile.user_id === overview.me.user_id,
      tasksDone: agg.tasksDone,
      tasksTotal: agg.tasksTotal,
      tasksPct: agg.tasksTotal > 0 ? (agg.tasksDone / agg.tasksTotal) * 100 : null,
      habitsDone: agg.habitsDone,
      habitsTotal: agg.habitsTotal,
      habitsPct: agg.habitsTotal > 0 ? (agg.habitsDone / agg.habitsTotal) * 100 : null,
      pomodoroSessions: agg.pomodoroSessions,
      pomodoroMinutes: agg.pomodoroMinutes,
    };
  });

  const byName = (a: LeaderboardEntry, b: LeaderboardEntry) =>
    a.profile.display_name.localeCompare(b.profile.display_name, undefined, {
      sensitivity: "base",
    });

  entries.sort((a, b) => {
    if (tab === "overall") {
      return (
        b.profile.points - a.profile.points ||
        b.profile.current_streak - a.profile.current_streak ||
        byName(a, b)
      );
    }
    if (tab === "tasks" || tab === "habits") {
      const aPct = tab === "tasks" ? a.tasksPct : a.habitsPct;
      const bPct = tab === "tasks" ? b.tasksPct : b.habitsPct;
      const aMissing = aPct === null ? 1 : 0;
      const bMissing = bPct === null ? 1 : 0;
      if (aMissing !== bMissing) return aMissing - bMissing;
      if (aPct !== null && bPct !== null && bPct !== aPct) return bPct - aPct;
      if (tab === "tasks") {
        return (
          b.tasksDone - a.tasksDone ||
          b.tasksTotal - a.tasksTotal ||
          b.profile.points - a.profile.points ||
          byName(a, b)
        );
      }
      return (
        b.habitsDone - a.habitsDone ||
        b.habitsTotal - a.habitsTotal ||
        b.profile.points - a.profile.points ||
        byName(a, b)
      );
    }
    return (
      b.pomodoroSessions - a.pomodoroSessions ||
      b.pomodoroMinutes - a.pomodoroMinutes ||
      b.profile.points - a.profile.points ||
      byName(a, b)
    );
  });

  let maxValue = 0;
  if (tab === "overall") {
    maxValue = Math.max(0, ...entries.map((e) => e.profile.points));
  } else if (tab === "tasks") {
    maxValue = 100;
  } else if (tab === "habits") {
    maxValue = 100;
  } else {
    maxValue = Math.max(0, ...entries.map((e) => e.pomodoroSessions));
  }

  return { entries, maxValue, range: { start, end } };
}
