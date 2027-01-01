"use client";

import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  awardTrackedPoints,
  showNoticeToast,
  useGamification,
} from "@/lib/gamification";
import { getFocusRewardForMinutes } from "@/lib/rewardsPolicy";
import { logSharedFocusSession } from "@/lib/study";
import { MiniTimerButton } from "@/components/MiniTimer";
import { FocusMusicPanel } from "@/components/FocusMusicPanel";
import { SharedCompletionSoundSettings } from "@/components/SharedCompletionSoundSettings";
import { useFocusMusic } from "@/components/FocusMusicProvider";
import { fireSharedSessionCompletion } from "@/lib/sharedSessionCompletion";
import { isPrivatePairEmail } from "@/lib/privatePairConfig";
import { useAuthUser } from "@/lib/useAuthUser";
import { supabaseBrowser } from "@/lib/supabase/client";
import {
  cancelSharedChallenge,
  closeChallengeHub,
  completeSharedChallenge,
  createSharedChallenge,
  fetchSharedChallenges,
  forfeitSharedChallenge,
  getChallengeHubState,
  openChallengeHub,
  otherChallengeParticipant,
  parseSharedChallengeRow,
  pickRandomChallenge,
  respondSharedChallenge,
  subscribeChallengeHub,
  syncOwnPointsFromServer,
  type ChallengeHubState,
  type ChallengeMode,
  type RandomChallenge,
  type SharedChallengeRecord,
  type SharedChallengeStatus,
} from "@/lib/pairSocial";

const DURATION_PRESETS = [15, 25, 45, 60] as const;
const STAKE_PRESETS = [25, 50, 100] as const;
const DISMISSED_RESULTS_KEY = "minaflow.challenge.dismissedResults.v1";
const MINIMIZED_ACTIVE_KEY = "minaflow.challenge.minimizedActive.v1";
const TERMINAL_STATUSES: SharedChallengeStatus[] = [
  "completed",
  "forfeited",
  "cancelled",
  "declined",
];

function readDismissedResultIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(DISMISSED_RESULTS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === "string"));
  } catch {
    return new Set();
  }
}

function writeDismissedResultIds(ids: Set<string>) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      DISMISSED_RESULTS_KEY,
      JSON.stringify(Array.from(ids).slice(-30))
    );
  } catch {
    // Non-critical local UI state.
  }
}

function readMinimizedActiveId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(MINIMIZED_ACTIVE_KEY);
  } catch {
    return null;
  }
}

function writeMinimizedActiveId(id: string | null) {
  if (typeof window === "undefined") return;
  try {
    if (id) window.sessionStorage.setItem(MINIMIZED_ACTIVE_KEY, id);
    else window.sessionStorage.removeItem(MINIMIZED_ACTIVE_KEY);
  } catch {
    // Non-critical local UI state.
  }
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

type SharedClockValue = {
  remaining: number;
  pct: number;
};

function getSharedClockValue(
  endsAt: string | null,
  durationMinutes: number,
  now: number
): SharedClockValue {
  const total = Math.max(1, (durationMinutes || 0) * 60);
  const ends = endsAt ? Date.parse(endsAt) : NaN;
  const remaining = Number.isFinite(ends)
    ? Math.max(0, Math.ceil((ends - now) / 1000))
    : total;
  const pct = Math.max(0, Math.min(100, ((total - remaining) / total) * 100));
  return { remaining, pct };
}

const SharedSessionClockContext = createContext<SharedClockValue>({
  remaining: 0,
  pct: 0,
});

function useSharedSessionClock(): SharedClockValue {
  return useContext(SharedSessionClockContext);
}

function SharedSessionClockProvider({
  endsAt,
  durationMinutes,
  children,
}: {
  endsAt: string | null;
  durationMinutes: number;
  children: ReactNode;
}) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const ends = endsAt ? Date.parse(endsAt) : NaN;
    setNow(Date.now());
    if (!Number.isFinite(ends)) return;

    let stopped = false;
    let timer: number | null = null;

    const stop = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };

    const update = () => {
      if (stopped) return;
      const current = Date.now();
      setNow(current);
      if (current >= ends) stop();
    };

    const start = () => {
      if (stopped || timer !== null || document.hidden) return;
      update();
      if (Date.now() >= ends) return;
      timer = window.setInterval(update, 1000);
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") start();
      else stop();
    };

    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [endsAt, durationMinutes]);

  const value = useMemo(
    () => getSharedClockValue(endsAt, durationMinutes, now),
    [endsAt, durationMinutes, now]
  );

  return (
    <SharedSessionClockContext.Provider value={value}>
      {children}
    </SharedSessionClockContext.Provider>
  );
}

const SharedSessionTimerCard = memo(function SharedSessionTimerCard({
  durationMinutes,
  mode,
  stake,
}: {
  durationMinutes: number;
  mode: ChallengeMode;
  stake: number;
}) {
  const { remaining, pct } = useSharedSessionClock();
  return (
    <div className="mf-challenge-timer-card rounded-3xl border border-indigo-400/25 bg-gradient-to-b from-indigo-500/15 to-transparent p-4 text-center">
      <div className="mf-challenge-eyebrow text-[10px] font-semibold uppercase tracking-[0.18em] text-indigo-200/90">
        Synced shared timer
      </div>
      <div
        className="mf-challenge-clock mt-2 text-5xl font-extrabold tabular-nums tracking-tight text-white sm:text-6xl"
        aria-live="off"
      >
        {formatClock(remaining)}
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface">
        <div
          className="h-full origin-left rounded-full bg-gradient-to-r from-indigo-400 to-fuchsia-400 transition-transform duration-500 ease-linear"
          style={{ transform: `scaleX(${pct / 100})` }}
        />
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-[11px] text-mute">
        <span>{durationMinutes} min</span>
        <span aria-hidden="true">·</span>
        <span>{modeLabel(mode)}</span>
        {mode === "wager" && (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-semibold tabular-nums text-yellow-200">
              {stake} coins escrowed each
            </span>
          </>
        )}
      </div>
    </div>
  );
});

const SharedSessionExpiredNotice = memo(function SharedSessionExpiredNotice() {
  const { remaining } = useSharedSessionClock();
  if (remaining > 0) return null;
  return (
    <div className="rounded-xl border border-emerald-400/25 bg-emerald-400/10 px-3 py-2 text-center text-[11px] font-medium text-emerald-200">
      Time&apos;s up — finishing your shared session…
    </div>
  );
});

const SharedSessionForfeitButton = memo(function SharedSessionForfeitButton({
  busy,
  onRequest,
}: {
  busy: boolean;
  onRequest: () => void;
}) {
  const { remaining } = useSharedSessionClock();
  return (
    <button
      type="button"
      onClick={onRequest}
      disabled={busy || remaining <= 0}
      className="rounded-full border border-rose-400/35 bg-rose-400/10 px-3 py-1.5 text-[11px] font-semibold text-rose-200 transition hover:bg-rose-400/20 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
    >
      Stop / Forfeit
    </button>
  );
});

