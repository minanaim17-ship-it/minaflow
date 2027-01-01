"use client";

import { supabaseBrowser } from "@/lib/supabase/client";
import {
  refreshGamificationFromServer,
  syncPointsFromServer,
} from "@/lib/gamification";
import { notifySocialUpdated } from "@/lib/social";
import { pickDuoStudyPose, triggerAvatarEvent } from "@/lib/avatarEvents";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type CoinRequestStatus = "pending" | "sent" | "declined" | "cancelled";

export type CoinRequestRecord = {
  id: string;
  sender_id: string;
  receiver_id: string;
  amount: number;
  note: string | null;
  status: CoinRequestStatus;
  sent_gift_id: string | null;
  created_at: string;
  responded_at: string | null;
};

export type ChallengeMode = "friendly" | "wager";
export type SharedChallengeStatus =
  | "pending"
  | "active"
  | "completed"
  | "forfeited"
  | "cancelled"
  | "declined";

export type SharedChallengeRecord = {
  id: string;
  creator_id: string;
  opponent_id: string;
  mode: ChallengeMode;
  duration_minutes: number;
  stake: number;
  title: string | null;
  source_key: string | null;
  status: SharedChallengeStatus;
  started_at: string | null;
  ends_at: string | null;
  accepted_at: string | null;
  creator_completed_at: string | null;
  opponent_completed_at: string | null;
  forfeited_by: string | null;
  winner_id: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
};

export type RandomChallenge = {
  id: string;
  title: string;
  minutes: number;
  description: string;
};

export const RANDOM_CHALLENGES: readonly RandomChallenge[] = [
  {
    id: "zero-distraction-sprint",
    title: "Zero-Distraction Sprint",
    minutes: 25,
    description:
      "Phones face down, no switching tabs, finish one concrete task before the timer ends.",
  },
  {
    id: "no-pause-deep-dive",
    title: "No-Pause Deep Dive",
    minutes: 45,
    description: "Complete a full 45-minute focus block without pausing once.",
  },
  {
    id: "backlog-destroyer",
    title: "Backlog Destroyer",
    minutes: 30,
    description: "Knock out 3 small overdue tasks you've been postponing.",
  },
  {
    id: "quick-notes-swap",
    title: "Quick Notes Swap",
    minutes: 20,
    description:
      "Study one topic and summarize the 3 most important takeaways for each other.",
  },
  {
    id: "teach-it-back",
    title: "Teach It Back",
    minutes: 15,
    description:
      "Pick one hard concept and explain it simply as if teaching a beginner.",
  },
  {
    id: "inbox-zero-dash",
    title: "Inbox Zero Dash",
    minutes: 15,
    description:
      "Clear unread messages/emails or organize today's task list cleanly.",
  },
  {
    id: "double-pomodoro",
    title: "Double Pomodoro",
    minutes: 50,
    description:
      "Two back-to-back 25-minute sessions with a strict 5-minute water and stretch break.",
  },
  {
    id: "hardest-task-first",
    title: "Hardest Task First",
    minutes: 25,
    description:
      "Eat the frog — both work exclusively on the single hardest task of the day.",
  },
  {
    id: "desk-reset-focus",
    title: "Desk Reset + Focus",
    minutes: 20,
    description:
      "Spend 5 minutes clearing your workspace, then 15 minutes of pure focus.",
  },
  {
    id: "silent-co-study",
    title: "Silent Co-Study",
    minutes: 35,
    description:
      "Stay in the shared timer together in complete silence until the chime rings.",
  },
  {
    id: "hydration-stretch-check",
    title: "Hydration & Stretch Check",
    minutes: 25,
    description:
      "Drink a full glass of water before starting and do 10 shoulder and neck stretches after.",
  },
  {
    id: "flashcard-blitz",
    title: "Flashcard Blitz",
    minutes: 20,
    description:
      "Review as many weak points or vocabulary items as possible before the timer hits zero.",
  },
  {
    id: "one-tab-lock",
    title: "One-Tab Lock",
    minutes: 30,
    description:
      "Keep only a single study or work tab open for the entire session.",
  },
  {
    id: "evening-wind-down-plan",
    title: "Evening Wind-Down Plan",
    minutes: 10,
    description:
      "Write tomorrow's top 3 priorities and mark every habit status cleanly.",
  },
  {
    id: "speed-review",
    title: "Speed Review",
    minutes: 15,
    description:
      "Skim past notes and errors from this week and pick 2 things to fix right now.",
  },
  {
    id: "movement-tiebreaker",
    title: "Push-Up / Movement Tiebreaker",
    minutes: 25,
    description:
      "Finish the focus block, then do 10 push-ups (or a 1-minute plank) together.",
  },
] as const;

