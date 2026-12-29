"use client";

import { supabaseBrowser } from "@/lib/supabase/client";

const PUSH_ENDPOINT_KEY = "minaflow.nudge.push.endpoint.v1";

export type NudgePushStatus =
  | "active"
  | "inactive"
  | "blocked"
  | "unsupported"
  | "unconfigured";

export type EnableNudgePushResult = {
  status: NudgePushStatus | "error";
  message?: string;
};

export function getVapidPublicKey(): string | null {
  const key = (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "").trim();
  return key || null;
}

export function isNudgePushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export function isNudgePushConfigured(): boolean {
  return Boolean(getVapidPublicKey());
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function isMissingPushTable(code: string | undefined, message: string): boolean {
  const lower = message.toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    lower.includes("push_subscriptions") &&
      (lower.includes("does not exist") || lower.includes("schema cache"))
  );
}

async function savePushSubscription(subscription: PushSubscription): Promise<{
  error: string | null;
  endpoint: string | null;
}> {
  const json = subscription.toJSON();
  const endpoint = subscription.endpoint || json.endpoint;
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!endpoint || !p256dh || !auth) {
    return { error: "This browser did not return valid push keys.", endpoint: null };
  }
  try {
    const sb = supabaseBrowser();
    const { data: authData, error: authError } = await sb.auth.getUser();
    if (authError || !authData.user) {
      return { error: "Sign in again to enable phone push.", endpoint: null };
    }
    const { error } = await sb.from("push_subscriptions").upsert(
      {
        user_id: authData.user.id,
        endpoint,
        p256dh,
        auth,
        user_agent:
          typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 300) : null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "endpoint" }
    );
    if (error) {
      console.warn("[Push] Could not save subscription:", error.message);
      if (isMissingPushTable(error.code, error.message)) {
        return {
          error: "Run supabase/push_subscriptions.sql in Supabase to enable phone push.",
          endpoint: null,
        };
      }
      if (
        error.code === "42501" ||
        error.message.toLowerCase().includes("row-level security")
      ) {
        return {
          error: "Push subscriptions are blocked by Supabase permissions (check the RLS policies).",
          endpoint: null,
        };
      }
      return { error: "Could not save this device for phone push.", endpoint: null };
    }
    try {
      window.localStorage.setItem(PUSH_ENDPOINT_KEY, endpoint);
    } catch {
      // Local storage can be unavailable in private mode; the row is already saved.
    }
    return { error: null, endpoint };
  } catch (saveError) {
    console.warn("[Push] Save subscription failed:", saveError);
    return { error: "Could not save this device for phone push.", endpoint: null };
  }
}

export async function enableNudgePush(): Promise<EnableNudgePushResult> {
  if (!isNudgePushSupported()) {
    return {
      status: "unsupported",
      message: "This browser does not support Web Push notifications.",
    };
  }
  const vapidPublicKey = getVapidPublicKey();
  if (!vapidPublicKey) {
    return {
      status: "unconfigured",
      message: "Add NEXT_PUBLIC_VAPID_PUBLIC_KEY in Vercel to enable phone push.",
    };
  }

  let permission: NotificationPermission = "default";
  try {
    if (Notification.permission === "granted") {
      permission = "granted";
    } else {
      permission = await Notification.requestPermission();
    }
  } catch (permissionError) {
    console.warn("[Push] Permission request failed:", permissionError);
    permission = Notification.permission;
  }

  if (permission === "denied") {
    return {
      status: "blocked",
      message: "Allow notifications in your browser site settings to enable phone push.",
    };
  }
  if (permission !== "granted") {
    return {
      status: "inactive",
      message: "Notification permission was not granted.",
    };
  }

  try {
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
    }
    const saved = await savePushSubscription(subscription);
    if (saved.error) {
      return { status: "error", message: saved.error };
    }
    return { status: "active" };
  } catch (subscribeError) {
    console.warn("[Push] Subscription failed:", subscribeError);
    if (subscribeError instanceof Error && subscribeError.name === "NotAllowedError") {
      return {
        status: "blocked",
        message: "Allow notifications in your browser site settings to enable phone push.",
      };
    }
    return {
      status: "error",
      message: "Could not enable phone push on this device.",
    };
  }
}

export async function disableNudgePush(): Promise<{ error: string | null }> {
  let endpoint: string | null = null;

  try {
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      const registration = await navigator.serviceWorker.getRegistration();
      const subscription = registration
        ? await registration.pushManager.getSubscription()
        : null;
      if (subscription) {
        endpoint = subscription.endpoint;
        try {
          await subscription.unsubscribe();
        } catch (unsubscribeError) {
          console.warn("[Push] Unsubscribe failed:", unsubscribeError);
        }
      }
    }
  } catch (registrationError) {
    console.warn("[Push] Could not read browser push subscription:", registrationError);
  }

  try {
    if (typeof window !== "undefined") {
      const stored = window.localStorage.getItem(PUSH_ENDPOINT_KEY);
      if (!endpoint && stored) endpoint = stored;
    }
  } catch {
    // Ignore unavailable local storage.
  }

  let dbError: string | null = null;
  try {
    const sb = supabaseBrowser();
    const { data: authData, error: authError } = await sb.auth.getUser();
    if (!authError && authData.user && endpoint) {
      const { error } = await sb
        .from("push_subscriptions")
        .delete()
        .eq("user_id", authData.user.id)
        .eq("endpoint", endpoint);
      if (error) {
        console.warn("[Push] Could not delete subscription row:", error.message);
        if (!isMissingPushTable(error.code, error.message)) {
          dbError = "Phone push was disabled in this browser, but the saved device entry could not be removed.";
        }
      }
    }
  } catch (deleteError) {
    console.warn("[Push] Delete subscription request failed:", deleteError);
    dbError = "Phone push was disabled in this browser, but the saved device entry could not be removed.";
  }

  try {
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(PUSH_ENDPOINT_KEY);
    }
  } catch {
    // Ignore unavailable local storage.
  }

  return { error: dbError };
}

export async function getNudgePushStatus(): Promise<NudgePushStatus> {
  if (!isNudgePushSupported()) return "unsupported";
  if (!getVapidPublicKey()) return "unconfigured";

  let permission: NotificationPermission = "default";
  try {
    permission = Notification.permission;
  } catch {
    return "unsupported";
  }
  if (permission === "denied") return "blocked";
  if (permission !== "granted") return "inactive";

  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = registration
      ? await registration.pushManager.getSubscription()
      : null;
    if (subscription) return "active";
  } catch {
    return "inactive";
  }
  return "inactive";
}