const SharedSessionPillButton = memo(function SharedSessionPillButton({
  otherName,
  onReopen,
}: {
  otherName: string;
  onReopen: () => void;
}) {
  const { remaining } = useSharedSessionClock();
  return (
    <button
      type="button"
      onClick={onReopen}
      className="pointer-events-auto inline-flex min-w-0 items-center gap-2 rounded-full px-2.5 py-1.5 text-left transition active:scale-95 hover:bg-white/5"
      aria-label={`Reopen shared focus session with ${otherName}, ${formatClock(remaining)} remaining`}
      title="Reopen Shared Focus Session"
    >
      <span
        className="mf-challenge-pulse-dot h-2 w-2 shrink-0 rounded-full bg-accent"
        aria-hidden="true"
      />
      <span className="min-w-0 truncate text-[11px] font-semibold text-accentLight">
        Shared Focus · {otherName}
      </span>
      <span className="shrink-0 tabular-nums text-xs font-bold text-slate-100">
        {formatClock(remaining)}
      </span>
    </button>
  );
});

function parseMinutes(value: string): number | null {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n >= 1 && n <= 240 ? n : null;
}

function parseStake(value: string): number | null {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n >= 1 && n <= 1000000 ? n : null;
}

function statusLabel(row: SharedChallengeRecord, memberId: string): string {
  if (row.status === "completed") return "Finished";
  if (row.status === "forfeited") {
    return row.forfeited_by === memberId ? "Withdrew" : "Finished";
  }
  if (row.status === "declined") return "Declined";
  if (row.status === "cancelled") return "Cancelled";
  if (row.status === "pending") {
    return row.creator_id === memberId ? "Waiting" : "Invited";
  }
  return "Focusing";
}

function statusChipClass(label: string): string {
  if (label === "Finished") {
    return "mf-challenge-chip is-finished border-emerald-400/35 bg-emerald-400/15 text-emerald-200";
  }
  if (label === "Withdrew") {
    return "mf-challenge-chip is-withdrew border-rose-400/35 bg-rose-400/15 text-rose-200";
  }
  if (label === "Focusing") {
    return "mf-challenge-chip is-focusing border-indigo-400/35 bg-indigo-400/15 text-indigo-200";
  }
  if (label === "Waiting") {
    return "mf-challenge-chip is-waiting border-amber-400/35 bg-amber-400/15 text-amber-200";
  }
  return "mf-challenge-chip is-muted border-white/10 bg-surface text-slate-300";
}