const LAST_RANDOM_KEY = "minaflow.challenge.lastRandom.v1";

export function pickRandomChallenge(): RandomChallenge {
  let last = "";
  if (typeof window !== "undefined") {
    try {
      last = window.localStorage.getItem(LAST_RANDOM_KEY) ?? "";
    } catch {
      last = "";
    }
  }
  const withoutLast = RANDOM_CHALLENGES.filter((item) => item.id !== last);
  const pool = withoutLast.length ? withoutLast : RANDOM_CHALLENGES;
  const next = pool[Math.floor(Math.random() * pool.length)];
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(LAST_RANDOM_KEY, next.id);
    } catch {
      // Device storage is optional; the roll still works.
    }
  }
  return next;
}

// ── Global Challenge Hub open state ─────────────────────────────────────────

export type ChallengeHubState = {
  open: boolean;
  targetUserId: string | null;
  targetName: string | null;
};

let hubState: ChallengeHubState = {
  open: false,
  targetUserId: null,
  targetName: null,
};

const hubListeners = new Set<() => void>();

function emitHub() {
  for (const listener of hubListeners) listener();
}

export function subscribeChallengeHub(listener: () => void): () => void {
  hubListeners.add(listener);
  return () => {
    hubListeners.delete(listener);
  };
}

export function getChallengeHubState(): ChallengeHubState {
  return hubState;
}

export function openChallengeHub(targetUserId: string, targetName: string) {
  hubState = {
    open: true,
    targetUserId: targetUserId.trim(),
    targetName: targetName.trim() || "Your friend",
  };
  emitHub();
}

export function closeChallengeHub() {
  if (!hubState.open) return;
  hubState = { ...hubState, open: false };
  emitHub();
}

// ── Parsing / errors ─────────────────────────────────────────────────────────

