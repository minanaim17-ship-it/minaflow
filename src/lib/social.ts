"use client";

import { supabaseBrowser } from "@/lib/supabase/client";
import {
  getState as getGamificationState,
  initGamification,
  subscribe as subscribeGamification,
} from "@/lib/gamification";

export type Timeframe = "today" | "week" | "month";
export type RankingTab = "overall" | "tasks" | "habits" | "pomodoro";
export type FriendshipStatus = "pending" | "accepted";

export type ProfileRecord = {
  user_id: string;
  display_name: string;
  avatar_url: string | null;
  currency_emoji: string;
  friend_code: string;
  points: number;
  current_streak: number;
  updated_at?: string;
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
  "user_id,display_name,avatar_url,currency_emoji,friend_code,points,current_streak,updated_at";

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
    lower.includes("schema cache")
  ) {
    return "Friends tables aren't set up in Supabase yet. Run the Friends & Leaderboard SQL script once, then refresh.";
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

    const payload = {
      user_id: user.id,
      display_name: displayName,
      avatar_url: g.avatarUrl ?? null,
      currency_emoji: (g.currencyEmoji || "⭐").trim() || "⭐",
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

    return { data: normalizeProfile(data), error: null };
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
    currency_emoji:
      typeof r.currency_emoji === "string" && r.currency_emoji.trim()
        ? r.currency_emoji.trim()
        : "⭐",
    friend_code: code,
    points: cleanCount(r.points),
    current_streak: cleanCount(r.current_streak),
    updated_at: typeof r.updated_at === "string" ? r.updated_at : undefined,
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

  const [profilesRes, statsRes] = await Promise.all([
    sb.from("profiles").select(PROFILE_COLUMNS).in("user_id", ids),
    sb
      .from("daily_stats")
      .select(
        "user_id,date,tasks_done,tasks_total,habits_done,habits_total,pomodoro_sessions,pomodoro_minutes,points_earned"
      )
      .in("user_id", ids)
      .gte("date", statsStart)
      .lte("date", today),
  ]);

  if (profilesRes.error) {
    return { data: null, error: friendlyTableError(profilesRes.error.message) };
  }
  if (statsRes.error) {
    return { data: null, error: friendlyTableError(statsRes.error.message) };
  }

  const profileMap = new Map<string, ProfileRecord>();
  for (const raw of profilesRes.data ?? []) {
    const p = normalizeProfile(raw);
    if (p.user_id) profileMap.set(p.user_id, p);
  }
  profileMap.set(uid, me);

  const friends: ProfileRecord[] = acceptedIds.map(
    (id) =>
      profileMap.get(id) ?? {
        user_id: id,
        display_name: "MinaFlow friend",
        avatar_url: null,
        currency_emoji: "⭐",
        friend_code: "—",
        points: 0,
        current_streak: 0,
      }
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
    (row) => ({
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
    })
  );

  return {
    data: {
      me,
      friends,
      friendLinks,
      pendingIncoming: pending.filter((p) => p.direction === "incoming"),
      pendingOutgoing: pending.filter((p) => p.direction === "outgoing"),
      stats,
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
