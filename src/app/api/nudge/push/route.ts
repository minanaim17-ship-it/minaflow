import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import * as webpush from "web-push";
import { supabaseServer } from "@/lib/supabase/server";

const SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL || "https://wdyudlrwjbyqjyphzhhy.supabase.co";

const ALLOWED_NUDGE_MESSAGES = new Set([
  "Let's study! 📚",
  "Ready for a Pomodoro? ⏱️",
  "Keep your streak alive! 🔥",
]);

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type PushSubscriptionRow = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
};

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

export async function POST(request: Request) {
  try {
    const sb = await supabaseServer();
    const { data: authData, error: authError } = await sb.auth.getUser();
    const user = authData.user;
    if (authError || !user) {
      return NextResponse.json({ error: "Not signed in." }, { status: 401 });
    }

    const body = (await request.json().catch(() => null)) as
      | { targetUserId?: unknown; message?: unknown }
      | null;
    const targetUserId =
      typeof body?.targetUserId === "string" ? body.targetUserId.trim() : "";
    const message = typeof body?.message === "string" ? body.message.trim() : "";

    if (!UUID_PATTERN.test(targetUserId)) {
      return NextResponse.json({ error: "Invalid recipient." }, { status: 400 });
    }
    if (targetUserId === user.id) {
      return NextResponse.json({ error: "You cannot nudge yourself." }, { status: 400 });
    }
    if (!ALLOWED_NUDGE_MESSAGES.has(message)) {
      return NextResponse.json({ error: "Choose a nudge message." }, { status: 400 });
    }

    const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
    const vapidPublicKey = (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "").trim();
    const vapidPrivateKey = (process.env.VAPID_PRIVATE_KEY || "").trim();
    const vapidSubject =
      (process.env.VAPID_SUBJECT || "").trim() || "mailto:minaflow@example.com";

    if (!serviceRoleKey) {
      console.warn("[NudgePush] SUPABASE_SERVICE_ROLE_KEY is not configured.");
      return NextResponse.json({ ok: true, sent: 0, skipped: "missing_service_role_key" });
    }
    if (!vapidPublicKey || !vapidPrivateKey) {
      console.warn("[NudgePush] VAPID keys are not configured.");
      return NextResponse.json({ ok: true, sent: 0, skipped: "missing_vapid_keys" });
    }

    const { data: areFriends, error: friendshipError } = await sb.rpc("are_friends", {
      a: user.id,
      b: targetUserId,
    });
    if (friendshipError) {
      console.warn("[NudgePush] Friendship check failed:", friendshipError.message);
      return NextResponse.json(
        { error: "Could not verify friendship." },
        { status: 500 }
      );
    }
    if (areFriends !== true) {
      return NextResponse.json(
        { error: "You can only nudge accepted friends." },
        { status: 403 }
      );
    }

    const admin = createClient(SUPABASE_URL, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

    let senderName = "";
    const metadata = (user.user_metadata || {}) as Record<string, unknown>;
    if (typeof metadata.full_name === "string" && metadata.full_name.trim()) {
      senderName = metadata.full_name.trim();
    } else if (typeof metadata.name === "string" && metadata.name.trim()) {
      senderName = metadata.name.trim();
    }
    if (!senderName) {
      const { data: profile } = await admin
        .from("profiles")
        .select("display_name,email")
        .eq("user_id", user.id)
        .maybeSingle();
      const displayName =
        typeof profile?.display_name === "string" ? profile.display_name.trim() : "";
      const profileEmail = typeof profile?.email === "string" ? profile.email : "";
      senderName = displayName || profileEmail.split("@")[0] || "";
    }
    if (!senderName && user.email) senderName = user.email.split("@")[0];
    if (!senderName) senderName = "A friend";

    const { data: subscriptions, error: subscriptionsError } = await admin
      .from("push_subscriptions")
      .select("id,endpoint,p256dh,auth")
      .eq("user_id", targetUserId);

    if (subscriptionsError) {
      console.warn(
        "[NudgePush] Could not load push subscriptions:",
        subscriptionsError.message
      );
      if (
        isMissingTableError(subscriptionsError.code, subscriptionsError.message)
      ) {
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
      title: "👋 Study nudge",
      body: `${senderName} nudged you: ${message}`,
      url: "/pomodoro",
      tag: `nudge-${user.id}-${Date.now()}`,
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
                "[NudgePush] Could not remove expired subscription:",
                deleteError.message
              );
            } else {
              removed += 1;
            }
          } else {
            console.warn(
              "[NudgePush] Send failed:",
              statusCode ?? "unknown status",
              pushError instanceof Error ? pushError.message : pushError
            );
          }
        }
      })
    );

    return NextResponse.json({ ok: true, sent, removed, failed });
  } catch (error) {
    console.error("[NudgePush] Unexpected error:", error);
    return NextResponse.json({ error: "Push request failed." }, { status: 500 });
  }
}