async function resolveNames(ids: string[]): Promise<Record<string, string>> {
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

function useChallengeHubState(): ChallengeHubState {
  const [state, setState] = useState<ChallengeHubState>(getChallengeHubState);
  useEffect(() => subscribeChallengeHub(() => setState(getChallengeHubState())), []);
  return state;
}

function modeLabel(mode: ChallengeMode): string {
  return mode === "wager" ? "Wager Challenge" : "Friendly Session";
}

function sameSharedChallengeRows(
  a: SharedChallengeRecord[],
  b: SharedChallengeRecord[]
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

export default function ChallengeHub() {
  const hubState = useChallengeHubState();
  const auth = useAuthUser();
  const uid = auth.uid;
  const pairMember = auth.ready && isPrivatePairEmail(auth.email);
  const game = useGamification();
  const music = useFocusMusic();
  const ownName = music.ownName;
  const [rows, setRows] = useState<SharedChallengeRecord[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [resultClockTick, setResultClockTick] = useState(0);
  const [dismissedInviteIds, setDismissedInviteIds] = useState<Set<string>>(new Set());
  const [dismissedResults, setDismissedResults] = useState<Set<string>>(() =>
    readDismissedResultIds()
  );
  const [minimizedActiveId, setMinimizedActiveId] = useState<string | null>(() =>
    readMinimizedActiveId()
  );
  const [forfeitConfirmId, setForfeitConfirmId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"friendly" | "wager" | "random">("friendly");
  const [friendlyDuration, setFriendlyDuration] = useState("25");
  const [wagerDuration, setWagerDuration] = useState("25");
  const [wagerStake, setWagerStake] = useState("50");
  const [rolledChallenge, setRolledChallenge] = useState<RandomChallenge | null>(null);
  const [rolling, setRolling] = useState(false);

  const requestedNamesRef = useRef<Set<string>>(new Set());
  const observedActiveRef = useRef<Set<string>>(new Set());
  const rewardingRef = useRef<Set<string>>(new Set());
  const pointsSyncRef = useRef<Set<string>>(new Set());
  const completeAttemptRef = useRef<Map<string, number>>(new Map());
  const sharedFocusLogRef = useRef<Set<string>>(new Set());
  const sharedFocusLogAttemptsRef = useRef<Map<string, number>>(new Map());
  const sharedFocusRetryRef = useRef<number | null>(null);
  const rollTimerRef = useRef<number | null>(null);
  const lastLoadErrorRef = useRef<string | null>(null);

  const upsertRow = useCallback((row: SharedChallengeRecord) => {
    setRows((prev) => {
      const existing = prev.find((item) => item.id === row.id);
      if (existing && JSON.stringify(existing) === JSON.stringify(row)) {
        return prev;
      }
      const next = existing
        ? prev.map((item) => (item.id === row.id ? row : item))
        : [row, ...prev];
      return next
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, 30);
    });
  }, []);

  const refreshChallenges = useCallback(async (userId: string, silent = false) => {
    const res = await fetchSharedChallenges(userId);
    if (res.error) {
      if (lastLoadErrorRef.current !== res.error) {
        lastLoadErrorRef.current = res.error;
        console.error("[ChallengeHub] Failed to load shared challenges:", res.error);
        if (!silent) {
          showNoticeToast(res.error, "Shared challenges unavailable");
        }
      }
      setSyncError((prev) => (prev === res.error ? prev : res.error));
      return;
    }
    lastLoadErrorRef.current = null;
    setSyncError((prev) => (prev === null ? prev : null));
    const nextRows = res.data ?? [];
    setRows((prev) =>
      sameSharedChallengeRows(prev, nextRows) ? prev : nextRows
    );
  }, []);

  // Load + realtime + polling for shared challenges (approved pair only).
  useEffect(() => {
    if (!uid || !pairMember) return;
    let stopped = false;
    let channel: ReturnType<ReturnType<typeof supabaseBrowser>["channel"]> | null = null;
    let pollTimer: number | null = null;
    let reconnectTimer: number | null = null;
    let removeListeners: (() => void) | null = null;
    let refreshing = false;
    let realtimeGeneration = 0;
    let reconnectAttempts = 0;

    const doRefresh = async (silent: boolean) => {
      if (stopped || refreshing) return;
      refreshing = true;
      try {
        await refreshChallenges(uid, silent);
      } finally {
        refreshing = false;
      }
    };

    void doRefresh(false);

    const teardownChannel = () => {
      if (!channel) return;
      const current = channel;
      channel = null;
      try {
        void supabaseBrowser().removeChannel(current);
      } catch {
        // Channel may already be closed.
      }
    };

    const connectRealtime = async (generation: number) => {
      if (stopped || generation !== realtimeGeneration) return;
      try {
        const sb = supabaseBrowser();
        try {
          await sb.realtime.setAuth();
        } catch (authError) {
          console.warn("[ChallengeHub] Realtime auth sync failed:", authError);
        }
        if (stopped || generation !== realtimeGeneration) return;
        teardownChannel();

        const nextChannel = sb
          .channel(`shared-challenges:${uid}:${generation}`)
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "shared_challenges" },
            (payload) => {
              if (stopped) return;
              const raw = payload as unknown as {
                eventType?: string;
                new?: unknown;
                old?: unknown;
              };
              if (raw.eventType === "DELETE") {
                const oldRow = parseSharedChallengeRow(raw.old);
                const oldId =
                  oldRow?.id ??
                  (raw.old && typeof raw.old === "object"
                    ? (raw.old as Record<string, unknown>).id
                    : null);
                if (typeof oldId === "string" && oldId) {
                  setRows((prev) => {
                    const next = prev.filter((item) => item.id !== oldId);
                    return next.length === prev.length ? prev : next;
                  });
                }
                return;
              }
              const row = parseSharedChallengeRow(raw.new);
              if (
                row &&
                (row.creator_id === uid || row.opponent_id === uid)
              ) {
                upsertRow(row);
              }
            }
          )
          .subscribe((status) => {
            if (
              stopped ||
              generation !== realtimeGeneration ||
              channel !== nextChannel
            ) {
              return;
            }
            if (status === "SUBSCRIBED") {
              reconnectAttempts = 0;
              void doRefresh(true);
              return;
            }
            if (
              status === "CHANNEL_ERROR" ||
              status === "TIMED_OUT" ||
              status === "CLOSED"
            ) {
              console.warn(
                `[ChallengeHub] Realtime channel ${status}; polling fallback active.`
              );
              teardownChannel();
              if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
              const delay = Math.min(15000, 2000 * 2 ** Math.min(reconnectAttempts, 3));
              reconnectAttempts += 1;
              reconnectTimer = window.setTimeout(() => {
                reconnectTimer = null;
                if (stopped) return;
                realtimeGeneration += 1;
                void connectRealtime(realtimeGeneration);
              }, delay);
            }
          });
        channel = nextChannel;
      } catch (e) {
        console.warn("[ChallengeHub] Realtime setup failed; polling fallback active:", e);
      }
    };

    const restartRealtime = () => {
      if (stopped) return;
      realtimeGeneration += 1;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      teardownChannel();
      void connectRealtime(realtimeGeneration);
    };

    restartRealtime();

    const pollMs = 45000;
    const schedulePoll = () => {
      if (stopped || document.hidden) return;
      if (pollTimer !== null) window.clearTimeout(pollTimer);
      pollTimer = window.setTimeout(() => {
        pollTimer = null;
        if (stopped) return;
        if (document.hidden) return;
        void doRefresh(true);
        schedulePoll();
      }, pollMs);
    };
    schedulePoll();

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void doRefresh(true);
        schedulePoll();
      } else if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
        pollTimer = null;
      }
    };
    const onFocus = () => {
      if (document.visibilityState === "visible") void doRefresh(true);
    };
    const onOnline = () => {
      if (document.visibilityState === "visible") void doRefresh(true);
      restartRealtime();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    removeListeners = () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
    };

    return () => {
      stopped = true;
      realtimeGeneration += 1;
      removeListeners?.();
      if (pollTimer !== null) window.clearTimeout(pollTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      teardownChannel();
    };
  }, [uid, pairMember, refreshChallenges, upsertRow]);

  useEffect(() => {
    return () => {
      if (rollTimerRef.current !== null) window.clearTimeout(rollTimerRef.current);
      if (sharedFocusRetryRef.current !== null) {
        window.clearTimeout(sharedFocusRetryRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!hubState.open) return;
    setMinimizedActiveId(null);
    writeMinimizedActiveId(null);
  }, [hubState.open]);

  // Resolve display names for the other participant.
  useEffect(() => {
    if (!uid || !rows.length) return;
    const ids = Array.from(
      new Set(rows.flatMap((row) => [row.creator_id, row.opponent_id]))
    ).filter((id) => id !== uid && !requestedNamesRef.current.has(id));
    if (!ids.length) return;
    for (const id of ids) requestedNamesRef.current.add(id);
    let active = true;
    void resolveNames(ids).then((map) => {
      if (active && Object.keys(map).length) {
        setNames((prev) => ({ ...prev, ...map }));
      }
    });
    return () => {
      active = false;
    };
  }, [rows, uid]);

  const sortedRows = useMemo(
    () => [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    [rows]
  );

  const active = useMemo(
    () => sortedRows.find((row) => row.status === "active"),
    [sortedRows]
  );

  useEffect(() => {
    if (!active || !minimizedActiveId || minimizedActiveId === active.id) return;
    setMinimizedActiveId(null);
    writeMinimizedActiveId(null);
  }, [active, minimizedActiveId]);

  const incomingAny = useMemo(
    () =>
      sortedRows.find(
        (row) =>
          row.status === "pending" && Boolean(uid) && row.opponent_id === uid
      ),
    [sortedRows, uid]
  );

  const outgoingPending = useMemo(
    () =>
      sortedRows.find(
        (row) => row.status === "pending" && Boolean(uid) && row.creator_id === uid
      ),
    [sortedRows, uid]
  );

  const incomingVisible =
    incomingAny && (hubState.open || !dismissedInviteIds.has(incomingAny.id))
      ? incomingAny
      : undefined;

  const recentResult = useMemo(() => {
    const currentTime = Date.now();
    return sortedRows.find((row) => {
      if (!TERMINAL_STATUSES.includes(row.status) || !row.finished_at) return false;
      if (dismissedResults.has(row.id)) return false;
      const finished = Date.parse(row.finished_at);
      if (!Number.isFinite(finished)) return false;
      const age = currentTime - finished;
      if (age < 0) return false;
      if (row.status === "completed" || row.status === "forfeited") {
        return age < 30 * 60 * 1000;
      }
      return age < 2 * 60 * 1000;
    });
  }, [sortedRows, dismissedResults, resultClockTick]);

  useEffect(() => {
    if (!recentResult?.finished_at) return;
    const finished = Date.parse(recentResult.finished_at);
    if (!Number.isFinite(finished)) return;
    const ttl =
      recentResult.status === "completed" || recentResult.status === "forfeited"
        ? 30 * 60 * 1000
        : 2 * 60 * 1000;
    const delay = Math.max(0, finished + ttl - Date.now()) + 100;
    const timer = window.setTimeout(() => {
      setResultClockTick((value) => value + 1);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [recentResult, resultClockTick]);

  const autoResult =
    recentResult &&
    (recentResult.status === "completed" || recentResult.status === "forfeited")
      ? recentResult
      : undefined;

  const displayRow =
    active ??
    incomingVisible ??
    (hubState.open && outgoingPending ? outgoingPending : undefined) ??
    (hubState.open ? recentResult : undefined) ??
    autoResult ??
    null;

  const showModal =
    hubState.open ||
    Boolean(incomingVisible) ||
    Boolean(autoResult) ||
    (Boolean(active) && minimizedActiveId !== active?.id);

  const otherId =
    displayRow && uid
      ? otherChallengeParticipant(displayRow, uid)
      : hubState.targetUserId;
  const otherName =
    (otherId && names[otherId]) ||
    (otherId && otherId === hubState.targetUserId ? hubState.targetName : null) ||
    "Your friend";

  // Mark active rows as observed for completion rewards.
  useEffect(() => {
    if (active) observedActiveRef.current.add(active.id);
  }, [active]);

  // One-time alert + default completion sound for cleanly finished sessions.
  useEffect(() => {
    if (!uid) return;
    const now = Date.now();
    for (const row of rows) {
      if (row.status !== "completed" || !row.finished_at) continue;
      const finished = Date.parse(row.finished_at);
      if (!Number.isFinite(finished)) continue;
      const age = now - finished;
      if (age < -10000 || age > 5 * 60 * 1000) continue;
      const partnerId = otherChallengeParticipant(row, uid);
      fireSharedSessionCompletion({
        challengeId: row.id,
        durationMinutes: row.duration_minutes,
        title: row.title,
        partnerId,
        partnerName: names[partnerId] || "Your friend",
        selfName: ownName,
        selfUserId: uid,
        notifyPartner: true,
      });
    }
  }, [rows, uid, names, ownName]);

  // Reconcile the local balance whenever a challenge escrows, refunds, or pays
  // out — including on the player who did not trigger the RPC.
  useEffect(() => {
    if (!uid) return;
    for (const row of rows) {
      if (row.status !== "active" && row.status !== "completed" && row.status !== "forfeited") {
        continue;
      }
      const key = `${row.id}:${row.status}`;
      if (pointsSyncRef.current.has(key)) continue;
      pointsSyncRef.current.add(key);
      void syncOwnPointsFromServer();
    }
  }, [rows, uid]);

  // Auto-complete when the shared server timer ends; safe to retry while active.
  useEffect(() => {
    if (!uid || !active || !active.ends_at) return;
    const ends = Date.parse(active.ends_at);
    if (!Number.isFinite(ends)) return;

    let cancelled = false;
    let retryTimer: number | null = null;

    const attempt = () => {
      retryTimer = null;
      if (cancelled) return;
      const current = Date.now();
      const lastAttempt = completeAttemptRef.current.get(active.id) ?? 0;
      if (current - lastAttempt < 1500) {
        retryTimer = window.setTimeout(attempt, 1500 - (current - lastAttempt));
        return;
      }
      completeAttemptRef.current.set(active.id, current);
      void completeSharedChallenge(active.id)
        .then((res) => {
          if (cancelled) return;
          if (res.challenge) upsertRow(res.challenge);
          if (!res.ok && res.error) setError(res.error);
          retryTimer = window.setTimeout(attempt, 1500);
        })
        .catch((err) => {
          if (cancelled) return;
          setError(err instanceof Error ? err.message : "Could not finish shared session.");
          retryTimer = window.setTimeout(attempt, 1500);
        });
    };

    retryTimer = window.setTimeout(attempt, Math.max(0, ends - Date.now()));
    return () => {
      cancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [active, uid, upsertRow]);

  // Log completed shared focus sessions into each participant's Pomodoro history.
  useEffect(() => {
    if (!uid) return;
    for (const row of rows) {
      if (row.status !== "completed") continue;
      if (sharedFocusLogRef.current.has(row.id)) continue;
      sharedFocusLogRef.current.add(row.id);
      void logSharedFocusSession({
        challengeId: row.id,
        userId: uid,
        durationMinutes: row.duration_minutes,
        startedAt: row.started_at,
        finishedAt: row.finished_at,
        title: row.title,
      }).then((res) => {
        if (res.logged) return;
        sharedFocusLogRef.current.delete(row.id);
        const attempts = (sharedFocusLogAttemptsRef.current.get(row.id) ?? 0) + 1;
        sharedFocusLogAttemptsRef.current.set(row.id, attempts);
        if (attempts >= 4 || sharedFocusRetryRef.current !== null) return;
        sharedFocusRetryRef.current = window.setTimeout(() => {
          sharedFocusRetryRef.current = null;
          setResultClockTick((value) => value + 1);
        }, 10000);
      });
    }
  }, [rows, uid, resultClockTick]);

  // Award normal Pomodoro focus reward once per user/device when both finish.
  useEffect(() => {
    if (!uid) return;
    const currentTime = Date.now();
    let nextFutureFinish: number | null = null;
    for (const row of rows) {
      if (row.status !== "completed" || !row.finished_at) continue;
      const finished = Date.parse(row.finished_at);
      const observed = observedActiveRef.current.has(row.id);
      if (!observed && Number.isFinite(finished) && finished > currentTime) {
        nextFutureFinish =
          nextFutureFinish === null ? finished : Math.min(nextFutureFinish, finished);
        continue;
      }
      const age = currentTime - finished;
      const recent = Number.isFinite(finished) && age >= 0 && age < 15 * 60 * 1000;
      if (!observed && !recent) continue;
      if (rewardingRef.current.has(row.id)) continue;
      rewardingRef.current.add(row.id);
      void (async () => {
        await syncOwnPointsFromServer();
        const reward = getFocusRewardForMinutes(row.duration_minutes);
        const applied = awardTrackedPoints(
          `shared-challenge:${row.id}:${uid}`,
          reward,
          "Shared focus session"
        );
        if (applied > 0) {
          showNoticeToast(`+${applied} coins · Shared focus complete!`, "Session complete");
        }
      })();
    }
    if (nextFutureFinish === null) return;
    const timer = window.setTimeout(() => {
      setResultClockTick((value) => value + 1);
    }, Math.max(0, nextFutureFinish - currentTime) + 100);
    return () => window.clearTimeout(timer);
  }, [rows, uid, resultClockTick]);

  const dismissResult = useCallback((id: string) => {
    setDismissedResults((prev) => {
      const next = new Set(prev);
      next.add(id);
      writeDismissedResultIds(next);
      return next;
    });
  }, []);

  const dismissInvite = useCallback((id: string) => {
    setDismissedInviteIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const handleCloseModal = useCallback(() => {
    if (!displayRow) {
      closeChallengeHub();
      return;
    }
    if (displayRow.status === "pending" && displayRow.opponent_id === uid) {
      dismissInvite(displayRow.id);
      closeChallengeHub();
      return;
    }
    if (displayRow.status === "active") {
      setMinimizedActiveId(displayRow.id);
      writeMinimizedActiveId(displayRow.id);
      closeChallengeHub();
      return;
    }
    if (TERMINAL_STATUSES.includes(displayRow.status)) {
      dismissResult(displayRow.id);
      closeChallengeHub();
      return;
    }
    closeChallengeHub();
  }, [displayRow, uid, dismissInvite, dismissResult]);

  useEffect(() => {
    if (!showModal) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      if (busy) return;
      handleCloseModal();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showModal, busy, handleCloseModal]);

  const handleDoneResult = (row: SharedChallengeRecord) => {
    dismissResult(row.id);
    closeChallengeHub();
  };

  function handleReopenActiveSession() {
    if (!active) return;
    setMinimizedActiveId(null);
    writeMinimizedActiveId(null);
    openChallengeHub(activeOtherId ?? hubState.targetUserId ?? "", activeOtherName);
  }

  async function handleCreate(
    mode: ChallengeMode,
    durationValue: string,
    stakeValue: string,
    extra?: { title?: string; sourceKey?: string },
    busyKey?: string
  ) {
    if (busy) return;
    const targetId = hubState.targetUserId;
    if (!targetId) {
      setError("Open Challenge from a friend card to start a session.");
      return;
    }
    const minutes = parseMinutes(durationValue);
    if (minutes === null) {
      setError("Choose a duration between 1 and 240 minutes.");
      return;
    }
    let stake = 0;
    if (mode === "wager") {
      const parsed = parseStake(stakeValue);
      if (parsed === null) {
        setError("Enter a stake between 1 and 1000000 coins.");
        return;
      }
      stake = parsed;
    }
    setError(null);
    setBusy(busyKey ?? mode);
    const res = await createSharedChallenge({
      opponentId: targetId,
      mode,
      durationMinutes: minutes,
      stake,
      title: extra?.title ?? null,
      sourceKey: extra?.sourceKey ?? null,
    });
    setBusy(null);
    if (!res.ok || !res.challenge) {
      console.error("[ChallengeHub] create_shared_challenge failed:", res.error);
      setError(res.error ?? "Could not send that challenge invite.");
      return;
    }
    upsertRow(res.challenge);
    showNoticeToast(
      `Invite sent to ${hubState.targetName ?? otherName}`,
      mode === "wager" ? "Wager challenge sent" : "Friendly invite sent"
    );
  }

  async function handleRespondInvite(row: SharedChallengeRecord, accept: boolean) {
    if (busy) return;
    setError(null);
    setBusy(accept ? "accept" : "decline");
    const res = await respondSharedChallenge(row.id, accept);
    setBusy(null);
    if (res.challenge) upsertRow(res.challenge);
    if (!res.ok) {
      if (res.alreadyHandled && res.challenge) return;
      setError(res.error ?? "Could not respond to that challenge.");
      return;
    }
    if (!accept) {
      showNoticeToast("Challenge invite declined.", "Invite declined");
    }
  }

  async function handleCancelInvite(row: SharedChallengeRecord) {
    if (busy) return;
    setError(null);
    setBusy("cancel");
    const res = await cancelSharedChallenge(row.id);
    setBusy(null);
    if (res.challenge) upsertRow(res.challenge);
    if (!res.ok) {
      setError(res.error ?? "Could not cancel that invite.");
      return;
    }
    if (row.status === "pending") {
      dismissResult(row.id);
      showNoticeToast("Invite cancelled.", "Challenge cancelled");
    }
    closeChallengeHub();
  }

  async function handleForfeit(row: SharedChallengeRecord) {
    if (busy) return;
    setError(null);
    setBusy("forfeit");
    const res = await forfeitSharedChallenge(row.id);
    setBusy(null);
    setForfeitConfirmId(null);
    if (res.challenge) upsertRow(res.challenge);
    if (!res.ok) {
      setError(res.error ?? "Could not end that shared session.");
      return;
    }
    if (res.challenge?.status === "forfeited") {
      showNoticeToast("Session ended early.", "Challenge forfeited");
    }
  }

  function handleRollRandom() {
    if (rolling) return;
    setError(null);
    setRolling(true);
    if (rollTimerRef.current !== null) window.clearTimeout(rollTimerRef.current);
    rollTimerRef.current = window.setTimeout(() => {
      setRolledChallenge(pickRandomChallenge());
      setRolling(false);
      rollTimerRef.current = null;
    }, 700);
  }

  // Floating pill when an active session is minimized.
  const modalChallenge = displayRow;
  const isIncomingInvite =
    modalChallenge?.status === "pending" &&
    Boolean(uid) &&
    modalChallenge.opponent_id === uid;
  const isOutgoingWaiting =
    modalChallenge?.status === "pending" &&
    Boolean(uid) &&
    modalChallenge.creator_id === uid;
  const isActiveView = modalChallenge?.status === "active";
  const isTerminalView =
    modalChallenge !== null && TERMINAL_STATUSES.includes(modalChallenge.status);

  const resultReward = modalChallenge
    ? getFocusRewardForMinutes(modalChallenge.duration_minutes)
    : 0;

  const creationTargetName =
    hubState.targetName ||
    (hubState.targetUserId ? names[hubState.targetUserId] : null) ||
    "Your friend";

  const activeOtherId =
    active && uid ? otherChallengeParticipant(active, uid) : null;
  const activeOtherName =
    (activeOtherId && names[activeOtherId]) ||
    (activeOtherId && activeOtherId === hubState.targetUserId
      ? hubState.targetName
      : null) ||
    "Your friend";

  if (!pairMember) return null;

  return (
    <>
      {!showModal && active && (
        <div className="pointer-events-none fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] right-3 z-[60] flex max-w-[calc(100vw-1.5rem)] items-center gap-1 rounded-full border border-accent/40 bg-card p-1 text-[11px] font-semibold text-slate-100 shadow-glow sm:right-6 md:bottom-6">
          <SharedSessionClockProvider
            endsAt={active.ends_at}
            durationMinutes={active.duration_minutes}
          >
            <SharedSessionPillButton
              otherName={activeOtherName}
              onReopen={handleReopenActiveSession}
            />
          </SharedSessionClockProvider>
          {music.currentTrack && (
            <div
              className="pointer-events-auto flex shrink-0 items-center gap-0.5 border-l border-white/10 pl-1"
              aria-label="Focus music controls"
            >
              <button
                type="button"
                onClick={music.togglePlay}
                aria-label={music.isPlaying ? "Pause focus music" : "Play focus music"}
                title={music.isPlaying ? "Pause music" : "Play music"}
                className="rounded-full px-1.5 py-1 text-[11px] text-accentLight transition hover:bg-white/10 hover:text-white active:scale-95"
              >
                {music.isPlaying ? "❚❚" : "▶"}
              </button>
              <button
                type="button"
                onClick={music.playNext}
                aria-label="Next focus track"
                title="Next track"
                className="rounded-full px-1.5 py-1 text-[11px] text-accentLight transition hover:bg-white/10 hover:text-white active:scale-95"
              >
                ⏭
              </button>
            </div>
          )}
        </div>
      )}

      {showModal && (
        <div
          className="fixed inset-0 z-[85] flex items-center justify-center overflow-y-auto bg-black/75 p-3"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !busy) handleCloseModal();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Shared Challenge Hub"
            className="mf-challenge-modal mf-celebrate-pop my-auto w-full max-w-xl rounded-3xl border border-white/10 bg-[#0f172a] p-4 text-left text-white shadow-2xl sm:p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className="mf-challenge-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-indigo-400/15 text-lg"
                  aria-hidden="true"
                >
                  {isActiveView ? "⏱️" : isTerminalView ? "🏁" : "⚔️"}
                </span>
                <div className="min-w-0">
                  <div className="mf-challenge-heading text-sm font-semibold text-white">
                    {isActiveView
                      ? "Shared Focus Session"
                      : modalChallenge && isTerminalView
                        ? "Session Result"
                        : "Shared Challenge Hub"}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-mute">
                    {modalChallenge
                      ? `with ${otherName}`
                      : `with ${creationTargetName}`}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {isActiveView && <MiniTimerButton compact mode="shared" />}
                <button
                  type="button"
                  onClick={handleCloseModal}
                  disabled={Boolean(busy)}
                  className="shrink-0 rounded-lg p-1.5 text-mute transition hover:bg-white/10 hover:text-white disabled:opacity-50"
                  aria-label={
                    isActiveView ? "Minimize shared session" : "Close challenge hub"
                  }
                  title={isActiveView ? "Minimize (timer keeps running)" : "Close"}
                >
                  ✕
                </button>
              </div>
            </div>

            {error && (
              <div className="mt-3 break-words rounded-xl border border-bad/30 bg-bad/10 px-3 py-2 text-[11px] leading-relaxed text-bad">
                {error}
              </div>
            )}

            {syncError && syncError !== error && (
              <div className="mt-3 break-words rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-[11px] leading-relaxed text-amber-100">
                Shared challenge sync error: {syncError}
              </div>
            )}

            {isIncomingInvite && modalChallenge && (
              <div className="mt-4 space-y-4">
                <div className="rounded-2xl border border-indigo-400/25 bg-indigo-400/10 p-4">
                  <div className="text-xs font-semibold uppercase tracking-wide text-indigo-200">
                    New invite from {otherName}
                  </div>
                  {modalChallenge.title && (
                    <div className="mt-1 text-base font-bold text-white">
                      {modalChallenge.title}
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <span className="rounded-full border border-white/10 bg-surface px-2.5 py-1 text-[11px] font-semibold text-slate-100">
                      {modeLabel(modalChallenge.mode)}
                    </span>
                    <span className="rounded-full border border-white/10 bg-surface px-2.5 py-1 text-[11px] font-semibold tabular-nums text-slate-100">
                      {modalChallenge.duration_minutes} min
                    </span>
                    {modalChallenge.mode === "wager" && (
                      <span className="rounded-full border border-yellow-400/30 bg-yellow-400/10 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-yellow-200">
                        {modalChallenge.stake} coins each · {modalChallenge.stake * 2} pot
                      </span>
                    )}
                  </div>
                  <p className="mt-3 text-[11px] leading-relaxed text-slate-300">
                    {modalChallenge.mode === "wager"
                      ? `Accepting locks ${modalChallenge.stake} coins from each player. Finish together to refund your stake; an early forfeit gives the full ${modalChallenge.stake * 2}-coin pot to the other player.`
                      : "Accept to start a synchronized shared Pomodoro session. No coins are wagered."}
                  </p>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRespondInvite(modalChallenge, false)}
                    disabled={Boolean(busy)}
                    className="btn-secondary !px-4 !py-2 text-xs disabled:opacity-60"
                  >
                    {busy === "decline" ? "Declining…" : "Decline"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRespondInvite(modalChallenge, true)}
                    disabled={Boolean(busy)}
                    className="btn !px-4 !py-2 text-xs disabled:opacity-60"
                  >
                    {busy === "accept" ? "Starting…" : "Accept"}
                  </button>
                </div>
              </div>
            )}

            {isOutgoingWaiting && modalChallenge && (
              <div className="mt-4 space-y-4">
                <div className="rounded-2xl border border-amber-400/25 bg-amber-400/10 p-4">
                  <div className="text-xs font-semibold uppercase tracking-wide text-amber-200">
                    Waiting for {otherName}
                  </div>
                  {modalChallenge.title && (
                    <div className="mt-1 text-base font-bold text-white">
                      {modalChallenge.title}
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <span className="rounded-full border border-white/10 bg-surface px-2.5 py-1 text-[11px] font-semibold text-slate-100">
                      {modeLabel(modalChallenge.mode)}
                    </span>
                    <span className="rounded-full border border-white/10 bg-surface px-2.5 py-1 text-[11px] font-semibold tabular-nums text-slate-100">
                      {modalChallenge.duration_minutes} min
                    </span>
                    {modalChallenge.mode === "wager" && (
                      <span className="rounded-full border border-yellow-400/30 bg-yellow-400/10 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-yellow-200">
                        {modalChallenge.stake} coins each · {modalChallenge.stake * 2} pot
                      </span>
                    )}
                  </div>
                  <p className="mt-3 text-[11px] leading-relaxed text-slate-300">
                    {modalChallenge.mode === "wager"
                      ? "No coins are locked yet. Both stakes are checked and escrowed atomically the moment your friend accepts."
                      : "The synchronized timer starts as soon as your friend accepts."}
                  </p>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => void handleCancelInvite(modalChallenge)}
                    disabled={Boolean(busy)}
                    className="btn-ghost !px-4 !py-2 text-xs hover:!text-bad disabled:opacity-60"
                  >
                    {busy === "cancel" ? "Cancelling…" : "Cancel Invite"}
                  </button>
                </div>
              </div>
            )}

            {isActiveView && modalChallenge && uid && (
              <SharedSessionClockProvider
                endsAt={modalChallenge.ends_at}
                durationMinutes={modalChallenge.duration_minutes}
              >
              <div className="mt-4 space-y-4">
                {modalChallenge.title && (
                  <div className="text-center text-sm font-bold text-white">
                    {modalChallenge.title}
                  </div>
                )}
                <SharedSessionTimerCard
                  durationMinutes={modalChallenge.duration_minutes}
                  mode={modalChallenge.mode}
                  stake={modalChallenge.stake}
                />

                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-2xl border border-white/10 bg-surface/70 p-3">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-mute">
                      You
                    </div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <span className="text-xs font-semibold text-white">You</span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusChipClass(
                          statusLabel(modalChallenge, uid)
                        )}`}
                      >
                        {statusLabel(modalChallenge, uid)}
                      </span>
                    </div>
                  </div>
                  <div className="rounded-2xl border border-white/10 bg-surface/70 p-3">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-mute">
                      Partner
                    </div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <span className="truncate text-xs font-semibold text-white">
                        {otherName}
                      </span>
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusChipClass(
                          statusLabel(modalChallenge, otherId ?? "")
                        )}`}
                      >
                        {statusLabel(modalChallenge, otherId ?? "")}
                      </span>
                    </div>
                  </div>
                </div>

                <SharedSessionExpiredNotice />

                <FocusMusicPanel scope="shared" partnerName={otherName} />

                <SharedCompletionSoundSettings />

                {forfeitConfirmId === modalChallenge.id ? (
                  <div className="rounded-2xl border border-rose-400/35 bg-rose-400/10 p-3.5">
                    <div className="text-xs font-semibold text-rose-100">
                      Stop / Forfeit this session?
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-rose-100/85">
                      {modalChallenge.mode === "wager"
                        ? `This ends the session immediately for both of you. You lose your ${modalChallenge.stake}-coin stake, and ${otherName} wins the full ${modalChallenge.stake * 2}-coin pot.`
                        : `This ends the shared session immediately for both of you. Closing the tab alone will not forfeit.`}
                    </p>
                    <div className="mt-3 flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setForfeitConfirmId(null)}
                        disabled={busy === "forfeit"}
                        className="btn-ghost !px-3 !py-1.5 text-xs disabled:opacity-60"
                      >
                        Keep Focusing
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleForfeit(modalChallenge)}
                        disabled={busy === "forfeit"}
                        className="btn-danger !px-3 !py-1.5 text-xs disabled:opacity-60"
                      >
                        {busy === "forfeit"
                          ? "Ending…"
                          : modalChallenge.mode === "wager"
                            ? "Yes, Forfeit Stake"
                            : "Yes, End Session"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[10px] leading-relaxed text-mute">
                      Closing this view won&apos;t forfeit — the timer runs on the server until it ends.
                    </p>
                    <SharedSessionForfeitButton
                      busy={busy === "forfeit"}
                      onRequest={() => setForfeitConfirmId(modalChallenge.id)}
                    />
                  </div>
                )}
              </div>
              </SharedSessionClockProvider>
            )}

            {isTerminalView && modalChallenge && uid && (
              <div className="mt-4 space-y-4">
                <div
                  className={`rounded-3xl border p-5 text-center ${
                    modalChallenge.status === "completed"
                      ? "border-emerald-400/30 bg-emerald-400/10"
                      : modalChallenge.status === "forfeited"
                        ? modalChallenge.winner_id === uid
                          ? "border-yellow-400/30 bg-yellow-400/10"
                          : "border-rose-400/30 bg-rose-400/10"
                        : "border-white/10 bg-surface/70"
                  }`}
                >
                  <div className="text-5xl leading-none" aria-hidden="true">
                    {modalChallenge.status === "completed"
                      ? "🎉"
                      : modalChallenge.status === "forfeited"
                        ? modalChallenge.winner_id === uid
                          ? "🏆"
                          : "😔"
                        : modalChallenge.status === "declined"
                          ? "🙅"
                          : "🚫"}
                  </div>
                  <div className="mt-2 text-lg font-extrabold text-white">
                    {modalChallenge.status === "completed"
                      ? modalChallenge.mode === "wager"
                        ? "Wager Complete!"
                        : "Friendly Session Complete!"
                      : modalChallenge.status === "forfeited"
                        ? modalChallenge.forfeited_by === uid
                          ? "You Withdrew"
                          : modalChallenge.mode === "wager"
                            ? "You Win!"
                            : "Session Ended Early"
                        : modalChallenge.status === "declined"
                          ? "Invite Declined"
                          : "Invite Cancelled"}
                  </div>
                  {modalChallenge.title && (
                    <div className="mt-1 text-xs font-semibold text-slate-200">
                      {modalChallenge.title}
                    </div>
                  )}
                  <p className="mx-auto mt-2 max-w-sm break-words text-xs leading-relaxed text-slate-200">
                    {modalChallenge.status === "completed"
                      ? modalChallenge.mode === "wager"
                        ? `You both focused for ${modalChallenge.duration_minutes} minutes. Your ${modalChallenge.stake}-coin stake was refunded, plus +${resultReward} coins focus reward.`
                        : `You both focused for ${modalChallenge.duration_minutes} minutes together. +${resultReward} coins focus reward.`
                      : modalChallenge.status === "forfeited"
                        ? modalChallenge.forfeited_by === uid
                          ? modalChallenge.mode === "wager"
                            ? `You ended the session early. Your ${modalChallenge.stake}-coin stake went to ${otherName}, who won the ${modalChallenge.stake * 2}-coin pot.`
                            : "You ended the shared session early."
                          : modalChallenge.mode === "wager"
                            ? `${otherName} withdrew early. You won the full ${modalChallenge.stake * 2}-coin pot!`
                            : `${otherName} ended the shared session early.`
                        : modalChallenge.status === "declined"
                          ? modalChallenge.opponent_id === uid
                            ? `You declined ${otherName}'s invite.`
                            : `${otherName} declined your invite.`
                          : `${otherName} cancelled the invite.`}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                    <span
                      className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold ${statusChipClass(
                        statusLabel(modalChallenge, uid)
                      )}`}
                    >
                      You: {statusLabel(modalChallenge, uid)}
                    </span>
                    <span
                      className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold ${statusChipClass(
                        statusLabel(modalChallenge, otherId ?? "")
                      )}`}
                    >
                      {otherName}: {statusLabel(modalChallenge, otherId ?? "")}
                    </span>
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => handleDoneResult(modalChallenge)}
                    className="btn !px-4 !py-2 text-xs"
                  >
                    Done
                  </button>
                </div>
              </div>
            )}

            {!modalChallenge && (
              <div className="mt-4">
                <div className="flex gap-1 rounded-2xl border border-white/10 bg-surface/70 p-1">
                  {(
                    [
                      { key: "friendly", label: "Friendly" },
                      { key: "wager", label: "Wager" },
                      { key: "random", label: "Random" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => {
                        setActiveTab(tab.key);
                        setError(null);
                      }}
                      className={`min-h-8 flex-1 rounded-xl px-2 py-1.5 text-[11px] font-semibold transition active:scale-[0.98] ${
                        activeTab === tab.key
                          ? "bg-indigo-500/25 text-white shadow-[inset_0_0_0_1px_rgba(129,140,248,0.35)]"
                          : "text-mute hover:text-slate-200"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {!hubState.targetUserId && (
                  <div className="mt-3 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-[11px] leading-relaxed text-amber-100">
                    Open Challenge from your approved friend&apos;s card on the leaderboard to start a new session.
                  </div>
                )}

                {activeTab === "friendly" && (
                  <form
                    className="mt-4 space-y-4"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void handleCreate("friendly", friendlyDuration, "0");
                    }}
                  >
                    <div>
                      <div className="text-xs font-semibold text-slate-100">
                        Shared study duration
                      </div>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-mute">
                        Zero coins wagered. Finish together for normal Pomodoro rewards.
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {DURATION_PRESETS.map((minutes) => (
                          <button
                            key={minutes}
                            type="button"
                            onClick={() => setFriendlyDuration(String(minutes))}
                            className={`min-h-8 rounded-full border px-3 text-xs font-semibold tabular-nums transition active:scale-95 ${
                              parseMinutes(friendlyDuration) === minutes
                                ? "border-indigo-400/50 bg-indigo-400/20 text-indigo-100"
                                : "border-white/10 bg-surface text-slate-200 hover:border-indigo-400/30"
                            }`}
                          >
                            {minutes}m
                          </button>
                        ))}
                      </div>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={240}
                        step={1}
                        value={friendlyDuration}
                        onChange={(event) => {
                          setFriendlyDuration(event.target.value);
                          setError(null);
                        }}
                        className="mt-2 w-full rounded-xl border border-white/10 bg-surface px-3 py-2 text-sm font-semibold tabular-nums text-white outline-none transition focus:border-indigo-400/50"
                        aria-label="Custom friendly duration in minutes"
                      />
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={Boolean(busy) || !hubState.targetUserId}
                        className="btn !px-4 !py-2 text-xs disabled:opacity-60"
                      >
                        {busy === "friendly" ? "Sending…" : `Send Friendly Invite`}
                      </button>
                    </div>
                  </form>
                )}

                {activeTab === "wager" && (
                  <form
                    className="mt-4 space-y-4"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void handleCreate("wager", wagerDuration, wagerStake);
                    }}
                  >
                    <div>
                      <div className="text-xs font-semibold text-slate-100">
                        Shared study duration
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {DURATION_PRESETS.map((minutes) => (
                          <button
                            key={minutes}
                            type="button"
                            onClick={() => setWagerDuration(String(minutes))}
                            className={`min-h-8 rounded-full border px-3 text-xs font-semibold tabular-nums transition active:scale-95 ${
                              parseMinutes(wagerDuration) === minutes
                                ? "border-indigo-400/50 bg-indigo-400/20 text-indigo-100"
                                : "border-white/10 bg-surface text-slate-200 hover:border-indigo-400/30"
                            }`}
                          >
                            {minutes}m
                          </button>
                        ))}
                      </div>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={240}
                        step={1}
                        value={wagerDuration}
                        onChange={(event) => {
                          setWagerDuration(event.target.value);
                          setError(null);
                        }}
                        className="mt-2 w-full rounded-xl border border-white/10 bg-surface px-3 py-2 text-sm font-semibold tabular-nums text-white outline-none transition focus:border-indigo-400/50"
                        aria-label="Custom wager duration in minutes"
                      />
                    </div>

                    <div>
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="text-xs font-semibold text-slate-100">
                          Stake per player
                        </div>
                        <div className="text-[10px] text-mute">
                          Your balance: <span className="font-semibold tabular-nums text-slate-200">{game.points}</span> coins
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {STAKE_PRESETS.map((stake) => (
                          <button
                            key={stake}
                            type="button"
                            onClick={() => setWagerStake(String(stake))}
                            className={`min-h-8 rounded-full border px-3 text-xs font-semibold tabular-nums transition active:scale-95 ${
                              parseStake(wagerStake) === stake
                                ? "border-yellow-400/50 bg-yellow-400/20 text-yellow-100"
                                : "border-white/10 bg-surface text-slate-200 hover:border-yellow-400/30"
                            }`}
                          >
                            {stake}
                          </button>
                        ))}
                      </div>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={1000000}
                        step={1}
                        value={wagerStake}
                        onChange={(event) => {
                          setWagerStake(event.target.value);
                          setError(null);
                        }}
                        className="mt-2 w-full rounded-xl border border-white/10 bg-surface px-3 py-2 text-sm font-semibold tabular-nums text-white outline-none transition focus:border-yellow-400/50"
                        aria-label="Custom wager stake coins"
                      />
                      <div className="mt-2 rounded-xl border border-yellow-400/20 bg-yellow-400/10 px-3 py-2 text-[11px] leading-relaxed text-yellow-100">
                        Pot: <span className="font-bold tabular-nums">{Math.max(0, (parseStake(wagerStake) ?? 0) * 2)}</span> coins.
                        Both stakes are escrowed atomically when your friend accepts. Finish together to refund each
                        stake; an early forfeit gives the full pot to the other player.
                      </div>
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={Boolean(busy) || !hubState.targetUserId}
                        className="btn !px-4 !py-2 text-xs disabled:opacity-60"
                      >
                        {busy === "wager" ? "Sending…" : "Send Wager Invite"}
                      </button>
                    </div>
                  </form>
                )}

                {activeTab === "random" && (
                  <div className="mt-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-slate-100">
                          Random Challenge Generator
                        </div>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-mute">
                          Roll a fresh idea to do together — never the same card twice in a row.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleRollRandom}
                        disabled={rolling}
                        className="btn !px-4 !py-2 text-xs disabled:opacity-60"
                      >
                        <span
                          className={`inline-block ${rolling ? "mf-challenge-spin" : ""}`}
                          aria-hidden="true"
                        >
                          🎲
                        </span>
                        <span>{rolling ? "Rolling…" : "Roll Random Challenge"}</span>
                      </button>
                    </div>

                    {rolling ? (
                      <div className="relative flex min-h-40 items-center justify-center overflow-hidden rounded-2xl border border-indigo-400/25 bg-indigo-400/10 p-4">
                        <div className="mf-challenge-shuffle-deck" aria-hidden="true">
                          <span className="mf-challenge-shuffle-card mf-challenge-shuffle-card-1" />
                          <span className="mf-challenge-shuffle-card mf-challenge-shuffle-card-2" />
                          <span className="mf-challenge-shuffle-card mf-challenge-shuffle-card-3" />
                        </div>
                        <div className="relative text-center">
                          <div className="text-3xl" aria-hidden="true">🎲</div>
                          <div className="mt-2 text-xs font-semibold text-indigo-100">
                            Shuffling challenges…
                          </div>
                        </div>
                      </div>
                    ) : rolledChallenge ? (
                      <div
                        key={rolledChallenge.id}
                        className="mf-challenge-reveal rounded-2xl border border-indigo-400/30 bg-gradient-to-b from-indigo-500/15 to-transparent p-4"
                        aria-live="polite"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[10px] font-semibold uppercase tracking-wide text-indigo-200">
                              Your random challenge
                            </div>
                            <div className="mt-0.5 text-base font-bold text-white">
                              {rolledChallenge.title}
                            </div>
                          </div>
                          <span className="shrink-0 rounded-full border border-white/10 bg-surface px-2.5 py-1 text-[11px] font-semibold tabular-nums text-slate-100">
                            {rolledChallenge.minutes}m
                          </span>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-slate-200">
                          {rolledChallenge.description}
                        </p>
                        <div className="mt-3 flex flex-wrap justify-end gap-2">
                          <button
                            type="button"
                            onClick={handleRollRandom}
                            disabled={rolling}
                            className="btn-ghost !px-3 !py-1.5 text-xs disabled:opacity-60"
                          >
                            Roll Again
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleCreate(
                                "friendly",
                                String(rolledChallenge.minutes),
                                "0",
                                {
                                  title: rolledChallenge.title,
                                  sourceKey: rolledChallenge.id,
                                },
                                "random"
                              )
                            }
                            disabled={Boolean(busy) || !hubState.targetUserId}
                            className="btn !px-3 !py-1.5 text-xs disabled:opacity-60"
                          >
                            {busy === "random" ? "Sending…" : "Start as Friendly"}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-2xl border border-dashed border-white/15 bg-surface/50 px-4 py-8 text-center">
                        <div className="text-3xl" aria-hidden="true">🎲</div>
                        <p className="mt-2 text-xs text-mute">
                          Tap Roll Random Challenge to draw a shared focus mission.
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
