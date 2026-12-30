"use client";

import { useEffect, useRef, useState } from "react";
import { showNoticeToast } from "@/lib/gamification";
import { installNudgeAudioUnlock, playCoinsSound } from "@/lib/nudge";
import { isPrivatePairWith } from "@/lib/privatePairClient";
import { getSocialNotificationsState } from "@/lib/socialNotifications";
import { supabaseBrowser } from "@/lib/supabase/client";
import {
  fetchPendingCoinRequests,
  parseCoinRequestRow,
  respondCoinRequest,
  syncOwnPointsFromServer,
  type CoinRequestRecord,
} from "@/lib/pairSocial";

type InboxCard = {
  id: string;
  request: CoinRequestRecord;
  senderName: string;
  busy?: boolean;
  error?: string | null;
  resolved?: "sent" | "declined" | null;
};

async function resolveSenderNames(ids: string[]): Promise<Record<string, string>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (!unique.length) return {};
  try {
    const sb = supabaseBrowser();
    const { data, error } = await sb
      .from("profiles")
      .select("user_id,display_name")
      .in("user_id", unique);
    if (error || !Array.isArray(data)) return {};
    const names: Record<string, string> = {};
    for (const row of data as Array<Record<string, unknown>>) {
      const id = typeof row.user_id === "string" ? row.user_id : "";
      const name = typeof row.display_name === "string" ? row.display_name.trim() : "";
      if (id && name) names[id] = name;
    }
    return names;
  } catch {
    return {};
  }
}