function asRecord(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  if (Array.isArray(raw)) {
    return raw.length ? asRecord(raw[0]) : null;
  }
  return typeof raw === "object" ? (raw as Record<string, unknown>) : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function parseCoinRequestRow(raw: unknown): CoinRequestRecord | null {
  const row = asRecord(raw);
  if (!row) return null;
  const id = str(row.id);
  const senderId = str(row.sender_id);
  const receiverId = str(row.receiver_id);
  const amount = num(row.amount);
  const status = row.status;
  const createdAt = str(row.created_at);
  if (
    !id ||
    !senderId ||
    !receiverId ||
    amount === null ||
    amount <= 0 ||
    !createdAt ||
    (status !== "pending" &&
      status !== "sent" &&
      status !== "declined" &&
      status !== "cancelled")
  ) {
    return null;
  }
  return {
    id,
    sender_id: senderId,
    receiver_id: receiverId,
    amount: Math.round(amount),
    note: str(row.note),
    status,
    sent_gift_id: str(row.sent_gift_id),
    created_at: createdAt,
    responded_at: str(row.responded_at),
  };
}

export function parseSharedChallengeRow(raw: unknown): SharedChallengeRecord | null {
  const row = asRecord(raw);
  if (!row) return null;
  const id = str(row.id);
  const creatorId = str(row.creator_id);
  const opponentId = str(row.opponent_id);
  const mode = row.mode === "friendly" || row.mode === "wager" ? row.mode : null;
  const status =
    row.status === "pending" ||
    row.status === "active" ||
    row.status === "completed" ||
    row.status === "forfeited" ||
    row.status === "cancelled" ||
    row.status === "declined"
      ? row.status
      : null;
  const minutes = num(row.duration_minutes);
  const stake = num(row.stake);
  const createdAt = str(row.created_at);
  if (
    !id ||
    !creatorId ||
    !opponentId ||
    !mode ||
    !status ||
    minutes === null ||
    minutes < 1 ||
    !createdAt
  ) {
    return null;
  }
  return {
    id,
    creator_id: creatorId,
    opponent_id: opponentId,
    mode,
    duration_minutes: Math.round(minutes),
    stake: Math.max(0, Math.round(stake ?? 0)),
    title: str(row.title),
    source_key: str(row.source_key),
    status,
    started_at: str(row.started_at),
    ends_at: str(row.ends_at),
    accepted_at: str(row.accepted_at),
    creator_completed_at: str(row.creator_completed_at),
    opponent_completed_at: str(row.opponent_completed_at),
    forfeited_by: str(row.forfeited_by),
    winner_id: str(row.winner_id),
    finished_at: str(row.finished_at),
    created_at: createdAt,
    updated_at: str(row.updated_at) ?? createdAt,
  };
}

function friendlyPairSocialError(message: string, code?: string): string {
  const lower = (message || "").toLowerCase();
  if (lower.includes("approved accounts")) {
    return "This feature is only available for approved accounts.";
  }
  if (lower.includes("accepted friends")) {
    return "You can only use this with accepted friends.";
  }
  if (lower.includes("yourself")) {
    return "You can't use this with yourself.";
  }
  if (lower.includes("not authenticated")) {
    return "Not signed in.";
  }
  if (lower.includes("not enough coins") || lower.includes("both players need")) {
    return message;
  }
  if (lower.includes("already have an active shared focus session")) {
    return "You already have an active shared focus session.";
  }
  if (lower.includes("already been handled") || lower.includes("only the requested friend")) {
    return message;
  }
  if (
    code === "42883" ||
    code === "PGRST202" ||
    lower.includes("schema cache") ||
    lower.includes("could not find the function") ||
    lower.includes("does not exist")
  ) {
    return "Shared social features are not set up yet. Run the shared_challenges Supabase migration.";
  }
  return message || "Something went wrong.";
}

function rpcPayload(data: unknown): Record<string, unknown> | null {
  return asRecord(data);
}

// ── Push trigger ─────────────────────────────────────────────────────────────

function triggerPairSocialPush(body: {
  kind: "coin_request" | "coin_response" | "challenge_invite";
  targetUserId: string;
  requestId?: string;
  challengeId?: string;
}): void {
  if (typeof window === "undefined") return;
  try {
    void fetch("/api/pair-social/push", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      keepalive: true,
      body: JSON.stringify(body),
    })
      .then(async (response) => {
        const payload = (await response.json().catch(() => null)) as
          | { error?: unknown; skipped?: unknown; failed?: unknown }
          | null;
        if (!response.ok) {
          console.error(
            `[PairSocial] Push request failed (${response.status}) for ${body.kind}:`,
            payload?.error ?? "no details"
          );
          return;
        }
        if (payload?.skipped) {
          console.warn(
            `[PairSocial] Push skipped for ${body.kind}:`,
            payload.skipped
          );
          return;
        }
        if (typeof payload?.failed === "number" && payload.failed > 0) {
          console.warn(
            `[PairSocial] Push partially failed for ${body.kind}: ${payload.failed} failed.`
          );
        }
      })
      .catch((pushError) => {
        console.error("[PairSocial] Push request failed:", pushError);
      });
  } catch (pushError) {
    console.error("[PairSocial] Push request failed:", pushError);
  }
}

// ── Server points sync ───────────────────────────────────────────────────────

export async function syncOwnPointsFromServer(): Promise<number | null> {
  try {
    const sb = supabaseBrowser();
    const { data: authData, error: authError } = await sb.auth.getUser();
    if (authError || !authData.user) return null;
    const { data, error } = await sb
      .from("profiles")
      .select("points")
      .eq("user_id", authData.user.id)
      .maybeSingle();
    if (error || !data) {
      await refreshGamificationFromServer();
      return null;
    }
    const points = Number((data as { points?: unknown }).points);
    if (!Number.isFinite(points)) return null;
    const next = Math.max(0, Math.round(points));
    syncPointsFromServer(next);
    return next;
  } catch {
    return null;
  }
}

// ── Coin requests API ────────────────────────────────────────────────────────

