import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import * as webpush from "web-push";
import { supabaseServer } from "@/lib/supabase/server";
import { isPrivatePairPair } from "@/lib/privatePairConfig";

const SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL || "https://wdyudlrwjbyqjyphzhhy.supabase.co";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type PushSubscriptionRow = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
};

type PushCopy = { title: string; body: string; url: string; tag: string };

function isMissingTableError(code: string | undefined, message: string): boolean {
  const lower = message.toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    (lower.includes("push_subscriptions") &&
      (lower.includes("does not exist") || lower.includes("schema cache")))
  );
}

function getErrorStatusCode(error: unknown): number | null {
  if (error && typeof error === "object" && "statusCode" in error) {
    const statusCode = (error as { statusCode?: unknown }).statusCode;
    if (typeof statusCode === "number") return statusCode;
  }
  return null;
}

function rowString(row: Record<string, unknown> | null, key: string): string {
  const value = row?.[key];
  return typeof value === "string" ? value : "";
}

function rowNumber(row: Record<string, unknown> | null, key: string): number {
  const value = Number(row?.[key]);
  return Number.isFinite(value) ? Math.round(value) : 0;
}

export async function POST(request: Request) {
  try {
    const sb = await supabaseServer();
    const { data: authData, error: authError } = await sb.auth.getUser();
    const user = authData.user;
    if (authError || !user) {
      return NextResponse.json({ error: "Not signed in." }, { status: 401 });
    }

    const body = (await request.json().catch(() => null)) as
      | {
          kind?: unknown;
          targetUserId?: unknown;
          requestId?: unknown;
          challengeId?: unknown;
        }
      | null;
    const kind = body?.kind;
    const targetUserId =
      typeof body?.targetUserId === "string" ? body.targetUserId.trim() : "";
    const requestId =
      typeof body?.requestId === "string" ? body.requestId.trim() : "";
    const challengeId =
      typeof body?.challengeId === "string" ? body.challengeId.trim() : "";

    if (
      kind !== "coin_request" &&
      kind !== "coin_response" &&
      kind !== "challenge_invite"
    ) {
      return NextResponse.json({ error: "Invalid push type." }, { status: 400 });
    }
    if (!UUID_PATTERN.test(targetUserId)) {
      return NextResponse.json({ error: "Invalid recipient." }, { status: 400 });
    }
    if (targetUserId === user.id) {
      return NextResponse.json({ error: "You cannot notify yourself." }, { status: 400 });
    }
    if (
      (kind === "coin_request" || kind === "coin_response") &&
      !UUID_PATTERN.test(requestId)
    ) {
      return NextResponse.json({ error: "Invalid request reference." }, { status: 400 });
    }
    if (kind === "challenge_invite" && !UUID_PATTERN.test(challengeId)) {
      return NextResponse.json({ error: "Invalid challenge reference." }, { status: 400 });
    }

    const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
    const vapidPublicKey = (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "").trim();
    const vapidPrivateKey = (process.env.VAPID_PRIVATE_KEY || "").trim();
    const vapidSubject =
      (process.env.VAPID_SUBJECT || "").trim() || "mailto:minaflow@example.com";

    if (!serviceRoleKey) {
      console.warn("[PairSocialPush] SUPABASE_SERVICE_ROLE_KEY is not configured.");
      return NextResponse.json({ ok: true, sent: 0, skipped: "missing_service_role_key" });
    }
    if (!vapidPublicKey || !vapidPrivateKey) {
      console.warn("[PairSocialPush] VAPID keys are not configured.");
      return NextResponse.json({ ok: true, sent: 0, skipped: "missing_vapid_keys" });
    }

    const admin = createClient(SUPABASE_URL, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

    let senderEmail = user.email ?? "";
    if (!senderEmail) {
      const senderAuth = await admin.auth.admin.getUserById(user.id);
      senderEmail = senderAuth.data.user?.email ?? "";
    }
    const targetAuth = await admin.auth.admin.getUserById(targetUserId);
    const targetEmail = targetAuth.data.user?.email ?? "";
    if (!isPrivatePairPair(senderEmail, targetEmail)) {
      return NextResponse.json(
        { error: "Notifications are only available for approved accounts." },
        { status: 403 }
      );
    }

    const { data: areFriends, error: friendshipError } = await sb.rpc("are_friends", {
      a: user.id,
      b: targetUserId,
    });
    if (friendshipError) {
      console.warn("[PairSocialPush] Friendship check failed:", friendshipError.message);
      return NextResponse.json({ error: "Could not verify friendship." }, { status: 500 });
    }
    if (areFriends !== true) {
      return NextResponse.json(
        { error: "You can only notify accepted friends." },
        { status: 403 }
      );
    }

    let senderName = "";
    const metadata = (user.user_metadata || {}) as Record<string, unknown>;
    if (typeof metadata.full_name === "string" && metadata.full_name.trim()) {
      senderName = metadata.full_name.trim();
    } else if (typeof metadata.name === "string" && metadata.name.trim()) {
      senderName = metadata.name.trim();
    }
    const { data: profile } = await admin
      .from("profiles")
      .select("display_name,email")
      .eq("user_id", user.id)
      .maybeSingle();
    const displayName =
      profile && typeof (profile as { display_name?: unknown }).display_name === "string"
        ? ((profile as { display_name: string }).display_name).trim()
        : "";
    if (displayName) senderName = displayName;
    if (!senderName && profile && typeof (profile as { email?: unknown }).email === "string") {
      senderName = ((profile as { email: string }).email).split("@")[0];
    }
    if (!senderName && senderEmail) senderName = senderEmail.split("@")[0];
    if (!senderName) senderName = "A friend";

    let copy: PushCopy | null = null;

    if (kind === "coin_request") {
      const { data, error } = await admin
        .from("coin_requests")
        .select("id,sender_id,receiver_id,amount,note,status")
        .eq("id", requestId)
        .maybeSingle();
      const row = (data as Record<string, unknown> | null) ?? null;
      if (
        error ||
        !row ||
        rowString(row, "sender_id") !== user.id ||
        rowString(row, "receiver_id") !== targetUserId ||
        rowString(row, "status") !== "pending"
      ) {
        console.warn("[PairSocialPush] Coin request verification failed:", {
          error: error?.message,
          hasRow: Boolean(row),
          status: rowString(row, "status"),
        });
        return NextResponse.json({ error: "Coin request could not be verified." }, { status: 403 });
      }
      const amount = rowNumber(row, "amount");
      const note = rowString(row, "note").trim();
      copy = {
        title: `🪙 Coin request from ${senderName}`,
        body: note
          ? `${senderName} requested ${amount} coins: "${note}"`
          : `${senderName} is requesting ${amount} coins.`,
        url: "/leaderboard",
        tag: `coin-request-${requestId}`,
      };
    } else if (kind === "coin_response") {
      const { data, error } = await admin
        .from("coin_requests")
        .select("id,sender_id,receiver_id,amount,status")
        .eq("id", requestId)
        .maybeSingle();
      const row = (data as Record<string, unknown> | null) ?? null;
      const status = rowString(row, "status");
      if (
        error ||
        !row ||
        rowString(row, "receiver_id") !== user.id ||
        rowString(row, "sender_id") !== targetUserId ||
        (status !== "sent" && status !== "declined")
      ) {
        console.warn("[PairSocialPush] Coin response verification failed:", {
          error: error?.message,
          hasRow: Boolean(row),
          status,
        });
        return NextResponse.json({ error: "Coin response could not be verified." }, { status: 403 });
      }
      const amount = rowNumber(row, "amount");
      copy =
        status === "sent"
          ? {
              title: "🪙 Coins sent!",
              body: `${senderName} sent you ${amount} coins.`,
              url: "/leaderboard",
              tag: `coin-response-${requestId}-sent`,
            }
          : {
              title: "Coin request declined",
              body: `${senderName} declined your request for ${amount} coins.`,
              url: "/leaderboard",
              tag: `coin-response-${requestId}-declined`,
            };
    } else {
      const { data, error } = await admin
        .from("shared_challenges")
        .select(
          "id,creator_id,opponent_id,mode,duration_minutes,stake,title,status"
        )
        .eq("id", challengeId)
        .maybeSingle();
      const row = (data as Record<string, unknown> | null) ?? null;
      if (
        error ||
        !row ||
        rowString(row, "creator_id") !== user.id ||
        rowString(row, "opponent_id") !== targetUserId ||
        rowString(row, "status") !== "pending"
      ) {
        console.warn("[PairSocialPush] Challenge invite verification failed:", {
          error: error?.message,
          hasRow: Boolean(row),
          status: rowString(row, "status"),
        });
        return NextResponse.json({ error: "Challenge invite could not be verified." }, { status: 403 });
      }
      const mode = rowString(row, "mode");
      const minutes = rowNumber(row, "duration_minutes");
      const stake = rowNumber(row, "stake");
      const title = rowString(row, "title").trim();
      if (mode === "wager") {
        copy = {
          title: `⚔️ Wager challenge from ${senderName}`,
          body: `${senderName} invites you to a ${minutes}-minute wager · ${stake} coins each · ${stake * 2} coin pot.`,
          url: "/leaderboard",
          tag: `challenge-invite-${challengeId}`,
        };
      } else {
        copy = {
          title: `🤝 Friendly focus invite from ${senderName}`,
          body: title
            ? `${senderName} invites you: "${title}" · ${minutes} minutes together.`
            : `${senderName} invites you to a ${minutes}-minute shared focus session.`,
          url: "/leaderboard",
          tag: `challenge-invite-${challengeId}`,
        };
      }
    }

    if (!copy) {
      return NextResponse.json({ error: "No notification to send." }, { status: 400 });
    }

    const { data: subscriptions, error: subscriptionsError } = await admin
      .from("push_subscriptions")
      .select("id,endpoint,p256dh,auth")
      .eq("user_id", targetUserId);

    if (subscriptionsError) {
      console.warn(
        "[PairSocialPush] Could not load push subscriptions:",
        subscriptionsError.message
      );
      if (isMissingTableError(subscriptionsError.code, subscriptionsError.message)) {
        return NextResponse.json({
          ok: true,
          sent: 0,
          skipped: "missing_push_subscriptions_table",
        });
      }
      return NextResponse.json(
        { error: "Could not load push subscriptions." },
        { status: 500 }
      );
    }

    const rows = (subscriptions || []) as PushSubscriptionRow[];
    if (rows.length === 0) {
      return NextResponse.json({ ok: true, sent: 0 });
    }

    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
    const payload = JSON.stringify({
      title: copy.title,
      body: copy.body,
      url: copy.url,
      tag: copy.tag,
    });

    let sent = 0;
    let removed = 0;
    let failed = 0;

    await Promise.all(
      rows.map(async (row) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: row.endpoint,
              keys: { p256dh: row.p256dh, auth: row.auth },
            },
            payload,
            { TTL: 3600, urgency: "high" }
          );
          sent += 1;
        } catch (pushError) {
          failed += 1;
          const statusCode = getErrorStatusCode(pushError);
          if (statusCode === 404 || statusCode === 410) {
            const { error: deleteError } = await admin
              .from("push_subscriptions")
              .delete()
              .eq("id", row.id);
            if (deleteError) {
              console.warn(
                "[PairSocialPush] Could not remove expired subscription:",
                deleteError.message
              );
            } else {
              removed += 1;
            }
          } else {
            console.warn(
              "[PairSocialPush] Send failed:",
              statusCode ?? "unknown status",
              pushError instanceof Error ? pushError.message : pushError
            );
          }
        }
      })
    );

    return NextResponse.json({ ok: true, sent, removed, failed });
  } catch (error) {
    console.error("[PairSocialPush] Unexpected error:", error);
    return NextResponse.json({ error: "Push request failed." }, { status: 500 });
  }
}