export default function CoinRequestInbox() {
  const [cards, setCards] = useState<InboxCard[]>([]);
  const seenRef = useRef<Set<string>>(new Set());
  const senderNotifiedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    installNudgeAudioUnlock();
  }, []);

  useEffect(() => {
    let stopped = false;
    let uid = "";
    let channel: ReturnType<ReturnType<typeof supabaseBrowser>["channel"]> | null = null;
    let pollTimer: number | null = null;
    let removeListeners: (() => void) | null = null;
    let warningLogged = false;

    const removeCard = (id: string) => {
      setCards((prev) => prev.filter((card) => card.id !== id));
    };

    const addIncoming = async (request: CoinRequestRecord, live: boolean) => {
      if (stopped || !uid || request.receiver_id !== uid || request.status !== "pending") return;
      if (seenRef.current.has(request.id)) return;
      seenRef.current.add(request.id);

      const allowed = await isPrivatePairWith(request.sender_id);
      if (stopped || !allowed) return;

      const names = await resolveSenderNames([request.sender_id]);
      if (stopped) return;
      const senderName = names[request.sender_id] ?? "Your friend";

      setCards((prev) =>
        prev.some((card) => card.id === request.id)
          ? prev
          : [...prev.slice(-3), { id: request.id, request, senderName, busy: false, error: null, resolved: null }]
      );

      if (!live) return;
      if (getSocialNotificationsState().enabled) {
        void playCoinsSound({ allowPrivateDefault: true }).catch((error) => {
          console.warn("[CoinRequest] Sound playback failed:", error);
        });
      }
      if (
        typeof document !== "undefined" &&
        document.hidden &&
        typeof Notification !== "undefined" &&
        Notification.permission === "granted"
      ) {
        try {
          new Notification(`🪙 Coin request from ${senderName}`, {
            body: request.note
              ? `${senderName} requested ${request.amount} coins: "${request.note}"`
              : `${senderName} is requesting ${request.amount} coins.`,
            tag: `coin-request-${request.id}`,
            icon: "/icon-192.png",
            badge: "/icon-192.png",
            silent: true,
          });
        } catch {
          // Browser notifications are best effort.
        }
      }
    };

    const loadPending = async (initial: boolean) => {
      if (stopped || !uid) return;
      const res = await fetchPendingCoinRequests(uid);
      if (res.error) {
        if (!warningLogged) {
          warningLogged = true;
          console.warn("[CoinRequest] Pending requests unavailable:", res.error);
        }
        return;
      }
      for (const request of res.data ?? []) {
        if (stopped) return;
        await addIncoming(request, !initial);
      }
    };

    const start = async () => {
      try {
        const sb = supabaseBrowser();
        const { data, error } = await sb.auth.getUser();
        if (stopped || error || !data.user) return;
        uid = data.user.id;

        await loadPending(true);

        const pollMs = 20000;
        const runPoll = () => {
          if (document.visibilityState === "visible") void loadPending(false);
        };
        pollTimer = window.setInterval(runPoll, pollMs);

        const onVisibility = () => {
          if (document.visibilityState === "visible") void loadPending(false);
        };
        const onFocus = () => void loadPending(false);
        document.addEventListener("visibilitychange", onVisibility);
        window.addEventListener("focus", onFocus);

        channel = sb
          .channel(`coin-requests:${uid}`)
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "coin_requests" },
            (payload) => {
              if (stopped) return;
              const row = parseCoinRequestRow(payload.new);
              if (!row) {
                const oldRow = parseCoinRequestRow(payload.old);
                if (oldRow && oldRow.receiver_id === uid) removeCard(oldRow.id);
                return;
              }
              if (row.receiver_id === uid) {
                if (row.status === "pending") {
                  void addIncoming(row, true);
                } else {
                  setCards((prev) => prev.filter((card) => card.id !== row.id || card.resolved));
                }
                return;
              }
              if (row.sender_id === uid) {
                if (row.status !== "sent" && row.status !== "declined") return;
                const key = `${row.id}:${row.status}`;
                if (senderNotifiedRef.current.has(key)) return;
                senderNotifiedRef.current.add(key);
                if (row.status === "sent") {
                  void syncOwnPointsFromServer();
                  showNoticeToast("Your coin request was fulfilled!", "Coins received");
                } else {
                  showNoticeToast("Your coin request was declined.", "Request declined");
                }
              }
            }
          )
          .subscribe();

        removeListeners = () => {
          document.removeEventListener("visibilitychange", onVisibility);
          window.removeEventListener("focus", onFocus);
        };
        if (stopped) removeListeners();
      } catch (error) {
        if (!warningLogged) {
          warningLogged = true;
          console.warn("[CoinRequest] Inbox failed to start:", error);
        }
      }
    };

    void start();

    return () => {
      stopped = true;
      removeListeners?.();
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (channel) {
        try {
          void supabaseBrowser().removeChannel(channel);
        } catch {
          // Channel may already be closed.
        }
      }
    };
  }, []);

  async function handleRespond(card: InboxCard, accept: boolean) {
    if (card.busy || card.resolved) return;
    setCards((prev) =>
      prev.map((item) =>
        item.id === card.id ? { ...item, busy: true, error: null } : item
      )
    );
    const result = await respondCoinRequest(card.id, accept);
    if (result.ok) {
      const resolved = result.status === "sent" ? "sent" : "declined";
      setCards((prev) =>
        prev.map((item) =>
          item.id === card.id ? { ...item, busy: false, resolved } : item
        )
      );
      if (resolved === "sent") {
        showNoticeToast(
          `Sent ${result.amount ?? card.request.amount} coins to ${card.senderName}`,
          "Coins sent"
        );
      } else {
        showNoticeToast(`Declined ${card.senderName}'s coin request`, "Request declined");
      }
      window.setTimeout(() => {
        setCards((prev) => prev.filter((item) => item.id !== card.id));
      }, 1800);
      return;
    }
    if (result.alreadyHandled || (result.status && result.status !== "pending")) {
      setCards((prev) => prev.filter((item) => item.id !== card.id));
      showNoticeToast(result.error ?? "That coin request was already handled.");
      return;
    }
    setCards((prev) =>
      prev.map((item) =>
        item.id === card.id
          ? { ...item, busy: false, error: result.error ?? "Could not send coins." }
          : item
      )
    );
  }

  if (!cards.length) return null;

  return (
    <div
      className="pointer-events-none fixed left-1/2 top-[calc(4.75rem+env(safe-area-inset-top))] z-[80] flex w-[min(92vw,24rem)] -translate-x-1/2 flex-col gap-2"
      aria-live="polite"
      aria-atomic="false"
    >
      {cards.map((card) => (
        <div
          key={card.id}
          className="mf-celebrate-pop pointer-events-auto w-full rounded-2xl border border-yellow-400/35 bg-[#111827]/95 p-3.5 text-white shadow-glow backdrop-blur-md"
          role="dialog"
          aria-label={`Coin request from ${card.senderName}`}
        >
          <div className="flex items-start gap-2.5">
            <span
              className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-yellow-400/15 text-base"
              aria-hidden="true"
            >
              🪙
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-yellow-200/90">
                Coin request
              </div>
              <p className="mt-0.5 break-words text-xs font-medium leading-relaxed text-slate-100">
                <span className="font-semibold text-white">{card.senderName}</span> is requesting{" "}
                <span className="font-bold tabular-nums text-yellow-200">{card.request.amount}</span>{" "}
                coin{card.request.amount === 1 ? "" : "s"}
              </p>
              {card.request.note && (
                <p className="mt-1 break-words rounded-lg border border-white/10 bg-surface/70 px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-200">
                  “{card.request.note}”
                </p>
              )}

              {card.resolved ? (
                <p className="mt-2 text-[11px] font-semibold text-ok">
                  {card.resolved === "sent" ? "Coins sent successfully." : "Request declined."}
                </p>
              ) : (
                <>
                  {card.error && (
                    <p className="mt-2 break-words rounded-lg border border-bad/30 bg-bad/10 px-2.5 py-1.5 text-[11px] leading-relaxed text-bad">
                      {card.error}
                    </p>
                  )}
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleRespond(card, true)}
                      disabled={Boolean(card.busy)}
                      className="inline-flex min-h-8 items-center justify-center gap-1 rounded-full border border-yellow-400/50 bg-yellow-400/20 px-3 py-1 text-[11px] font-semibold text-yellow-100 transition active:scale-95 hover:bg-yellow-400/30 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <span aria-hidden="true">🪙</span>
                      <span>{card.busy ? "Sending…" : "Send Coins"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRespond(card, false)}
                      disabled={Boolean(card.busy)}
                      className="inline-flex min-h-8 items-center justify-center rounded-full border border-white/10 bg-surface px-3 py-1 text-[11px] font-semibold text-slate-200 transition active:scale-95 hover:border-white/20 hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      Decline
                    </button>
                  </div>
                </>
              )}
            </div>
            {!card.busy && !card.resolved && (
              <button
                type="button"
                onClick={() => setCards((prev) => prev.filter((item) => item.id !== card.id))}
                className="shrink-0 rounded-lg p-1 text-mute transition hover:bg-white/10 hover:text-white"
                aria-label="Dismiss coin request"
              >
                ✕
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