export async function sendCoinRequest(
  targetUserId: string,
  amount: number,
  note?: string
): Promise<{ ok: boolean; id?: string; error?: string }> {
  try {
    const target = targetUserId.trim();
    if (!UUID_RE.test(target)) return { ok: false, error: "That friend profile is not valid." };
    const value = Math.floor(Number(amount));
    if (!Number.isFinite(value) || value <= 0 || value > 1000000) {
      return { ok: false, error: "Enter a coin amount between 1 and 1000000." };
    }
    const cleanNote = Array.from((note ?? "").trim()).slice(0, 140).join("");

    const sb = supabaseBrowser();
    const { data, error } = await sb.rpc("create_coin_request", {
      p_receiver_id: target,
      p_amount: value,
      p_note: cleanNote || null,
    });
    if (error) {
      console.error("[PairSocial] create_coin_request failed:", {
        code: error.code,
        message: error.message,
      });
      return { ok: false, error: friendlyPairSocialError(error.message, error.code) };
    }
    const row = rpcPayload(data);
    if (!row || row.ok !== true || typeof row.id !== "string") {
      console.error("[PairSocial] create_coin_request returned unexpected payload:", data);
      return { ok: false, error: "Could not send that coin request." };
    }
    triggerPairSocialPush({ kind: "coin_request", targetUserId: target, requestId: row.id });
    notifySocialUpdated();
    return { ok: true, id: row.id };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? friendlyPairSocialError(e.message) : "Could not send that coin request.",
    };
  }
}

export type RespondCoinRequestResult = {
  ok: boolean;
  status?: CoinRequestStatus;
  error?: string;
  alreadyHandled?: boolean;
  request?: CoinRequestRecord;
  amount?: number;
  fee?: number;
};

export async function respondCoinRequest(
  requestId: string,
  accept: boolean
): Promise<RespondCoinRequestResult> {
  try {
    const id = requestId.trim();
    if (!UUID_RE.test(id)) return { ok: false, error: "That coin request is not valid." };
    const sb = supabaseBrowser();
    const { data, error } = await sb.rpc("respond_coin_request", {
      p_request_id: id,
      p_accept: accept,
    });
    if (error) {
      return { ok: false, error: friendlyPairSocialError(error.message, error.code) };
    }
    const row = rpcPayload(data);
    if (!row) return { ok: false, error: "Could not respond to that coin request." };
    const request = parseCoinRequestRow(row.request) ?? undefined;
    const status = request?.status;

    if (row.ok !== true) {
      return {
        ok: false,
        alreadyHandled: row.already_handled === true,
        status,
        request,
        error:
          row.already_handled === true
            ? "This coin request was already handled."
            : "Could not respond to that coin request.",
      };
    }

    if (status === "sent") {
      const gift = asRecord(row.gift);
      const senderPoints = num(gift?.sender_points ?? row.sender_points);
      if (senderPoints !== null) syncPointsFromServer(senderPoints);
      const giftAmount = num(gift?.amount ?? row.amount);
      const fee = num(gift?.fee ?? row.fee);
      notifySocialUpdated();
      if (request?.sender_id) {
        triggerPairSocialPush({
          kind: "coin_response",
          targetUserId: request.sender_id,
          requestId: request.id,
        });
      }
      return {
        ok: true,
        status,
        request,
        amount: giftAmount !== null ? Math.round(giftAmount) : request?.amount,
        fee: fee !== null ? Math.round(fee) : undefined,
      };
    }

    if (request?.sender_id) {
      triggerPairSocialPush({
        kind: "coin_response",
        targetUserId: request.sender_id,
        requestId: request.id,
      });
    }
    return { ok: true, status, request };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? friendlyPairSocialError(e.message) : "Could not respond to that coin request.",
    };
  }
}

export async function fetchPendingCoinRequests(
  userId?: string
): Promise<{ data: CoinRequestRecord[] | null; error: string | null }> {
  try {
    const sb = supabaseBrowser();
    let uid = userId ?? "";
    if (!uid) {
      const { data: authData } = await sb.auth.getUser();
      uid = authData.user?.id ?? "";
    }
    if (!uid) return { data: null, error: "Not signed in." };
    const { data, error } = await sb
      .from("coin_requests")
      .select("*")
      .eq("receiver_id", uid)
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) {
      console.error("[PairSocial] coin_requests select failed:", {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      });
      return { data: null, error: friendlyPairSocialError(error.message, error.code) };
    }
    const rows = Array.isArray(data)
      ? data
          .map((row) => parseCoinRequestRow(row))
          .filter((row): row is CoinRequestRecord => Boolean(row))
      : [];
    return { data: rows, error: null };
  } catch (e) {
    return {
      data: null,
      error: e instanceof Error ? friendlyPairSocialError(e.message) : "Could not load coin requests.",
    };
  }
}

// ── Shared challenges API ────────────────────────────────────────────────────

export type CreateSharedChallengeInput = {
  opponentId: string;
  mode: ChallengeMode;
  durationMinutes: number;
  stake?: number;
  title?: string | null;
  sourceKey?: string | null;
};

export async function createSharedChallenge(
  input: CreateSharedChallengeInput
): Promise<{ ok: boolean; challenge?: SharedChallengeRecord; error?: string }> {
  try {
    const opponent = input.opponentId.trim();
    if (!UUID_RE.test(opponent)) return { ok: false, error: "That friend profile is not valid." };
    const minutes = Math.floor(Number(input.durationMinutes));
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 240) {
      return { ok: false, error: "Choose a duration between 1 and 240 minutes." };
    }
    const stake =
      input.mode === "wager" ? Math.floor(Number(input.stake ?? 0)) : 0;
    if (input.mode === "wager" && (!Number.isFinite(stake) || stake <= 0 || stake > 1000000)) {
      return { ok: false, error: "Enter a stake between 1 and 1000000 coins." };
    }
    const title = Array.from((input.title ?? "").trim()).slice(0, 120).join("");
    const sourceKey = Array.from((input.sourceKey ?? "").trim()).slice(0, 60).join("");

    const sb = supabaseBrowser();
    const { data, error } = await sb.rpc("create_shared_challenge", {
      p_opponent_id: opponent,
      p_mode: input.mode,
      p_duration_minutes: minutes,
      p_stake: stake,
      p_title: title || null,
      p_source_key: sourceKey || null,
    });
    if (error) {
      console.error("[PairSocial] create_shared_challenge failed:", {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      });
      return { ok: false, error: friendlyPairSocialError(error.message, error.code) };
    }
    const row = rpcPayload(data);
    const challenge = parseSharedChallengeRow(row?.challenge) ?? undefined;
    if (!row || row.ok !== true || !challenge) {
      console.error(
        "[PairSocial] create_shared_challenge returned unexpected payload:",
        data
      );
      return { ok: false, error: "Could not send that challenge invite." };
    }
    triggerPairSocialPush({
      kind: "challenge_invite",
      targetUserId: opponent,
      challengeId: challenge.id,
    });
    notifySocialUpdated();
    return { ok: true, challenge };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? friendlyPairSocialError(e.message) : "Could not send that challenge invite.",
    };
  }
}

export async function respondSharedChallenge(
  challengeId: string,
  accept: boolean
): Promise<{ ok: boolean; challenge?: SharedChallengeRecord; error?: string; alreadyHandled?: boolean }> {
  try {
    const id = challengeId.trim();
    if (!UUID_RE.test(id)) return { ok: false, error: "That challenge is not valid." };
    const sb = supabaseBrowser();
    const { data, error } = await sb.rpc("respond_shared_challenge", {
      p_challenge_id: id,
      p_accept: accept,
    });
    if (error) {
      return { ok: false, error: friendlyPairSocialError(error.message, error.code) };
    }
    const row = rpcPayload(data);
    const challenge = parseSharedChallengeRow(row?.challenge);
    if (!row || !challenge) return { ok: false, error: "Could not respond to that challenge." };
    if (row.ok !== true) {
      return {
        ok: false,
        alreadyHandled: row.already_handled === true,
        challenge,
        error:
          row.already_handled === true
            ? "This challenge invite was already handled."
            : "Could not respond to that challenge.",
      };
    }
    if (accept) {
      const myPoints = num(row.my_points);
      if (myPoints !== null) syncPointsFromServer(myPoints);
      else await syncOwnPointsFromServer();
      triggerAvatarEvent({
        actor: "duo",
        pose: pickDuoStudyPose(challenge.id),
        motion: "slide",
        caption: "Shared focus session started",
      });
      notifySocialUpdated();
    }
    return { ok: true, challenge };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? friendlyPairSocialError(e.message) : "Could not respond to that challenge.",
    };
  }
}

export async function cancelSharedChallenge(
  challengeId: string
): Promise<{ ok: boolean; challenge?: SharedChallengeRecord; error?: string }> {
  try {
    const id = challengeId.trim();
    if (!UUID_RE.test(id)) return { ok: false, error: "That challenge is not valid." };
    const sb = supabaseBrowser();
    const { data, error } = await sb.rpc("cancel_shared_challenge", {
      p_challenge_id: id,
    });
    if (error) {
      return { ok: false, error: friendlyPairSocialError(error.message, error.code) };
    }
    const row = rpcPayload(data);
    const challenge = parseSharedChallengeRow(row?.challenge);
    if (!row || row.ok !== true || !challenge) {
      return { ok: false, error: "Could not cancel that invite." };
    }
    return { ok: true, challenge };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? friendlyPairSocialError(e.message) : "Could not cancel that invite.",
    };
  }
}

export async function completeSharedChallenge(
  challengeId: string
): Promise<{ ok: boolean; challenge?: SharedChallengeRecord; error?: string; alreadySettled?: boolean }> {
  try {
    const id = challengeId.trim();
    if (!UUID_RE.test(id)) return { ok: false, error: "That challenge is not valid." };
    const sb = supabaseBrowser();
    const { data, error } = await sb.rpc("complete_shared_challenge", {
      p_challenge_id: id,
    });
    if (error) {
      return { ok: false, error: friendlyPairSocialError(error.message, error.code) };
    }
    const row = rpcPayload(data);
    const challenge = parseSharedChallengeRow(row?.challenge);
    if (!row || row.ok !== true || !challenge) {
      return { ok: false, error: "Could not finish that shared session." };
    }
    if (
      challenge.status === "completed" ||
      challenge.status === "forfeited" ||
      challenge.status === "cancelled" ||
      challenge.status === "declined"
    ) {
      await syncOwnPointsFromServer();
      notifySocialUpdated();
    }
    return { ok: true, challenge, alreadySettled: row.already_settled === true };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? friendlyPairSocialError(e.message) : "Could not finish that shared session.",
    };
  }
}

export async function forfeitSharedChallenge(
  challengeId: string
): Promise<{ ok: boolean; challenge?: SharedChallengeRecord; error?: string; alreadySettled?: boolean }> {
  try {
    const id = challengeId.trim();
    if (!UUID_RE.test(id)) return { ok: false, error: "That challenge is not valid." };
    const sb = supabaseBrowser();
    const { data, error } = await sb.rpc("forfeit_shared_challenge", {
      p_challenge_id: id,
    });
    if (error) {
      return { ok: false, error: friendlyPairSocialError(error.message, error.code) };
    }
    const row = rpcPayload(data);
    const challenge = parseSharedChallengeRow(row?.challenge);
    if (!row || row.ok !== true || !challenge) {
      return { ok: false, error: "Could not end that shared session." };
    }
    await syncOwnPointsFromServer();
    notifySocialUpdated();
    return { ok: true, challenge, alreadySettled: row.already_settled === true };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? friendlyPairSocialError(e.message) : "Could not end that shared session.",
    };
  }
}

export async function fetchSharedChallenges(userId?: string): Promise<{
  data: SharedChallengeRecord[] | null;
  error: string | null;
}> {
  try {
    const sb = supabaseBrowser();
    let uid = userId?.trim() ?? "";
    if (!uid) {
      const { data: authData, error: authError } = await sb.auth.getUser();
      uid = authData.user?.id ?? "";
      if (authError || !uid) return { data: null, error: "Not signed in." };
    }
    const { data, error } = await sb
      .from("shared_challenges")
      .select("*")
      .or(`creator_id.eq.${uid},opponent_id.eq.${uid}`)
      .order("created_at", { ascending: false })
      .limit(30);
    if (error) {
      console.error("[PairSocial] shared_challenges select failed:", {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      });
      return { data: null, error: friendlyPairSocialError(error.message, error.code) };
    }
    const rows = Array.isArray(data)
      ? data
          .map((row) => parseSharedChallengeRow(row))
          .filter((row): row is SharedChallengeRecord => Boolean(row))
      : [];
    return { data: rows, error: null };
  } catch (e) {
    return {
      data: null,
      error: e instanceof Error ? friendlyPairSocialError(e.message) : "Could not load shared challenges.",
    };
  }
}

export function otherChallengeParticipant(
  challenge: SharedChallengeRecord,
  userId: string
): string {
  return challenge.creator_id === userId ? challenge.opponent_id : challenge.creator_id;
}
