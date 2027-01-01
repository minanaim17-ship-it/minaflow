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
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAuthUser } from "@/lib/useAuthUser";
import {
  getActiveSharedChallenge,
  setActiveSharedChallenge,
  type ActiveSharedChallengeSnapshot,
} from "@/lib/activeSharedChallenge";
import {
  otherChallengeParticipant,
  parseSharedChallengeRow,
} from "@/lib/pairSocial";
import { isPrivatePairEmail } from "@/lib/privatePairConfig";
import {
  fireSharedSessionCompletion,
  installSharedCompletionAudioUnlock,
} from "@/lib/sharedSessionCompletion";
import {
  deleteMusicTrack as deleteMusicTrackRow,
  extractYouTubeMedia,
  fetchMusicTracks,
  fetchYouTubePlaylistTracks,
  fetchYouTubeTitles,
  getYouTubeFallbackTitle,
  insertMusicTracks,
  isPlaylistStorageId,
  parseMusicTrackRow,
  parseStoredYouTubeId,
  sortMusicTracks,
  toYouTubeStorageId,
  type LoopMode,
  type MusicScope,
  type MusicTrack,
} from "@/lib/youtubeMusic";
import {
  createYouTubePlayer,
  type YTPlayerLike,
} from "@/lib/youtubeIframe";

export type PlaybackMode = "solo" | "together";

export type MusicSyncPayload = {
  type: "music_sync";
  isPlaying: boolean;
  youtubeId: string;
  title: string;
  startedAt: number;
  positionSec: number;
  hostId: string;
  fromUserId: string;
  eventId?: string;
  localReceivedAt?: number;
  playlistIndex?: number;
  sequence?: number;
  queueMode?: {
    loop: LoopMode;
    shuffle: boolean;
  };
};

type ImportTracksResult = {
  added: number;
  skipped: number;
  error: string | null;
  fromPlaylists?: boolean;
  playlistCount?: number;
};

type DeleteTrackResult = {
  error: string | null;
};

type FocusMusicContextValue = {
  uid: string | null;
  ownName: string;
  activeShared: ActiveSharedChallengeSnapshot | null;
  partnerName: string;
  sharedTracks: MusicTrack[];
  personalTracks: MusicTrack[];
  loadingShared: boolean;
  loadingPersonal: boolean;
  errorShared: string | null;
  errorPersonal: string | null;
  ensureTracks: (scope: MusicScope) => Promise<void>;
  refreshTracks: (scope: MusicScope) => Promise<void>;
  importTracks: (
    scope: MusicScope,
    rawLinks: string,
    singleTitle?: string
  ) => Promise<ImportTracksResult>;
  deleteTrack: (
    scope: MusicScope,
    track: MusicTrack
  ) => Promise<DeleteTrackResult>;
  activeScope: MusicScope | null;
  currentTrack: MusicTrack | null;
  liveVideoTitle: string | null;
  livePlaylistPosition: { index: number; total: number } | null;
  queue: MusicTrack[];
  isPlaying: boolean;
  getPlaybackProgress: () => { positionSec: number; durationSec: number };
  volume: number;
  shuffle: boolean;
  loopMode: LoopMode;
  playerReady: boolean;
  playerError: string | null;
  needsUserGesture: boolean;
  playbackMode: PlaybackMode;
  sessionId: string | null;
  isListenTogether: boolean;
  playTrack: (track: MusicTrack, scope: MusicScope) => void;
  playTogether: (track: MusicTrack) => void;
  leaveTogether: () => void;
  rejoinTogether: () => void;
  togglePlay: () => void;
  playPrev: () => void;
  playNext: () => void;
  toggleShuffle: () => void;
  cycleLoop: () => void;
  setVolume: (volume: number) => void;
  seekTo: (seconds: number) => void;
  resumeAfterGesture: () => void;
};

const FocusMusicContext = createContext<FocusMusicContextValue | null>(null);
const SYNC_SEEK_THRESHOLD_SEC = 5;
const REMOTE_SYNC_LOCK_MS = 1500;
const SHARED_SESSION_POLL_MS = 60000;
const ACTIVE_SHARED_CLEAR_GRACE_MS = 8000;

function logMusicLifecycle(event: string, detail: Record<string, unknown> = {}) {
  if (typeof window === "undefined") return;
  console.warn("[MusicLifecycle]", {
    event,
    pathname: window.location.pathname,
    ...detail,
  });
}

function sameActiveSharedSnapshot(
  a: ActiveSharedChallengeSnapshot | null,
  b: ActiveSharedChallengeSnapshot | null
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    a.mode === b.mode &&
    a.title === b.title &&
    a.durationMinutes === b.durationMinutes &&
    a.startsAt === b.startsAt &&
    a.endsAt === b.endsAt &&
    a.partnerId === b.partnerId &&
    a.partnerName === b.partnerName &&
    a.partnerStatus === b.partnerStatus &&
    a.ownStatus === b.ownStatus &&
    a.stake === b.stake
  );
}

export const MUSIC_PLAYER_HOST_ID = "mf-persistent-youtube-host";

export const YouTubePlayerHost = memo(function YouTubePlayerHost() {
  return (
    <div
      id={MUSIC_PLAYER_HOST_ID}
      aria-hidden="true"
      style={{
        contain: "strict",
        transform: "translateZ(0)",
        willChange: "transform",
      }}
      className="pointer-events-none fixed bottom-0 right-0 -z-10 h-[68px] w-[120px] overflow-hidden opacity-[0.01]"
    />
  );
});

export function useFocusMusic(): FocusMusicContextValue {
  const context = useContext(FocusMusicContext);
  if (!context) {
    throw new Error("useFocusMusic must be used inside FocusMusicProvider.");
  }
  return context;
}

function normalizeSyncPayload(raw: unknown): MusicSyncPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const payload = raw as Record<string, unknown>;
  if (payload.type !== "music_sync") return null;
  const youtubeId =
    typeof payload.youtubeId === "string" ? payload.youtubeId : "";
  const parsedMedia = parseStoredYouTubeId(youtubeId);
  if (!parsedMedia) return null;

  const startedAt =
    typeof payload.startedAt === "number" && Number.isFinite(payload.startedAt)
      ? payload.startedAt
      : Date.now();
  const positionSec =
    typeof payload.positionSec === "number" &&
    Number.isFinite(payload.positionSec)
      ? Math.max(0, payload.positionSec)
      : 0;
  const playlistIndex =
    parsedMedia.kind === "playlist"
      ? typeof payload.playlistIndex === "number" &&
        Number.isFinite(payload.playlistIndex)
        ? Math.max(0, Math.floor(payload.playlistIndex))
        : 0
      : undefined;
  const sequence =
    typeof payload.sequence === "number" &&
    Number.isFinite(payload.sequence) &&
    payload.sequence >= 0
      ? Math.floor(payload.sequence)
      : undefined;

  const queueModeRaw =
    payload.queueMode && typeof payload.queueMode === "object"
      ? (payload.queueMode as Record<string, unknown>)
      : null;
  let queueMode: MusicSyncPayload["queueMode"];
  if (queueModeRaw) {
    const loopValue = queueModeRaw.loop;
    queueMode = {
      loop:
        loopValue === "all" || loopValue === "one" || loopValue === "off"
          ? loopValue
          : "off",
      shuffle: queueModeRaw.shuffle === true,
    };
  }

  const hostId = typeof payload.hostId === "string" ? payload.hostId : "";
  const fromUserId =
    typeof payload.fromUserId === "string" && payload.fromUserId.trim()
      ? payload.fromUserId.trim()
      : hostId;
  const eventId =
    typeof payload.eventId === "string" && payload.eventId.trim()
      ? payload.eventId.trim()
      : undefined;

  return {
    type: "music_sync",
    isPlaying: payload.isPlaying === true,
    youtubeId,
    title:
      typeof payload.title === "string" && payload.title.trim()
        ? payload.title.trim()
        : getYouTubeFallbackTitle(youtubeId),
    startedAt,
    positionSec,
    hostId,
    fromUserId,
    eventId,
    localReceivedAt: Date.now(),
    playlistIndex,
    sequence,
    queueMode,
  };
}

function buildSyncKey(payload: MusicSyncPayload): string {
  const seq =
    payload.eventId ??
    (payload.sequence != null ? `s:${payload.sequence}` : `t:${payload.startedAt}`);
  return [
    payload.hostId,
    payload.fromUserId,
    seq,
    payload.youtubeId,
    payload.playlistIndex ?? "",
    payload.isPlaying ? "1" : "0",
    Math.round(payload.positionSec * 10),
  ].join("|");
}

function getSyncTargetPosition(payload: MusicSyncPayload): number {
  if (!payload.isPlaying) return Math.max(0, payload.positionSec);
  const receivedAt = payload.localReceivedAt ?? Date.now();
  const elapsed = Math.max(0, (Date.now() - receivedAt) / 1000);
  return Math.max(0, payload.positionSec + elapsed);
}

function FocusMusicProviderInner({ children }: { children: ReactNode }) {
  const auth = useAuthUser();
  const uid = auth.ready ? auth.uid : null;

  const [ownName, setOwnName] = useState("Your friend");
  const [activeShared, setActiveShared] =
    useState<ActiveSharedChallengeSnapshot | null>(() => {
      try {
        return getActiveSharedChallenge();
      } catch {
        return null;
      }
    });

  const [tracksByScope, setTracksByScope] = useState<
    Record<MusicScope, MusicTrack[]>
  >({
    shared: [],
    personal: [],
  });
  const [loadingByScope, setLoadingByScope] = useState<
    Record<MusicScope, boolean>
  >({
    shared: false,
    personal: false,
  });
  const [errorByScope, setErrorByScope] = useState<
    Record<MusicScope, string | null>
  >({
    shared: null,
    personal: null,
  });

  const [activeScope, setActiveScope] = useState<MusicScope | null>(null);
  const [currentTrack, setCurrentTrack] = useState<MusicTrack | null>(null);
  const [liveVideoTitle, setLiveVideoTitle] = useState<string | null>(null);
  const [livePlaylistPosition, setLivePlaylistPosition] = useState<{
    index: number;
    total: number;
  } | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [volume, setVolumeState] = useState(70);
  const [shuffle, setShuffleState] = useState(false);
  const [loopMode, setLoopModeState] = useState<LoopMode>("off");
  const [playerReady, setPlayerReady] = useState(false);
  const [playerError, setPlayerError] = useState<string | null>(null);
  const [needsUserGesture, setNeedsUserGesture] = useState(false);
  const [playbackMode, setPlaybackMode] = useState<PlaybackMode>("solo");

  const uidRef = useRef<string | null>(uid);
  const previousUidRef = useRef<string | null>(uid);
  const ownNameRef = useRef(ownName);
  const lastConfirmedActiveSharedRef =
    useRef<ActiveSharedChallengeSnapshot | null>(activeShared);
  const sessionId = activeShared?.id ?? null;
  const sessionIdRef = useRef<string | null>(sessionId);
  const previousSessionIdRef = useRef<string | null>(null);
  const partnerName = activeShared?.partnerName ?? "";
  const tracksRef = useRef(tracksByScope);
  const loadedRef = useRef<Record<MusicScope, boolean>>({
    shared: false,
    personal: false,
  });
  const loadPromiseRef = useRef<Record<MusicScope, Promise<void> | null>>({
    shared: null,
    personal: null,
  });
  const activeScopeRef = useRef<MusicScope | null>(activeScope);
  const currentTrackRef = useRef<MusicTrack | null>(currentTrack);
  const liveVideoTitleRef = useRef<string | null>(liveVideoTitle);
  const livePlaylistPositionKeyRef = useRef<string | null>(null);
  const queueRef = useRef<MusicTrack[]>([]);
  const isPlayingRef = useRef(isPlaying);
  const positionSecRef = useRef(0);
  const durationSecRef = useRef(0);
  const volumeRef = useRef(volume);
  const shuffleRef = useRef(shuffle);
  const loopModeRef = useRef(loopMode);
  const playbackModeRef = useRef<PlaybackMode>(playbackMode);
  const desiredPlayingRef = useRef(false);
  const pendingSyncRef = useRef<MusicSyncPayload | null>(null);
  const resyncAfterGestureRef = useRef<{
    youtubeId: string;
    title: string;
    positionSec: number;
    playlistIndex?: number;
  } | null>(null);
  const playlistIndexRef = useRef(0);
  const suppressPlaylistBroadcastRef = useRef(false);
  const pendingPlaylistNavRef = useRef(false);
  const playlistNavTimerRef = useRef<number | null>(null);
  const playlistEndTimerRef = useRef<number | null>(null);
  const syncHostIdRef = useRef<string | null>(null);
  const syncSequenceRef = useRef(0);
  const lastSyncKeyRef = useRef<string | null>(null);
  const lastSyncByHostRef = useRef<
    Map<string, { sequence?: number; startedAt: number; eventId?: string }>
  >(new Map());
  const applyingRemoteSyncRef = useRef(false);
  const applyingRemoteSyncTimerRef = useRef<number | null>(null);
  const loadedSourceRef = useRef<string | null>(null);
  const currentLoadedVideoIdRef = useRef<string | null>(null);
  const startVideoInFlightRef = useRef<{
    sourceId: string;
    token: number;
  } | null>(null);
  const startVideoTokenRef = useRef(0);
  const shufflePlayedRef = useRef<Set<string>>(new Set());
  const shuffleHistoryRef = useRef<string[]>([]);
  const handlingEndedRef = useRef(false);

  const playerRef = useRef<YTPlayerLike | null>(null);
  const playerInitPromiseRef = useRef<Promise<YTPlayerLike> | null>(null);
  const autoplayTimerRef = useRef<number | null>(null);
  const onPlayerStateChangeRef = useRef<(state: number) => void>(() => {});
  const onPlayerErrorRef = useRef<(code: number) => void>(() => {});
  const applySyncPayloadRef = useRef<(payload: MusicSyncPayload) => void>(
    () => {}
  );
  const broadcastSyncNowRef = useRef<
    (overrides?: {
      isPlaying?: boolean;
      youtubeId?: string;
      title?: string;
      startedAt?: number;
      positionSec?: number;
      hostId?: string;
      playlistIndex?: number;
    }) => void
  >(() => {});
  const channelRef = useRef<
    ReturnType<ReturnType<typeof supabaseBrowser>["channel"]> | null
  >(null);
  const connectedSessionIdRef = useRef<string | null>(null);

  uidRef.current = uid;
  ownNameRef.current = ownName;
  sessionIdRef.current = sessionId;
  tracksRef.current = tracksByScope;
  activeScopeRef.current = activeScope;
  currentTrackRef.current = currentTrack;
  liveVideoTitleRef.current = liveVideoTitle;
  isPlayingRef.current = isPlaying;
  volumeRef.current = volume;
  shuffleRef.current = shuffle;
  loopModeRef.current = loopMode;
  playbackModeRef.current = playbackMode;

  const queue = useMemo(() => {
    const list = activeScope ? tracksByScope[activeScope] : [];
    if (
      currentTrack &&
      !list.some((track) => track.youtube_id === currentTrack.youtube_id)
    ) {
      return [currentTrack, ...list];
    }
    return list;
  }, [activeScope, tracksByScope, currentTrack]);
  queueRef.current = queue;

  const publishActiveShared = useCallback(
    (next: ActiveSharedChallengeSnapshot | null) => {
      lastConfirmedActiveSharedRef.current = next;
      setActiveShared((prev) =>
        sameActiveSharedSnapshot(prev, next) ? prev : next
      );
      setActiveSharedChallenge(next);
    },
    []
  );

  // Root-owned active shared session discovery. It never depends on the
  // Shared Focus Session modal being mounted, so route changes cannot clear it.
  useEffect(() => {
    if (!auth.ready) return;
    const pairMember = isPrivatePairEmail(auth.email);
    if (!uid || !pairMember) {
      publishActiveShared(null);
      return;
    }

    let stopped = false;
    let loadSeq = 0;
    let pollTimer: number | null = null;
    let reconnectTimer: number | null = null;
    let clearTimer: number | null = null;
    let channel: ReturnType<ReturnType<typeof supabaseBrowser>["channel"]> | null = null;
    let generation = 0;

    const cancelPendingClear = () => {
      if (clearTimer === null) return;
      window.clearTimeout(clearTimer);
      clearTimer = null;
    };

    const loadActiveSession = async () => {
      const seq = ++loadSeq;
      const { data, error } = await supabaseBrowser()
        .from("shared_challenges")
        .select("*")
        .or(`creator_id.eq.${uid},opponent_id.eq.${uid}`)
        .eq("status", "active")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (stopped || seq !== loadSeq) return;
      if (error) {
        cancelPendingClear();
        return;
      }
      const row = parseSharedChallengeRow(data);
      if (!row) {
        if (lastConfirmedActiveSharedRef.current) {
          if (clearTimer === null) {
            clearTimer = window.setTimeout(() => {
              clearTimer = null;
              if (stopped) return;
              publishActiveShared(null);
            }, ACTIVE_SHARED_CLEAR_GRACE_MS);
          }
          return;
        }
        publishActiveShared(null);
        return;
      }
      cancelPendingClear();
      const partnerId = otherChallengeParticipant(row, uid);
      let partnerName = "Your friend";
      try {
        const { data: profileData } = await supabaseBrowser()
          .from("profiles")
          .select("display_name")
          .eq("user_id", partnerId)
          .maybeSingle();
        if (stopped || seq !== loadSeq) return;
        const displayName =
          profileData &&
          typeof (profileData as { display_name?: unknown }).display_name === "string"
            ? String((profileData as { display_name?: unknown }).display_name).trim()
            : "";
        if (displayName) partnerName = displayName;
      } catch {
        // Keep the generic partner fallback.
      }
      if (stopped || seq !== loadSeq) return;
      publishActiveShared({
        id: row.id,
        mode: row.mode,
        title: row.title,
        durationMinutes: row.duration_minutes,
        startsAt: row.started_at,
        endsAt: row.ends_at,
        partnerId,
        partnerName,
        partnerStatus: "Focusing",
        ownStatus: "Focusing",
        stake: row.stake,
      });
    };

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

    const connectRealtime = async () => {
      if (stopped) return;
      const currentGeneration = ++generation;
      try {
        const sb = supabaseBrowser();
        try {
          await sb.realtime.setAuth();
        } catch {
          // Public/RLS read still works and polling remains active.
        }
        if (stopped || currentGeneration !== generation) return;
        teardownChannel();
        const next = sb
          .channel(`shared-focus-session:${uid}:${currentGeneration}`)
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "shared_challenges" },
            () => {
              if (!stopped) void loadActiveSession();
            }
          )
          .subscribe((status) => {
            if (stopped || currentGeneration !== generation) return;
            if (status === "SUBSCRIBED") {
              void loadActiveSession();
              return;
            }
            if (
              status === "CHANNEL_ERROR" ||
              status === "TIMED_OUT" ||
              status === "CLOSED"
            ) {
              teardownChannel();
              if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
              reconnectTimer = window.setTimeout(() => {
                reconnectTimer = null;
                void connectRealtime();
              }, 3000);
            }
          });
        channel = next;
      } catch {
        if (!stopped) {
          reconnectTimer = window.setTimeout(() => {
            reconnectTimer = null;
            void connectRealtime();
          }, 3000);
        }
      }
    };

    void loadActiveSession();
    void connectRealtime();

    const schedulePoll = () => {
      if (stopped || document.hidden) return;
      if (pollTimer !== null) window.clearTimeout(pollTimer);
      pollTimer = window.setTimeout(() => {
        pollTimer = null;
        if (stopped || document.hidden) return;
        void loadActiveSession();
        schedulePoll();
      }, SHARED_SESSION_POLL_MS);
    };
    schedulePoll();

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void loadActiveSession();
        schedulePoll();
      } else if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
        pollTimer = null;
      }
    };
    const onFocus = () => {
      if (document.visibilityState === "visible") void loadActiveSession();
    };
    const onOnline = () => {
      if (document.visibilityState === "visible") {
        void loadActiveSession();
        void connectRealtime();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);

    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      if (pollTimer !== null) window.clearTimeout(pollTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      cancelPendingClear();
      teardownChannel();
    };
  }, [auth.email, auth.ready, publishActiveShared, uid]);

  useEffect(() => {
    if (!uid) {
      setOwnName("Your friend");
      return;
    }
    const fallbackName =
      auth.email && auth.email.includes("@")
        ? auth.email.split("@")[0]
        : "MinaFlow user";
    setOwnName(fallbackName);
    let cancelled = false;
    void (async () => {
      try {
        const { data } = await supabaseBrowser()
          .from("profiles")
          .select("display_name")
          .eq("user_id", uid)
          .maybeSingle();
        if (cancelled) return;
        const displayName =
          data &&
          typeof (data as { display_name?: unknown }).display_name === "string"
            ? String((data as { display_name?: unknown }).display_name).trim()
            : "";
        if (displayName) setOwnName(displayName);
      } catch {
        // Keep the email-based fallback display name.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [uid, auth.email]);

  const loadScopeTracks = useCallback(
    async (scope: MusicScope, force = false): Promise<void> => {
      const userId = uidRef.current;
      if (!userId) return;
      if (!force && loadedRef.current[scope]) return;
      const inFlight = loadPromiseRef.current[scope];
      if (inFlight) return inFlight;

      setLoadingByScope((prev) => ({ ...prev, [scope]: true }));
      const promise = fetchMusicTracks(scope, userId)
        .then(({ tracks, error }) => {
          if (uidRef.current !== userId) return;
          if (error) {
            setErrorByScope((prev) => ({ ...prev, [scope]: error }));
            return;
          }
          const sorted = sortMusicTracks(tracks);
          tracksRef.current = { ...tracksRef.current, [scope]: sorted };
          setTracksByScope((prev) => ({ ...prev, [scope]: sorted }));
          loadedRef.current[scope] = true;
          setErrorByScope((prev) => ({ ...prev, [scope]: null }));
        })
        .catch((error: unknown) => {
          if (uidRef.current !== userId) return;
          setErrorByScope((prev) => ({
            ...prev,
            [scope]:
              error instanceof Error
                ? error.message
                : "Could not load music tracks.",
          }));
        })
        .finally(() => {
          if (loadPromiseRef.current[scope] === promise) {
            loadPromiseRef.current[scope] = null;
          }
          setLoadingByScope((prev) => ({ ...prev, [scope]: false }));
        });

      loadPromiseRef.current[scope] = promise;
      return promise;
    },
    []
  );

  useEffect(() => {
    if (previousUidRef.current === uid) return;
    const loggedOut = Boolean(previousUidRef.current) && !uid;
    previousUidRef.current = uid;
    if (loggedOut) {
      logMusicLifecycle("logout-stop-player", { reason: "auth-logout" });
      clearAutoplayCheck();
      clearPlaylistNavTimer();
      clearPlaylistEndTimer();
      clearApplyingRemoteSync();
      resyncAfterGestureRef.current = null;
      const player = playerRef.current;
      if (player) {
        try {
          player.stopVideo?.();
        } catch {
          // Ignore stop errors while signing out.
        }
        try {
          player.pauseVideo?.();
        } catch {
          // Ignore pause errors while signing out.
        }
      }
      clearLoadedSource();
      startVideoTokenRef.current += 1;
      desiredPlayingRef.current = false;
      isPlayingRef.current = false;
      setIsPlaying(false);
      logMusicLifecycle("logout-reset-track", { reason: "auth-logout" });
      currentTrackRef.current = null;
      setCurrentTrack(null);
      activeScopeRef.current = null;
      setActiveScope(null);
      publishActiveShared(null);
      positionSecRef.current = 0;
      durationSecRef.current = 0;
      playlistIndexRef.current = 0;
      clearLiveVideoTitle();
      clearLivePlaylistPosition();
      setPlayerError(null);
      setNeedsUserGesture(false);
    }
    loadedRef.current = { shared: false, personal: false };
    loadPromiseRef.current = { shared: null, personal: null };
    tracksRef.current = { shared: [], personal: [] };
    setTracksByScope({ shared: [], personal: [] });
    setErrorByScope({ shared: null, personal: null });
    setLoadingByScope({ shared: false, personal: false });
    playbackModeRef.current = "solo";
    setPlaybackMode("solo");
    pendingSyncRef.current = null;
    syncHostIdRef.current = null;
    playlistIndexRef.current = 0;
    suppressPlaylistBroadcastRef.current = false;
    pendingPlaylistNavRef.current = false;
    syncSequenceRef.current = 0;
    lastSyncKeyRef.current = null;
    lastSyncByHostRef.current.clear();
    clearApplyingRemoteSync();
  }, [uid]);

  useEffect(() => {
    const previousSessionId = previousSessionIdRef.current;
    previousSessionIdRef.current = sessionId;
    sessionIdRef.current = sessionId;
    if (previousSessionId && !sessionId) {
      // Never pause playback just because the session snapshot cleared.
      // Music stops only on explicit Pause / Leave Sync / Stop / Logout.
      logMusicLifecycle("shared-session-ended-keep-playing", {
        previousSessionId,
        wasPlaying: desiredPlayingRef.current || isPlayingRef.current,
        playbackMode: playbackModeRef.current,
      });
    }
    const nextMode: PlaybackMode =
      sessionId && uidRef.current
        ? "together"
        : previousSessionId
          ? playbackModeRef.current
          : "solo";
    if (playbackModeRef.current !== nextMode) {
      if (playbackModeRef.current === "together" && nextMode === "solo") {
        logMusicLifecycle("switch-shared-to-solo", {
          reason: "session-changed",
          previousSessionId,
          sessionId,
        });
      }
      playbackModeRef.current = nextMode;
      setPlaybackMode(nextMode);
    }
    pendingSyncRef.current = null;
    syncHostIdRef.current = null;
    playlistIndexRef.current = 0;
    suppressPlaylistBroadcastRef.current = false;
    pendingPlaylistNavRef.current = false;
    syncSequenceRef.current = 0;
    lastSyncKeyRef.current = null;
    lastSyncByHostRef.current.clear();
    clearApplyingRemoteSync();
    if (sessionId && uidRef.current) {
      void loadScopeTracks("shared");
    }
  }, [sessionId, uid, loadScopeTracks]);

  const ensurePlayer = useCallback(async (): Promise<YTPlayerLike> => {
    if (playerRef.current) return playerRef.current;
    if (playerInitPromiseRef.current) return playerInitPromiseRef.current;
    const host = document.getElementById(MUSIC_PLAYER_HOST_ID);
    if (!host) throw new Error("Music player host is not mounted.");

    const promise = (async () => {
      const mount = document.createElement("div");
      mount.setAttribute("data-mf-youtube-player", "true");
      mount.className = "h-full w-full";
      host.replaceChildren(mount);
      try {
        const player = await createYouTubePlayer(mount, {
          onStateChange: (state) => onPlayerStateChangeRef.current(state),
          onError: (code) => onPlayerErrorRef.current(code),
        });
        playerRef.current = player;
        try {
          player.setVolume?.(volumeRef.current);
        } catch {
          // Volume can be applied again once YouTube is ready.
        }
        applyLowBandwidthQuality(player);
        setPlayerReady(true);
        return player;
      } catch (error) {
        try {
          host.replaceChildren();
        } catch {
          // Ignore cleanup errors.
        }
        throw error;
      } finally {
        playerInitPromiseRef.current = null;
      }
    })();

    playerInitPromiseRef.current = promise;
    return promise;
  }, []);

  useEffect(() => {
    return () => {
      if (autoplayTimerRef.current != null) {
        window.clearTimeout(autoplayTimerRef.current);
        autoplayTimerRef.current = null;
      }
      if (playlistNavTimerRef.current != null) {
        window.clearTimeout(playlistNavTimerRef.current);
        playlistNavTimerRef.current = null;
      }
      if (playlistEndTimerRef.current != null) {
        window.clearTimeout(playlistEndTimerRef.current);
        playlistEndTimerRef.current = null;
      }
      clearApplyingRemoteSync();
    };
  }, []);

  useEffect(() => {
    if (!uid) return;
    const sb = supabaseBrowser();

    const applyScopeChange = (
      scope: MusicScope,
      updater: (current: MusicTrack[]) => MusicTrack[]
    ) => {
      if (!loadedRef.current[scope]) return;
      const current = tracksRef.current[scope];
      const updated = updater(current);
      if (updated === current) return;
      const next = sortMusicTracks(updated);
      if (
        next.length === current.length &&
        next.every((track, index) => track === current[index])
      ) {
        return;
      }
      tracksRef.current = { ...tracksRef.current, [scope]: next };
      setTracksByScope((prev) => ({ ...prev, [scope]: next }));
    };

    const upsertScopeTrack = (scope: MusicScope, track: MusicTrack) => {
      applyScopeChange(scope, (current) => {
        const index = current.findIndex((entry) => entry.id === track.id);
        if (index < 0) return [...current, track];
        const previous = current[index];
        if (
          previous.title === track.title &&
          previous.youtube_id === track.youtube_id &&
          previous.added_by === track.added_by &&
          previous.added_by_name === track.added_by_name &&
          previous.is_shared === track.is_shared &&
          previous.sort_order === track.sort_order &&
          previous.created_at === track.created_at
        ) {
          return current;
        }
        const next = current.slice();
        next[index] = track;
        return next;
      });
    };

    const removeScopeTrack = (scope: MusicScope, trackId: string) => {
      applyScopeChange(scope, (current) => {
        const next = current.filter((entry) => entry.id !== trackId);
        return next.length === current.length ? current : next;
      });
    };

    const channel = sb
      .channel(`shared-music-tracks:${uid}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "shared_music_tracks" },
        (payload) => {
          const raw = payload as unknown as {
            eventType?: string;
            new?: Record<string, unknown>;
            old?: Record<string, unknown>;
          };
          const eventType =
            raw.eventType ??
            (raw.new && raw.old
              ? "UPDATE"
              : raw.new
                ? "INSERT"
                : "DELETE");

          if (eventType === "DELETE") {
            const oldId =
              raw.old && typeof raw.old.id === "string" ? raw.old.id : null;
            if (!oldId) return;
            removeScopeTrack("shared", oldId);
            removeScopeTrack("personal", oldId);
            return;
          }

          const track = parseMusicTrackRow(raw.new ?? raw.old);
          if (!track) return;
          const targetScope: MusicScope | null = track.is_shared
            ? "shared"
            : track.added_by === uidRef.current
              ? "personal"
              : null;

          if (eventType === "UPDATE") {
            if (targetScope !== "shared") removeScopeTrack("shared", track.id);
            if (targetScope !== "personal") {
              removeScopeTrack("personal", track.id);
            }
          }
          if (targetScope) upsertScopeTrack(targetScope, track);
        }
      )
      .subscribe();
    return () => {
      logMusicLifecycle("shared-tracks-channel-teardown", { reason: "uid-change-or-unmount" });
      void sb.removeChannel(channel);
    };
  }, [uid]);

  function clearAutoplayCheck() {
    if (autoplayTimerRef.current != null) {
      window.clearTimeout(autoplayTimerRef.current);
      autoplayTimerRef.current = null;
    }
  }

  function clearApplyingRemoteSync() {
    if (applyingRemoteSyncTimerRef.current != null) {
      window.clearTimeout(applyingRemoteSyncTimerRef.current);
      applyingRemoteSyncTimerRef.current = null;
    }
    applyingRemoteSyncRef.current = false;
  }

  function beginApplyingRemoteSync() {
    applyingRemoteSyncRef.current = true;
    if (applyingRemoteSyncTimerRef.current != null) {
      window.clearTimeout(applyingRemoteSyncTimerRef.current);
    }
    applyingRemoteSyncTimerRef.current = window.setTimeout(() => {
      applyingRemoteSyncRef.current = false;
      applyingRemoteSyncTimerRef.current = null;
    }, REMOTE_SYNC_LOCK_MS);
  }

  function scheduleAutoplayCheck() {
    clearAutoplayCheck();
    autoplayTimerRef.current = window.setTimeout(() => {
      autoplayTimerRef.current = null;
      const player = playerRef.current;
      if (!player || !desiredPlayingRef.current) return;
      let state = -1;
      try {
        state = player.getPlayerState?.() ?? -1;
      } catch {
        state = -1;
      }
      if (state !== 1 && state !== 3) {
        isPlayingRef.current = false;
        setIsPlaying(false);
        setNeedsUserGesture(true);
      }
    }, 2600);
  }

  function getCurrentPosition(): number {
    try {
      const player = playerRef.current;
      const time = player?.getCurrentTime?.();
      if (typeof time === "number" && Number.isFinite(time)) return time;
    } catch {
      // Fall back to the last polled position.
    }
    return positionSecRef.current;
  }

  function refreshLiveVideoTitle(player?: YTPlayerLike | null) {
    const active = player ?? playerRef.current;
    if (!active) return;
    try {
      const data = active.getVideoData?.();
      const title =
        data && typeof data.title === "string" ? data.title.trim() : "";
      if (!title || title === liveVideoTitleRef.current) return;
      liveVideoTitleRef.current = title;
      setLiveVideoTitle(title);
    } catch {
      // Keep the last known live title while the player updates.
    }
  }

  function clearLiveVideoTitle() {
    if (liveVideoTitleRef.current === null) return;
    liveVideoTitleRef.current = null;
    setLiveVideoTitle(null);
  }

  function refreshLivePlaylistPosition(player?: YTPlayerLike | null) {
    const active = player ?? playerRef.current;
    const track = currentTrackRef.current;
    if (!active || !track || !isPlaylistStorageId(track.youtube_id)) {
      if (livePlaylistPositionKeyRef.current !== null) {
        livePlaylistPositionKeyRef.current = null;
        setLivePlaylistPosition(null);
      }
      return;
    }
    try {
      const playlist = active.getPlaylist?.();
      const index = active.getPlaylistIndex?.();
      if (
        !Array.isArray(playlist) ||
        !playlist.length ||
        typeof index !== "number" ||
        !Number.isFinite(index) ||
        index < 0
      ) {
        return;
      }
      const next = { index: Math.floor(index), total: playlist.length };
      const key = `${next.index}/${next.total}`;
      if (livePlaylistPositionKeyRef.current === key) return;
      livePlaylistPositionKeyRef.current = key;
      setLivePlaylistPosition(next);
    } catch {
      // Keep the last known playlist position while the player updates.
    }
  }

  function clearLivePlaylistPosition() {
    if (livePlaylistPositionKeyRef.current === null) return;
    livePlaylistPositionKeyRef.current = null;
    setLivePlaylistPosition(null);
  }

  function applyLowBandwidthQuality(player: YTPlayerLike) {
    try {
      player.setPlaybackQuality?.("small");
    } catch {
      // Quality hints are best-effort and may be ignored by the browser.
    }
  }

  function seekPlayerTo(
    player: YTPlayerLike,
    seconds: number,
    reason: string
  ) {
    const target = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    let currentSec: number | undefined;
    let state: number | undefined;
    try {
      const current = player.getCurrentTime?.();
      if (typeof current === "number" && Number.isFinite(current)) {
        currentSec = Math.round(current * 100) / 100;
      }
    } catch {
      // Player may not expose its current time yet.
    }
    try {
      const currentState = player.getPlayerState?.();
      if (typeof currentState === "number") state = currentState;
    } catch {
      // Player may not expose its state yet.
    }
    console.warn("[MusicSync] seekTo", {
      reason,
      targetSec: Math.round(target * 100) / 100,
      currentSec,
      state,
    });
    player.seekTo(target, true);
  }

  function canonicalSourceIdFor(sourceId: string): string {
    const parsed = parseStoredYouTubeId(sourceId);
    return parsed ? toYouTubeStorageId(parsed) : sourceId;
  }

  function markSourceLoaded(sourceId: string) {
    const canonicalSourceId = canonicalSourceIdFor(sourceId);
    loadedSourceRef.current = canonicalSourceId;
    currentLoadedVideoIdRef.current = canonicalSourceId;
  }

  function clearLoadedSource() {
    loadedSourceRef.current = null;
    currentLoadedVideoIdRef.current = null;
    startVideoInFlightRef.current = null;
  }

  function isSameVideoLoadedInPlayer(
    player: YTPlayerLike | null,
    sourceId: string
  ): boolean {
    if (!player) return false;
    const parsedMedia = parseStoredYouTubeId(sourceId);
    if (parsedMedia?.kind !== "video") return false;
    try {
      const videoData = player.getVideoData?.();
      return Boolean(
        videoData?.video_id && videoData.video_id === parsedMedia.id
      );
    } catch {
      return false;
    }
  }

  function resumeLoadedPlayerIfPaused(
    player: YTPlayerLike | null,
    shouldPlay: boolean
  ) {
    if (!player) return;
    try {
      const state = readPlayerState(player);
      if (shouldPlay) {
        if (state !== 1 && state !== 3) {
          player.playVideo();
          scheduleAutoplayCheck();
        }
      } else if (state === 1 || state === 3) {
        logMusicLifecycle("pause-player", {
          reason: "load-guard-expects-paused",
        });
        player.pauseVideo();
      }
    } catch {
      // Keep the loaded source intact; a later state change will recover.
    }
  }

  function loadVideoByIdWithLog(
    player: YTPlayerLike,
    youtubeId: string,
    startSeconds: number,
    reason: string,
    options: { forceReplay?: boolean; shouldPlay?: boolean } = {}
  ): boolean {
    const canonicalSourceId = canonicalSourceIdFor(youtubeId);
    const trackedDuplicate =
      loadedSourceRef.current === canonicalSourceId ||
      currentLoadedVideoIdRef.current === canonicalSourceId;
    const playerDuplicate = isSameVideoLoadedInPlayer(player, youtubeId);
    const playerState = readPlayerState(player);
    const playerPlayingSame =
      playerDuplicate && (playerState === 1 || playerState === 3);
    if (
      (trackedDuplicate || playerDuplicate) &&
      (!options.forceReplay || playerPlayingSame)
    ) {
      console.warn("[MusicSync] blocked duplicate startVideo", {
        youtubeId,
        reason,
        hardGuard: true,
      });
      markSourceLoaded(canonicalSourceId);
      resumeLoadedPlayerIfPaused(player, options.shouldPlay !== false);
      return false;
    }
    const target = Number.isFinite(startSeconds)
      ? Math.max(0, startSeconds)
      : 0;
    console.warn("[MusicSync] loadVideoById", {
      reason,
      youtubeId,
      startSec: Math.round(target * 100) / 100,
    });
    player.loadVideoById(youtubeId, target);
    markSourceLoaded(canonicalSourceId);
    return true;
  }

  function readPlayerCurrentTime(player: YTPlayerLike | null): number | null {
    if (!player) return null;
    try {
      const time = player.getCurrentTime?.();
      if (typeof time === "number" && Number.isFinite(time) && time >= 0) {
        return time;
      }
    } catch {
      // Player may still be initializing.
    }
    return null;
  }

  function readPlayerDuration(player: YTPlayerLike | null): number | null {
    if (!player) return null;
    try {
      const duration = player.getDuration?.();
      if (
        typeof duration === "number" &&
        Number.isFinite(duration) &&
        duration > 0
      ) {
        return duration;
      }
    } catch {
      // Player may still be initializing.
    }
    return null;
  }

  function updatePlaybackRefsFromPlayer(player: YTPlayerLike | null) {
    const time = readPlayerCurrentTime(player);
    if (time != null) positionSecRef.current = time;
    const duration = readPlayerDuration(player);
    if (duration != null) durationSecRef.current = duration;
  }

  function getPlaybackProgress(): { positionSec: number; durationSec: number } {
    updatePlaybackRefsFromPlayer(playerRef.current);
    return {
      positionSec: positionSecRef.current,
      durationSec: durationSecRef.current,
    };
  }

  function readPlayerState(player: YTPlayerLike | null): number {
    if (!player) return -1;
    try {
      const state = player.getPlayerState?.();
      if (typeof state === "number" && Number.isFinite(state)) return state;
    } catch {
      // Player may still be initializing.
    }
    return -1;
  }

  function readPlaylistIndex(player: YTPlayerLike | null, fallback: number): number {
    if (!player) return fallback;
    try {
      const index = player.getPlaylistIndex?.();
      if (typeof index === "number" && Number.isFinite(index) && index >= 0) {
        return Math.floor(index);
      }
    } catch {
      // Keep the last known playlist index.
    }
    return fallback;
  }

  function shouldSeekSyncedTarget(
    player: YTPlayerLike,
    targetSec: number
  ): boolean {
    const current = readPlayerCurrentTime(player);
    if (current == null) return targetSec > SYNC_SEEK_THRESHOLD_SEC;
    return Math.abs(current - targetSec) > SYNC_SEEK_THRESHOLD_SEC;
  }

  function normalizeSourceId(sourceId: string): string {
    return canonicalSourceIdFor(sourceId);
  }

  function isSourceLoadedInPlayer(sourceId: string): boolean {
    const player = playerRef.current;
    if (!player) return false;
    const canonicalSourceId = normalizeSourceId(sourceId);
    if (
      loadedSourceRef.current === canonicalSourceId ||
      currentLoadedVideoIdRef.current === canonicalSourceId
    ) {
      return true;
    }
    if (isSameVideoLoadedInPlayer(player, sourceId)) {
      markSourceLoaded(canonicalSourceId);
      return true;
    }
    return false;
  }

  function nextSyncSequence(): number {
    syncSequenceRef.current += 1;
    return syncSequenceRef.current;
  }

  function isStaleOrDuplicateSync(payload: MusicSyncPayload): boolean {
    const key = buildSyncKey(payload);
    if (lastSyncKeyRef.current === key) return true;
    const hostKey = payload.hostId || payload.fromUserId || "unknown";
    const previous = lastSyncByHostRef.current.get(hostKey);
    if (!previous) return false;
    if (payload.eventId && previous.eventId === payload.eventId) return true;
    if (payload.sequence != null && previous.sequence != null) {
      if (payload.sequence > previous.sequence) return false;
      return payload.startedAt <= previous.startedAt;
    }
    return payload.startedAt <= previous.startedAt;
  }

  function recordAppliedSync(payload: MusicSyncPayload) {
    lastSyncKeyRef.current = buildSyncKey(payload);
    const hostKey = payload.hostId || payload.fromUserId || "unknown";
    lastSyncByHostRef.current.set(hostKey, {
      sequence: payload.sequence ?? lastSyncByHostRef.current.get(hostKey)?.sequence,
      startedAt: payload.startedAt,
      eventId: payload.eventId,
    });
  }

  function clearPlaylistNavTimer() {
    if (playlistNavTimerRef.current != null) {
      window.clearTimeout(playlistNavTimerRef.current);
      playlistNavTimerRef.current = null;
    }
  }

  function clearPlaylistEndTimer() {
    if (playlistEndTimerRef.current != null) {
      window.clearTimeout(playlistEndTimerRef.current);
      playlistEndTimerRef.current = null;
    }
  }

  function applyPlaylistModes(player: YTPlayerLike) {
    try {
      player.setShuffle?.(shuffleRef.current);
    } catch {
      // Shuffle can be re-applied on the next playlist interaction.
    }
    try {
      player.setLoop?.(loopModeRef.current !== "off");
    } catch {
      // Loop can be re-applied on the next playlist interaction.
    }
  }

  function canBroadcastPlaylistAutoAdvance(): boolean {
    const hostId = syncHostIdRef.current;
    return !hostId || hostId === uidRef.current;
  }

  async function startVideo(
    sourceId: string,
    startSeconds: number,
    shouldPlay: boolean,
    options: {
      playlistIndex?: number;
      suppressPlaylistBroadcast?: boolean;
      applyingRemoteSync?: boolean;
      forceReplay?: boolean;
      reason?: string;
    } = {}
  ) {
    const reason = options.reason ?? "startVideo";
    const parsedMedia = parseStoredYouTubeId(sourceId);
    const playlist = parsedMedia?.kind === "playlist" ? parsedMedia : null;
    const canonicalSourceId = canonicalSourceIdFor(sourceId);
    const playlistIndex = playlist
      ? Math.max(0, Math.floor(options.playlistIndex ?? 0))
      : 0;
    const samePlaylistIndex =
      !playlist || playlistIndexRef.current === playlistIndex;
    const existingPlayer = playerRef.current;
    const trackedDuplicate =
      loadedSourceRef.current === canonicalSourceId ||
      currentLoadedVideoIdRef.current === canonicalSourceId;
    const playerDuplicate = isSameVideoLoadedInPlayer(existingPlayer, sourceId);
    const inFlightDuplicate =
      startVideoInFlightRef.current?.sourceId === canonicalSourceId;

    if (
      !options.forceReplay &&
      samePlaylistIndex &&
      (trackedDuplicate || playerDuplicate || inFlightDuplicate)
    ) {
      console.warn("[MusicSync] blocked duplicate startVideo", {
        youtubeId: sourceId,
        reason,
      });
      if (options.applyingRemoteSync) beginApplyingRemoteSync();
      if (trackedDuplicate || playerDuplicate) {
        markSourceLoaded(canonicalSourceId);
        resumeLoadedPlayerIfPaused(existingPlayer, shouldPlay);
      } else if (inFlightDuplicate) {
        desiredPlayingRef.current = shouldPlay;
        isPlayingRef.current = shouldPlay;
        setIsPlaying(shouldPlay);
      }
      return;
    }

    clearAutoplayCheck();
    clearPlaylistNavTimer();
    clearPlaylistEndTimer();
    resyncAfterGestureRef.current = null;
    pendingPlaylistNavRef.current = false;
    const applyingRemote = Boolean(options.applyingRemoteSync);
    if (applyingRemote) beginApplyingRemoteSync();

    if (
      loadedSourceRef.current !== canonicalSourceId &&
      currentLoadedVideoIdRef.current !== canonicalSourceId
    ) {
      clearLiveVideoTitle();
      clearLivePlaylistPosition();
    }
    playlistIndexRef.current = playlistIndex;
    suppressPlaylistBroadcastRef.current = Boolean(
      playlist && options.suppressPlaylistBroadcast
    );
    setPlayerError(null);
    setNeedsUserGesture(false);
    desiredPlayingRef.current = shouldPlay;
    isPlayingRef.current = shouldPlay;
    setIsPlaying(shouldPlay);
    const safeStart = Number.isFinite(startSeconds)
      ? Math.max(0, startSeconds)
      : 0;
    positionSecRef.current = safeStart;
    const requestToken = ++startVideoTokenRef.current;
    startVideoInFlightRef.current = {
      sourceId: canonicalSourceId,
      token: requestToken,
    };

    try {
      const player = await ensurePlayer();
      if (startVideoInFlightRef.current?.token !== requestToken) return;
      if (applyingRemote) beginApplyingRemoteSync();
      try {
        player.setVolume?.(volumeRef.current);
      } catch {
        // Ignore volume failures on a freshly created player.
      }
      if (isSourceLoadedInPlayer(sourceId)) {
        const forceReplay = Boolean(options.forceReplay);
        let playlistIndexChanged = false;
        if (playlist) {
          const currentIndex = readPlaylistIndex(player, playlistIndex);
          playlistIndexChanged = currentIndex !== playlistIndex;
          if (playlistIndexChanged) {
            if (!player.playVideoAt) {
              throw new Error("Playlist navigation is unavailable.");
            }
            player.playVideoAt(playlistIndex);
            if (safeStart > SYNC_SEEK_THRESHOLD_SEC) {
              try {
                seekPlayerTo(player, safeStart, "startVideo-playlist-index");
              } catch {
                // Navigating the playlist already loads from the start.
              }
            }
          } else if (forceReplay) {
            try {
              seekPlayerTo(player, safeStart, "startVideo-replay");
            } catch {
              // Keep the current position if seeking is unavailable.
            }
          } else if (shouldSeekSyncedTarget(player, safeStart)) {
            try {
              seekPlayerTo(
                player,
                safeStart,
                "startVideo-playlist-same-source"
              );
            } catch {
              // Keep the current position if seeking is unavailable.
            }
          }
          applyPlaylistModes(player);
        } else if (forceReplay) {
          try {
            seekPlayerTo(player, safeStart, "startVideo-replay");
          } catch {
            // Keep the current position if seeking is unavailable.
          }
        } else if (shouldSeekSyncedTarget(player, safeStart)) {
          try {
            seekPlayerTo(player, safeStart, "startVideo-same-source");
          } catch {
            // Keep the current position if seeking is unavailable.
          }
        }
        try {
          if (shouldPlay) {
            const state = readPlayerState(player);
            if (playlistIndexChanged || (state !== 1 && state !== 3)) {
              player.playVideo();
            }
            scheduleAutoplayCheck();
          } else {
            logMusicLifecycle("pause-player", {
              reason: "startVideo-same-source-paused",
              startReason: reason,
            });
            player.pauseVideo();
          }
        } catch {
          // Error handling is shared with the load path below.
        }
        return;
      }
      if (playlist) {
        if (!player.loadPlaylist || !player.cuePlaylist) {
          throw new Error("Playlist playback is unavailable.");
        }
        const playlistOptions = {
          list: playlist.id,
          listType: "playlist" as const,
          index: playlistIndex,
          startSeconds: safeStart,
        };
        if (shouldPlay) {
          player.loadPlaylist(playlistOptions);
          applyPlaylistModes(player);
          scheduleAutoplayCheck();
        } else {
          player.cuePlaylist(playlistOptions);
          applyPlaylistModes(player);
          try {
            logMusicLifecycle("pause-player", {
              reason: "startVideo-playlist-cued",
              startReason: reason,
            });
            player.pauseVideo();
          } catch {
            // Cueing is enough; pause is a best effort for remote paused sync.
          }
        }
        markSourceLoaded(canonicalSourceId);
      } else if (shouldPlay) {
        const loaded = loadVideoByIdWithLog(
          player,
          sourceId,
          safeStart,
          reason,
          {
            forceReplay: options.forceReplay,
            shouldPlay,
          }
        );
        if (loaded) scheduleAutoplayCheck();
      } else {
        player.cueVideoById(sourceId, safeStart);
        try {
          logMusicLifecycle("pause-player", {
            reason: "startVideo-video-cued",
            startReason: reason,
          });
          player.pauseVideo();
        } catch {
          // Cueing is enough; pause is a best effort for remote paused sync.
        }
        markSourceLoaded(canonicalSourceId);
      }
    } catch {
      clearApplyingRemoteSync();
      clearLoadedSource();
      suppressPlaylistBroadcastRef.current = false;
      setPlayerReady(false);
      desiredPlayingRef.current = false;
      isPlayingRef.current = false;
      setIsPlaying(false);
      setNeedsUserGesture(true);
      setPlayerError(
        "Couldn't start YouTube playback. Tap Play / Sync & Play to retry."
      );
    } finally {
      if (startVideoInFlightRef.current?.token === requestToken) {
        startVideoInFlightRef.current = null;
      }
    }
  }

  function broadcastEvent(event: string, payload: unknown) {
    const channel = channelRef.current;
    if (!channel) return;
    try {
      void channel
        .send({ type: "broadcast", event, payload })
        .catch(() => undefined);
    } catch {
      // Realtime may still be reconnecting; local playback continues.
    }
  }

  function broadcastSyncNow(
    overrides: Partial<{
      isPlaying: boolean;
      youtubeId: string;
      title: string;
      startedAt: number;
      positionSec: number;
      hostId: string;
      playlistIndex: number;
    }> = {}
  ) {
    if (playbackModeRef.current !== "together" || !sessionIdRef.current) return;
    const track = currentTrackRef.current;
    const youtubeId = overrides.youtubeId ?? track?.youtube_id;
    if (!youtubeId) return;
    const parsedMedia = parseStoredYouTubeId(youtubeId);
    const isPlaylist = parsedMedia?.kind === "playlist";
    const fromUserId = uidRef.current ?? "";
    const hostId = overrides.hostId || fromUserId;
    const startedAt = overrides.startedAt ?? Date.now();
    const sequence = nextSyncSequence();
    const eventId = `${fromUserId || "unknown"}:${sequence}:${startedAt}`;
    const payload: MusicSyncPayload = {
      type: "music_sync",
      isPlaying: overrides.isPlaying ?? isPlayingRef.current,
      youtubeId,
      title:
        overrides.title ??
        track?.title ??
        getYouTubeFallbackTitle(youtubeId),
      startedAt,
      positionSec: overrides.positionSec ?? getCurrentPosition(),
      hostId,
      fromUserId,
      eventId,
      sequence,
      ...(isPlaylist
        ? {
            playlistIndex:
              overrides.playlistIndex ?? playlistIndexRef.current,
          }
        : {}),
      queueMode: {
        loop: loopModeRef.current,
        shuffle: shuffleRef.current,
      },
    };
    syncHostIdRef.current = hostId || uidRef.current;
    broadcastEvent("music_sync", payload);
  }

  function handlePlayerStateChange(state: number) {
    if (state === 3) return;
    const player = playerRef.current;
    if (player) {
      updatePlaybackRefsFromPlayer(player);
      refreshLiveVideoTitle(player);
      refreshLivePlaylistPosition(player);
    }
    if (state === 1) {
      if (!desiredPlayingRef.current) {
        try {
          logMusicLifecycle("pause-player", {
            reason: "desired-paused-while-playing",
            youtubeId: currentTrackRef.current?.youtube_id ?? null,
          });
          playerRef.current?.pauseVideo();
        } catch {
          // Ignore pause errors.
        }
        return;
      }
      clearAutoplayCheck();
      if (playerRef.current) {
        applyLowBandwidthQuality(playerRef.current);
      }
      isPlayingRef.current = true;
      setIsPlaying(true);
      setNeedsUserGesture(false);
      setPlayerError(null);
      pendingSyncRef.current = null;

      const track = currentTrackRef.current;
      const parsedActive = track ? parseStoredYouTubeId(track.youtube_id) : null;
      const isPlaylistActive = parsedActive?.kind === "playlist";
      let playlistAdvanced = false;
      if (isPlaylistActive) {
        try {
          const index = playerRef.current?.getPlaylistIndex?.();
          if (
            typeof index === "number" &&
            Number.isFinite(index) &&
            index >= 0
          ) {
            const nextIndex = Math.floor(index);
            if (nextIndex !== playlistIndexRef.current) {
              playlistIndexRef.current = nextIndex;
              playlistAdvanced = true;
            }
          }
        } catch {
          // Keep the last known playlist index.
        }
      }
      const forcePlaylistBroadcast = Boolean(
        isPlaylistActive && pendingPlaylistNavRef.current
      );
      if (isPlaylistActive) {
        pendingPlaylistNavRef.current = false;
        clearPlaylistNavTimer();
        if (playlistAdvanced) clearPlaylistEndTimer();
      }
      const suppressPlaylistBroadcast =
        suppressPlaylistBroadcastRef.current;
      suppressPlaylistBroadcastRef.current = false;

      const resync = resyncAfterGestureRef.current;
      if (resync) {
        resyncAfterGestureRef.current = null;
        if (!applyingRemoteSyncRef.current) {
          broadcastSyncNow({
            isPlaying: true,
            youtubeId: resync.youtubeId,
            title: resync.title,
            positionSec: resync.positionSec,
            startedAt: Date.now(),
            hostId: uidRef.current ?? "",
            ...(resync.playlistIndex != null
              ? { playlistIndex: resync.playlistIndex }
              : {}),
          });
        }
        return;
      }
      const shouldBroadcastPlaylist =
        isPlaylistActive &&
        !applyingRemoteSyncRef.current &&
        playbackModeRef.current === "together" &&
        (forcePlaylistBroadcast ||
          (!suppressPlaylistBroadcast &&
            playlistAdvanced &&
            canBroadcastPlaylistAutoAdvance()));
      if (shouldBroadcastPlaylist) {
        broadcastSyncNow({
          isPlaying: true,
          positionSec: playlistAdvanced ? getCurrentPosition() : 0,
          startedAt: Date.now(),
          playlistIndex: playlistIndexRef.current,
          hostId: uidRef.current ?? "",
        });
      }
      return;
    }
    if (state === 2) {
      clearAutoplayCheck();
      if (desiredPlayingRef.current) {
        isPlayingRef.current = false;
        setIsPlaying(false);
        setNeedsUserGesture(true);
      } else {
        isPlayingRef.current = false;
        setIsPlaying(false);
      }
      return;
    }
    if (state === 0) {
      if (applyingRemoteSyncRef.current) return;
      clearAutoplayCheck();
      isPlayingRef.current = false;
      setIsPlaying(false);
      if (!handlingEndedRef.current) {
        handlingEndedRef.current = true;
        const track = currentTrackRef.current;
        const parsedActive = track
          ? parseStoredYouTubeId(track.youtube_id)
          : null;
        if (track && parsedActive?.kind === "playlist") {
          schedulePlaylistEndCheck(track.youtube_id);
        } else {
          handleTrackEnded();
        }
        window.setTimeout(() => {
          handlingEndedRef.current = false;
        }, 500);
      }
    }
  }

  function handlePlayerError(code: number) {
    clearApplyingRemoteSync();
    clearAutoplayCheck();
    clearPlaylistNavTimer();
    clearPlaylistEndTimer();
    pendingPlaylistNavRef.current = false;
    suppressPlaylistBroadcastRef.current = false;
    clearLoadedSource();
    startVideoTokenRef.current += 1;
    clearLiveVideoTitle();
    clearLivePlaylistPosition();
    desiredPlayingRef.current = false;
    isPlayingRef.current = false;
    setIsPlaying(false);
    setNeedsUserGesture(true);
    const blocked =
      code === 101 || code === 150 || code === 100 || code === 2 || code === 5;
    setPlayerError(
      blocked
        ? "This YouTube video can't be embedded here or is unavailable. Pick another track or tap Play / Sync & Play to retry."
        : "YouTube playback hit a snag. Tap Play / Sync & Play to retry or pick another track."
    );
  }

  function pickNextTrack(
    list: MusicTrack[],
    current: MusicTrack,
    autoEnded: boolean
  ): MusicTrack | null {
    if (!list.length) return null;
    const loop = loopModeRef.current;

    if (shuffleRef.current) {
      const played = shufflePlayedRef.current;
      played.add(current.id);
      let remaining = list.filter((track) => !played.has(track.id));
      if (!remaining.length) {
        if (autoEnded && loop !== "all") return null;
        played.clear();
        played.add(current.id);
        remaining = list.filter((track) => track.id !== current.id);
        if (!remaining.length) remaining = list;
      }
      const chosen = remaining[Math.floor(Math.random() * remaining.length)];
      played.add(chosen.id);
      shuffleHistoryRef.current.push(current.id);
      return chosen;
    }

    const currentIndex = list.findIndex(
      (track) =>
        track.id === current.id || track.youtube_id === current.youtube_id
    );
    const index = currentIndex >= 0 ? currentIndex : 0;
    let nextIndex = index + 1;
    if (nextIndex >= list.length) {
      if (autoEnded && loop !== "all") return null;
      nextIndex = 0;
    }
    return list[nextIndex] ?? null;
  }

  function startTrack(
    track: MusicTrack,
    options: {
      positionSec?: number;
      broadcast?: boolean;
      playlistIndex?: number;
      forceReplay?: boolean;
      reason?: string;
    } = {}
  ) {
    const start = options.positionSec ?? 0;
    const isPlaylist = isPlaylistStorageId(track.youtube_id);
    const playlistIndex = isPlaylist
      ? Math.max(0, Math.floor(options.playlistIndex ?? 0))
      : 0;
    currentTrackRef.current = track;
    setCurrentTrack(track);
    durationSecRef.current = 0;
    positionSecRef.current = start;
    setPlayerError(null);
    setNeedsUserGesture(false);
    pendingSyncRef.current = null;
    void startVideo(track.youtube_id, start, true, {
      playlistIndex,
      suppressPlaylistBroadcast: Boolean(options.broadcast),
      forceReplay: options.forceReplay,
      reason: options.reason ?? "startTrack",
    });
    if (options.broadcast) {
      broadcastSyncNow({
        isPlaying: true,
        youtubeId: track.youtube_id,
        title: track.title,
        positionSec: start,
        startedAt: Date.now(),
        hostId: uidRef.current ?? "",
        ...(isPlaylist ? { playlistIndex } : {}),
      });
    }
  }

  function schedulePlaylistEndCheck(sourceId: string) {
    clearPlaylistEndTimer();
    const startedIndex = playlistIndexRef.current;
    playlistEndTimerRef.current = window.setTimeout(() => {
      playlistEndTimerRef.current = null;
      if (applyingRemoteSyncRef.current) return;
      const track = currentTrackRef.current;
      if (!track || track.youtube_id !== sourceId) return;
      const player = playerRef.current;
      let state = -1;
      let index = startedIndex;
      try {
        state = player?.getPlayerState?.() ?? -1;
        const playerIndex = player?.getPlaylistIndex?.();
        if (
          typeof playerIndex === "number" &&
          Number.isFinite(playerIndex) &&
          playerIndex >= 0
        ) {
          index = Math.floor(playerIndex);
        }
      } catch {
        // Fall back to the last known index and state.
      }
      const advanced = index !== startedIndex;
      const playing = state === 1 || state === 3;
      const loop = loopModeRef.current;
      if (playing || advanced) {
        playlistIndexRef.current = index;
        desiredPlayingRef.current = true;
        isPlayingRef.current = true;
        setIsPlaying(true);
        setNeedsUserGesture(false);
        if (
          playbackModeRef.current === "together" &&
          canBroadcastPlaylistAutoAdvance() &&
          (advanced || loop !== "off")
        ) {
          broadcastSyncNow({
            isPlaying: true,
            positionSec: playing ? getCurrentPosition() : 0,
            startedAt: Date.now(),
            playlistIndex: index,
            hostId: uidRef.current ?? "",
          });
        }
        return;
      }
      handleTrackEnded();
    }, 400);
  }

  function handleTrackEnded() {
    const track = currentTrackRef.current;
    if (!track) return;
    const list = queueRef.current;
    const loop = loopModeRef.current;
    const together = playbackModeRef.current === "together";
    const parsedMedia = parseStoredYouTubeId(track.youtube_id);

    if (together && !canBroadcastPlaylistAutoAdvance()) {
      desiredPlayingRef.current = false;
      isPlayingRef.current = false;
      setIsPlaying(false);
      pendingSyncRef.current = null;
      return;
    }

    if (parsedMedia?.kind === "playlist") {
      if (loop === "one" || loop === "all") {
        const restartIndex =
          loop === "one" ? playlistIndexRef.current : 0;
        startTrack(track, {
          positionSec: 0,
          playlistIndex: restartIndex,
          broadcast: together,
          forceReplay: true,
          reason: "playlist-loop-replay",
        });
        return;
      }
      const next = pickNextTrack(list, track, true);
      if (next) {
        startTrack(next, {
          broadcast: together,
          forceReplay: true,
          reason: "playlist-auto-next",
        });
        return;
      }
      desiredPlayingRef.current = false;
      isPlayingRef.current = false;
      setIsPlaying(false);
      if (together) {
        broadcastSyncNow({
          isPlaying: false,
          youtubeId: track.youtube_id,
          title: track.title,
          positionSec: durationSecRef.current || positionSecRef.current,
          startedAt: Date.now(),
          playlistIndex: playlistIndexRef.current,
        });
      }
      return;
    }

    if (loop === "one") {
      desiredPlayingRef.current = true;
      isPlayingRef.current = true;
      setIsPlaying(true);
      positionSecRef.current = 0;
      setNeedsUserGesture(false);
      setPlayerError(null);
      pendingSyncRef.current = null;
      const player = playerRef.current;
      try {
        if (player) {
          seekPlayerTo(player, 0, "track-ended-loop-one");
          player.playVideo();
        } else {
          void startVideo(track.youtube_id, 0, true, {
            forceReplay: true,
            reason: "loop-one-replay",
          });
        }
      } catch {
        void startVideo(track.youtube_id, 0, true, {
          forceReplay: true,
          reason: "loop-one-replay-fallback",
        });
      }
      if (together) {
        broadcastSyncNow({
          isPlaying: true,
          youtubeId: track.youtube_id,
          title: track.title,
          positionSec: 0,
          startedAt: Date.now(),
        });
      }
      return;
    }

    const next = pickNextTrack(list, track, true);
    if (next) {
      startTrack(next, {
        broadcast: together,
        forceReplay: true,
        reason: "auto-next",
      });
      return;
    }

    desiredPlayingRef.current = false;
    isPlayingRef.current = false;
    setIsPlaying(false);
    if (together) {
      broadcastSyncNow({
        isPlaying: false,
        youtubeId: track.youtube_id,
        title: track.title,
        positionSec: durationSecRef.current || positionSecRef.current,
        startedAt: Date.now(),
      });
    }
  }

  function applySyncPayload(payload: MusicSyncPayload) {
    if (!sessionIdRef.current) return;
    if (playbackModeRef.current !== "together") return;
    if (
      payload.fromUserId
        ? payload.fromUserId === uidRef.current
        : payload.hostId === uidRef.current
    ) {
      return;
    }
    if (isStaleOrDuplicateSync(payload)) return;
    recordAppliedSync(payload);
    beginApplyingRemoteSync();

    let queueModeChanged = false;
    if (payload.queueMode) {
      const nextLoop = payload.queueMode.loop;
      if (loopModeRef.current !== nextLoop) {
        loopModeRef.current = nextLoop;
        setLoopModeState(nextLoop);
        queueModeChanged = true;
      }
      const nextShuffle = payload.queueMode.shuffle;
      if (shuffleRef.current !== nextShuffle) {
        shuffleRef.current = nextShuffle;
        setShuffleState(nextShuffle);
        queueModeChanged = true;
      }
    }

    playbackModeRef.current = "together";
    setPlaybackMode("together");

    const existing = tracksRef.current.shared.find(
      (track) => track.youtube_id === payload.youtubeId
    );
    const track: MusicTrack = existing ?? {
      id: `remote:${payload.youtubeId}`,
      title: payload.title || getYouTubeFallbackTitle(payload.youtubeId),
      youtube_id: payload.youtubeId,
      added_by: null,
      added_by_name: null,
      is_shared: true,
      sort_order: -1,
      created_at: new Date(0).toISOString(),
    };

    activeScopeRef.current = "shared";
    setActiveScope("shared");
    currentTrackRef.current = track;
    setCurrentTrack(track);

    const target = getSyncTargetPosition(payload);
    const playlistIndex = Math.max(
      0,
      Math.floor(payload.playlistIndex ?? 0)
    );
    const parsedMedia = parseStoredYouTubeId(payload.youtubeId);
    const isPlaylist = parsedMedia?.kind === "playlist";
    const player = playerRef.current;
    const sameSourceLoaded = Boolean(
      player && isSourceLoadedInPlayer(payload.youtubeId)
    );

    syncHostIdRef.current = payload.hostId || syncHostIdRef.current;
    desiredPlayingRef.current = payload.isPlaying;
    isPlayingRef.current = payload.isPlaying;
    setIsPlaying(payload.isPlaying);
    setPlayerError(null);
    setNeedsUserGesture(false);
    pendingSyncRef.current = payload.isPlaying ? payload : null;
    if (!sameSourceLoaded) {
      durationSecRef.current = 0;
    }
    positionSecRef.current = target;

    if (sameSourceLoaded && player) {
      clearAutoplayCheck();
      clearPlaylistNavTimer();
      clearPlaylistEndTimer();
      pendingPlaylistNavRef.current = false;
      resyncAfterGestureRef.current = null;
      playlistIndexRef.current = playlistIndex;
      suppressPlaylistBroadcastRef.current = Boolean(isPlaylist);
      applyLowBandwidthQuality(player);

      if (isPlaylist) {
        const currentIndex = readPlaylistIndex(player, playlistIndex);
        const indexChanged = currentIndex !== playlistIndex;
        if (indexChanged && player.playVideoAt) {
          try {
            player.playVideoAt(playlistIndex);
          } catch {
            // Keep the current playlist item rather than reloading the list.
          }
        }
        const shouldSeek = indexChanged
          ? target > SYNC_SEEK_THRESHOLD_SEC
          : shouldSeekSyncedTarget(player, target);
        if (shouldSeek) {
          try {
            seekPlayerTo(player, target, "remote-sync-playlist");
          } catch {
            // Seeking is best effort; keep uninterrupted playback.
          }
        }
        if (indexChanged || queueModeChanged) {
          applyPlaylistModes(player);
        }
        if (payload.isPlaying) {
          const state = readPlayerState(player);
          if (indexChanged || (state !== 1 && state !== 3)) {
            try {
              player.playVideo();
            } catch {
              // Ignore playback errors; the state handler will recover.
            }
            scheduleAutoplayCheck();
          }
        } else {
          try {
            logMusicLifecycle("pause-player", {
              reason: "remote-sync-playlist-paused",
              youtubeId: payload.youtubeId,
            });
            player.pauseVideo();
          } catch {
            // Ignore pause errors.
          }
        }
        return;
      }

      if (shouldSeekSyncedTarget(player, target)) {
        try {
          seekPlayerTo(player, target, "remote-sync-same-source");
        } catch {
          // Seeking is best effort; keep uninterrupted playback.
        }
      }
      if (payload.isPlaying) {
        const state = readPlayerState(player);
        if (state !== 1 && state !== 3) {
          try {
            player.playVideo();
          } catch {
            // Ignore playback errors; the state handler will recover.
          }
          scheduleAutoplayCheck();
        }
      } else {
        try {
          logMusicLifecycle("pause-player", {
            reason: "remote-sync-paused",
            youtubeId: payload.youtubeId,
          });
          player.pauseVideo();
        } catch {
          // Ignore pause errors.
        }
      }
      return;
    }

    playlistIndexRef.current = playlistIndex;
    void startVideo(payload.youtubeId, target, payload.isPlaying, {
      playlistIndex,
      suppressPlaylistBroadcast: true,
      applyingRemoteSync: true,
      reason: "remote-sync",
    });
  }

  function playTrack(track: MusicTrack, scope: MusicScope) {
    if (playbackModeRef.current === "together") {
      logMusicLifecycle("switch-shared-to-solo", {
        reason: "play-solo",
        scope,
      });
    }
    playbackModeRef.current = "solo";
    setPlaybackMode("solo");
    pendingSyncRef.current = null;
    syncHostIdRef.current = null;
    activeScopeRef.current = scope;
    setActiveScope(scope);
    shuffleHistoryRef.current = [];
    shufflePlayedRef.current = new Set([track.id]);
    startTrack(track);
  }

  function playTogether(track: MusicTrack) {
    if (!sessionIdRef.current || !uidRef.current) return;
    playbackModeRef.current = "together";
    setPlaybackMode("together");
    pendingSyncRef.current = null;
    activeScopeRef.current = "shared";
    setActiveScope("shared");
    startTrack(track, { broadcast: true });
  }

  function leaveTogether() {
    logMusicLifecycle("leave-sync-to-solo", { reason: "user-leave-sync" });
    playbackModeRef.current = "solo";
    setPlaybackMode("solo");
    pendingSyncRef.current = null;
    syncHostIdRef.current = null;
    suppressPlaylistBroadcastRef.current = false;
    pendingPlaylistNavRef.current = false;
  }

  function rejoinTogether() {
    if (!sessionIdRef.current || !uidRef.current) return;
    playbackModeRef.current = "together";
    setPlaybackMode("together");
    pendingSyncRef.current = null;
    syncHostIdRef.current = null;
    suppressPlaylistBroadcastRef.current = false;
    pendingPlaylistNavRef.current = false;
    broadcastEvent("music_resync_request", {
      type: "music_resync_request",
      fromUserId: uidRef.current,
    });
  }

  function togglePlay() {
    const track = currentTrackRef.current;
    if (!track) return;
    if (playerError || needsUserGesture) {
      resumeAfterGesture();
      return;
    }
    const player = playerRef.current;
    const together = playbackModeRef.current === "together";

    if (!player) {
      const start = positionSecRef.current;
      pendingSyncRef.current = null;
      void startVideo(track.youtube_id, start, true, {
        playlistIndex: playlistIndexRef.current,
        reason: "togglePlay-init",
      });
      if (together) {
        broadcastSyncNow({
          isPlaying: true,
          positionSec: start,
          startedAt: Date.now(),
        });
      }
      return;
    }

    if (isPlayingRef.current) {
      const pos = getCurrentPosition();
      desiredPlayingRef.current = false;
      isPlayingRef.current = false;
      setIsPlaying(false);
      positionSecRef.current = pos;
      try {
        logMusicLifecycle("pause-player", {
          reason: "user-toggle-play",
          youtubeId: track.youtube_id,
        });
        player.pauseVideo();
      } catch {
        // Ignore pause failures; UI state already reflects intent.
      }
      if (together) {
        broadcastSyncNow({
          isPlaying: false,
          positionSec: pos,
          startedAt: Date.now(),
        });
      }
      return;
    }

    const pos = positionSecRef.current;
    desiredPlayingRef.current = true;
    isPlayingRef.current = true;
    setIsPlaying(true);
    setNeedsUserGesture(false);
    setPlayerError(null);
    pendingSyncRef.current = null;
    try {
      if (shouldSeekSyncedTarget(player, pos)) {
        seekPlayerTo(player, pos, "togglePlay-resume");
      }
      player.playVideo();
      scheduleAutoplayCheck();
    } catch {
      void startVideo(track.youtube_id, pos, true, {
        playlistIndex: playlistIndexRef.current,
        reason: "togglePlay-fallback",
      });
    }
    if (together) {
      broadcastSyncNow({
        isPlaying: true,
        positionSec: pos,
        startedAt: Date.now(),
      });
    }
  }

  function schedulePlaylistNavFallback() {
    clearPlaylistNavTimer();
    playlistNavTimerRef.current = window.setTimeout(() => {
      playlistNavTimerRef.current = null;
      if (!pendingPlaylistNavRef.current) return;
      pendingPlaylistNavRef.current = false;
      const track = currentTrackRef.current;
      if (!track || !isPlaylistStorageId(track.youtube_id)) return;
      const player = playerRef.current;
      if (!player) return;
      let state = -1;
      let index = playlistIndexRef.current;
      try {
        state = player.getPlayerState?.() ?? -1;
        const playerIndex = player.getPlaylistIndex?.();
        if (
          typeof playerIndex === "number" &&
          Number.isFinite(playerIndex) &&
          playerIndex >= 0
        ) {
          index = Math.floor(playerIndex);
        }
      } catch {
        // Fall back to the last known index and state.
      }
      if (state === 0) {
        desiredPlayingRef.current = false;
        isPlayingRef.current = false;
        setIsPlaying(false);
        return;
      }
      playlistIndexRef.current = index;
      const playing = state === 1 || state === 3;
      if (playing) {
        desiredPlayingRef.current = true;
        isPlayingRef.current = true;
        setIsPlaying(true);
      } else if (state === 2 || state === 5) {
        desiredPlayingRef.current = false;
        isPlayingRef.current = false;
        setIsPlaying(false);
      }
      if (
        playbackModeRef.current === "together" &&
        canBroadcastPlaylistAutoAdvance()
      ) {
        broadcastSyncNow({
          isPlaying: playing,
          positionSec: getCurrentPosition(),
          startedAt: Date.now(),
          playlistIndex: index,
          hostId: uidRef.current ?? "",
        });
      }
    }, 500);
  }

  function navigatePlaylist(direction: "next" | "previous"): boolean {
    const track = currentTrackRef.current;
    if (!track || !isPlaylistStorageId(track.youtube_id)) return false;
    const player = playerRef.current;
    if (!player) {
      const nextIndex =
        direction === "next"
          ? playlistIndexRef.current + 1
          : Math.max(0, playlistIndexRef.current - 1);
      startTrack(track, {
        positionSec: 0,
        playlistIndex: nextIndex,
        broadcast: playbackModeRef.current === "together",
      });
      return true;
    }
    desiredPlayingRef.current = true;
    isPlayingRef.current = true;
    setIsPlaying(true);
    setNeedsUserGesture(false);
    setPlayerError(null);
    pendingPlaylistNavRef.current = true;
    try {
      if (direction === "next") {
        if (!player.nextVideo) throw new Error("Next video unavailable.");
        player.nextVideo();
      } else {
        if (!player.previousVideo) {
          throw new Error("Previous video unavailable.");
        }
        player.previousVideo();
      }
      scheduleAutoplayCheck();
      schedulePlaylistNavFallback();
    } catch {
      pendingPlaylistNavRef.current = false;
      clearPlaylistNavTimer();
      const nextIndex =
        direction === "next"
          ? playlistIndexRef.current + 1
          : Math.max(0, playlistIndexRef.current - 1);
      startTrack(track, {
        positionSec: 0,
        playlistIndex: nextIndex,
        broadcast: playbackModeRef.current === "together",
      });
    }
    return true;
  }

  function playNext() {
    if (navigatePlaylist("next")) return;
    const track = currentTrackRef.current;
    const list = queueRef.current;
    if (!track || !list.length) return;
    const next = pickNextTrack(list, track, false);
    if (!next) return;
    startTrack(next, {
      broadcast: playbackModeRef.current === "together",
    });
  }

  function playPrev() {
    if (navigatePlaylist("previous")) return;
    const track = currentTrackRef.current;
    const list = queueRef.current;
    if (!track || !list.length) return;

    let previous: MusicTrack | null = null;
    if (shuffleRef.current) {
      const history = shuffleHistoryRef.current;
      while (history.length) {
        const previousId = history.pop();
        if (!previousId) continue;
        const found = list.find((entry) => entry.id === previousId);
        if (found) {
          previous = found;
          break;
        }
      }
    }
    if (!previous) {
      const currentIndex = list.findIndex(
        (entry) =>
          entry.id === track.id || entry.youtube_id === track.youtube_id
      );
      const previousIndex =
        currentIndex <= 0 ? list.length - 1 : currentIndex - 1;
      previous = list[previousIndex] ?? list[0] ?? null;
    }
    if (!previous) return;
    startTrack(previous, {
      broadcast: playbackModeRef.current === "together",
    });
  }

  function toggleShuffle() {
    const next = !shuffleRef.current;
    shuffleRef.current = next;
    setShuffleState(next);
    const current = currentTrackRef.current;
    if (current && isPlaylistStorageId(current.youtube_id)) {
      try {
        playerRef.current?.setShuffle?.(next);
      } catch {
        // Native shuffle can be re-applied on the next playlist load.
      }
    }
    shuffleHistoryRef.current = [];
    shufflePlayedRef.current = new Set(current ? [current.id] : []);
    if (playbackModeRef.current === "together") {
      broadcastSyncNow({});
    }
  }

  function cycleLoop() {
    const order: LoopMode[] = ["off", "all", "one"];
    const currentIndex = order.indexOf(loopModeRef.current);
    const next = order[(currentIndex + 1) % order.length];
    loopModeRef.current = next;
    setLoopModeState(next);
    const current = currentTrackRef.current;
    if (current && isPlaylistStorageId(current.youtube_id)) {
      try {
        playerRef.current?.setLoop?.(next !== "off");
      } catch {
        // Native loop can be re-applied on the next playlist load.
      }
    }
    if (playbackModeRef.current === "together") {
      broadcastSyncNow({});
    }
  }

  function setVolume(nextVolume: number) {
    const clamped = Math.max(0, Math.min(100, Math.round(nextVolume)));
    volumeRef.current = clamped;
    setVolumeState(clamped);
    try {
      playerRef.current?.setVolume?.(clamped);
    } catch {
      // Volume can be re-applied on the next player interaction.
    }
  }

  function seekTo(seconds: number) {
    const track = currentTrackRef.current;
    if (!track) return;
    const duration =
      readPlayerDuration(playerRef.current) ?? durationSecRef.current;
    const target = Math.max(
      0,
      duration > 0 ? Math.min(seconds, duration) : seconds
    );
    positionSecRef.current = target;
    const player = playerRef.current;
    if (player) {
      try {
        seekPlayerTo(player, target, "seekTo");
      } catch {
        // If the player is not ready yet, store the requested position.
      }
    }
    if (playbackModeRef.current === "together") {
      broadcastSyncNow({
        isPlaying: isPlayingRef.current,
        positionSec: target,
        startedAt: Date.now(),
      });
    }
  }

  function resumeAfterGesture() {
    const pending = pendingSyncRef.current;
    const track = currentTrackRef.current;
    const youtubeId = pending?.youtubeId ?? track?.youtube_id;
    if (!youtubeId) return;
    clearApplyingRemoteSync();
    const parsedMedia = parseStoredYouTubeId(youtubeId);
    const playlistIndex =
      parsedMedia?.kind === "playlist"
        ? Math.max(0, Math.floor(pending?.playlistIndex ?? playlistIndexRef.current))
        : 0;
    let target = positionSecRef.current;
    if (pending) {
      target = getSyncTargetPosition(pending);
    }
    desiredPlayingRef.current = true;
    isPlayingRef.current = true;
    setIsPlaying(true);
    setNeedsUserGesture(false);
    setPlayerError(null);
    positionSecRef.current = target;
    playlistIndexRef.current = playlistIndex;
    const syncTitle =
      pending?.title ??
      track?.title ??
      getYouTubeFallbackTitle(youtubeId);
    resyncAfterGestureRef.current =
      playbackModeRef.current === "together"
        ? {
            youtubeId,
            title: syncTitle,
            positionSec: target,
            ...(parsedMedia?.kind === "playlist" ? { playlistIndex } : {}),
          }
        : null;

    void (async () => {
      try {
        const player = await ensurePlayer();
        try {
          player.setVolume?.(volumeRef.current);
        } catch {
          // Ignore volume errors.
        }
        applyLowBandwidthQuality(player);
        const canonicalSourceId = canonicalSourceIdFor(youtubeId);
        if (isSourceLoadedInPlayer(youtubeId)) {
          let playlistIndexChanged = false;
          if (parsedMedia?.kind === "playlist") {
            const currentIndex = readPlaylistIndex(player, playlistIndex);
            playlistIndexChanged = currentIndex !== playlistIndex;
            if (playlistIndexChanged && player.playVideoAt) {
              try {
                player.playVideoAt(playlistIndex);
              } catch {
                // Keep the current playlist item rather than reloading the list.
              }
            }
            const shouldSeek = playlistIndexChanged
              ? target > SYNC_SEEK_THRESHOLD_SEC
              : shouldSeekSyncedTarget(player, target);
            if (shouldSeek) {
              try {
                seekPlayerTo(player, target, "resume-after-gesture-playlist");
              } catch {
                // Keep uninterrupted playback if seeking fails.
              }
            }
            applyPlaylistModes(player);
          } else if (shouldSeekSyncedTarget(player, target)) {
            try {
              seekPlayerTo(player, target, "resume-after-gesture");
            } catch {
              // Keep uninterrupted playback if seeking fails.
            }
          }
          const state = readPlayerState(player);
          if (
            playlistIndexChanged ||
            (state !== 1 && state !== 3)
          ) {
            player.playVideo();
          }
          scheduleAutoplayCheck();
          return;
        }
        if (parsedMedia?.kind === "playlist") {
          if (!player.loadPlaylist) {
            throw new Error("Playlist playback is unavailable.");
          }
          player.loadPlaylist({
            list: parsedMedia.id,
            listType: "playlist",
            index: playlistIndex,
            startSeconds: target,
          });
          applyPlaylistModes(player);
          markSourceLoaded(canonicalSourceId);
        } else {
          const loaded = loadVideoByIdWithLog(
            player,
            youtubeId,
            target,
            "resumeAfterGesture",
            { shouldPlay: true }
          );
          if (!loaded) {
            scheduleAutoplayCheck();
            return;
          }
        }
        player.playVideo();
        scheduleAutoplayCheck();
      } catch {
        clearApplyingRemoteSync();
        resyncAfterGestureRef.current = null;
        desiredPlayingRef.current = false;
        isPlayingRef.current = false;
        setIsPlaying(false);
        setNeedsUserGesture(true);
        setPlayerError(
          "Couldn't start YouTube playback. Check your connection and try again."
        );
      }
    })();
  }

  async function ensureTracks(scope: MusicScope) {
    if (!uidRef.current) return;
    if (!loadedRef.current[scope]) {
      await loadScopeTracks(scope);
    }
  }

  async function refreshTracks(scope: MusicScope): Promise<void> {
    if (!uidRef.current) return;
    await loadScopeTracks(scope, true);
  }

  async function importTracks(
    scope: MusicScope,
    rawLinks: string,
    singleTitle?: string
  ): Promise<ImportTracksResult> {
    const userId = uidRef.current;
    if (!userId) {
      return { added: 0, skipped: 0, error: "Sign in to save tracks." };
    }
    if (!loadedRef.current[scope]) {
      await loadScopeTracks(scope);
    }
    const parsedMedia = extractYouTubeMedia(rawLinks);
    if (!parsedMedia.length) {
      return {
        added: 0,
        skipped: 0,
        error: "No valid YouTube links found.",
      };
    }

    const existing = tracksRef.current[scope];
    const existingIds = new Set(existing.map((track) => track.youtube_id));
    const batchSeen = new Set<string>();
    const entries: { youtube_id: string; title: string }[] = [];
    const pendingSingleSources: string[] = [];
    let skipped = 0;
    let fromPlaylists = false;
    let playlistCount = 0;

    for (const media of parsedMedia) {
      if (media.kind === "playlist") {
        const { playlist, error: playlistError } =
          await fetchYouTubePlaylistTracks(media.id);
        if (playlistError || !playlist) {
          return {
            added: 0,
            skipped,
            error:
              playlistError ||
              "Could not load the videos in that YouTube playlist.",
          };
        }
        if (!playlist.tracks.length) {
          return {
            added: 0,
            skipped,
            error: "That YouTube playlist has no playable videos.",
          };
        }
        fromPlaylists = true;
        playlistCount += 1;
        for (const playlistTrack of playlist.tracks) {
          const videoId = playlistTrack.youtubeId;
          if (existingIds.has(videoId) || batchSeen.has(videoId)) {
            skipped += 1;
            continue;
          }
          batchSeen.add(videoId);
          entries.push({
            youtube_id: videoId,
            title:
              playlistTrack.title.trim() ||
              getYouTubeFallbackTitle(videoId),
          });
        }
        continue;
      }

      const sourceId = media.id;
      if (existingIds.has(sourceId) || batchSeen.has(sourceId)) {
        skipped += 1;
        continue;
      }
      batchSeen.add(sourceId);
      entries.push({ youtube_id: sourceId, title: "" });
      pendingSingleSources.push(sourceId);
    }

    if (!entries.length) {
      return {
        added: 0,
        skipped,
        error: null,
        fromPlaylists,
        playlistCount,
      };
    }

    const trimmedTitle = (singleTitle ?? "").trim();
    if (!fromPlaylists && entries.length === 1 && trimmedTitle) {
      entries[0].title = trimmedTitle;
    } else if (pendingSingleSources.length) {
      const titles = await fetchYouTubeTitles(pendingSingleSources);
      for (const entry of entries) {
        if (!entry.title) {
          entry.title =
            (titles[entry.youtube_id] ?? "").trim() ||
            getYouTubeFallbackTitle(entry.youtube_id);
        }
      }
    }

    const nextSortOrder =
      existing.reduce(
        (max, track) => Math.max(max, track.sort_order),
        -1
      ) + 1;

    const { tracks: inserted, error } = await insertMusicTracks(
      scope,
      userId,
      ownNameRef.current,
      entries,
      nextSortOrder
    );
    if (error) {
      return {
        added: 0,
        skipped,
        error,
        fromPlaylists,
        playlistCount,
      };
    }

    if (inserted.length) {
      const insertedIds = new Set(inserted.map((track) => track.id));
      const current = tracksRef.current[scope];
      const next = sortMusicTracks([
        ...current.filter((track) => !insertedIds.has(track.id)),
        ...inserted,
      ]);
      tracksRef.current = { ...tracksRef.current, [scope]: next };
      setTracksByScope((prev) => ({ ...prev, [scope]: next }));
      loadedRef.current[scope] = true;
      setErrorByScope((prev) => ({ ...prev, [scope]: null }));
    }

    return {
      added: inserted.length,
      skipped,
      error: null,
      fromPlaylists,
      playlistCount,
    };
  }

  async function deleteTrack(
    scope: MusicScope,
    track: MusicTrack
  ): Promise<DeleteTrackResult> {
    const userId = uidRef.current;
    if (!userId) return { error: "Sign in first." };
    if (track.added_by !== userId) {
      return { error: "You can only delete tracks you added." };
    }
    const { error } = await deleteMusicTrackRow(track.id);
    if (error) return { error };
    const next = tracksRef.current[scope].filter(
      (entry) => entry.id !== track.id
    );
    tracksRef.current = { ...tracksRef.current, [scope]: next };
    setTracksByScope((prev) => ({ ...prev, [scope]: next }));
    return { error: null };
  }

  onPlayerStateChangeRef.current = handlePlayerStateChange;
  onPlayerErrorRef.current = handlePlayerError;
  applySyncPayloadRef.current = applySyncPayload;
  broadcastSyncNowRef.current = broadcastSyncNow;

  useEffect(() => {
    const sb = supabaseBrowser();

    const teardown = (reason: string, sessionForLog: string | null) => {
      const existing = channelRef.current;
      if (!existing && !connectedSessionIdRef.current) return;
      logMusicLifecycle("music-sync-channel-teardown", {
        sessionId: sessionForLog,
        reason,
      });
      channelRef.current = null;
      connectedSessionIdRef.current = null;
      if (existing) void sb.removeChannel(existing);
    };

    if (!uid) {
      teardown("logout-or-no-user", connectedSessionIdRef.current);
      return;
    }
    if (!sessionId) {
      teardown("session-ended-or-left", connectedSessionIdRef.current);
      return;
    }
    if (connectedSessionIdRef.current === sessionId) {
      if (channelRef.current) {
        logMusicLifecycle("music-sync-channel-reuse", { sessionId });
        return;
      }
      connectedSessionIdRef.current = null;
    }
    if (channelRef.current) {
      teardown("session-id-changed", connectedSessionIdRef.current);
    }

    const channel = sb.channel(`shared-focus-music:${sessionId}`, {
      config: { broadcast: { self: false } },
    });
    connectedSessionIdRef.current = sessionId;
    channelRef.current = channel;
    logMusicLifecycle("music-sync-channel-connect", { sessionId });

    channel
      .on("broadcast", { event: "music_sync" }, (message) => {
        const payload = normalizeSyncPayload(message.payload);
        if (!payload) return;
        if (payload.fromUserId === uidRef.current) return;
        applySyncPayloadRef.current(payload);
      })
      .on("broadcast", { event: "music_resync_request" }, (message) => {
        const payload = message.payload as { fromUserId?: unknown } | null;
        if (!payload || payload.fromUserId === uidRef.current) return;
        if (
          playbackModeRef.current !== "together" ||
          !currentTrackRef.current
        ) {
          return;
        }
        broadcastSyncNowRef.current({});
      })
      .subscribe();
  }, [sessionId, uid]);

  useEffect(() => {
    return () => {
      const channel = channelRef.current;
      const sessionForLog = connectedSessionIdRef.current;
      if (channel || sessionForLog) {
        logMusicLifecycle("music-sync-channel-teardown", {
          sessionId: sessionForLog,
          reason: "unmount",
        });
      }
      channelRef.current = null;
      connectedSessionIdRef.current = null;
      if (channel) void supabaseBrowser().removeChannel(channel);
    };
  }, []);

  useEffect(() => {
    installSharedCompletionAudioUnlock();
  }, []);

  useEffect(() => {
    if (!uid) return;
    const sb = supabaseBrowser();
    const channel = sb
      .channel(`shared-focus-complete:${uid}`, {
        config: { broadcast: { self: false } },
      })
      .on("broadcast", { event: "shared_complete" }, (message) => {
        const payload = message.payload as
          | {
              challengeId?: unknown;
              fromUserId?: unknown;
              fromName?: unknown;
              durationMinutes?: unknown;
            }
          | null;
        const challengeId =
          payload && typeof payload.challengeId === "string"
            ? payload.challengeId
            : "";
        if (!challengeId) return;
        if (payload?.fromUserId === uidRef.current) return;
        fireSharedSessionCompletion({
          challengeId,
          durationMinutes:
            payload && typeof payload.durationMinutes === "number"
              ? payload.durationMinutes
              : 0,
          partnerName:
            payload && typeof payload.fromName === "string" && payload.fromName.trim()
              ? payload.fromName.trim()
              : "Your friend",
          selfName: ownNameRef.current,
          notifyPartner: false,
        });
      })
      .subscribe();
    return () => {
      void sb.removeChannel(channel);
    };
  }, [uid]);

  const sharedTracks = tracksByScope.shared;
  const personalTracks = tracksByScope.personal;
  const isListenTogether = playbackMode === "together";

  const value: FocusMusicContextValue = {
    uid,
    ownName,
    activeShared,
    partnerName,
    sharedTracks,
    personalTracks,
    loadingShared: loadingByScope.shared,
    loadingPersonal: loadingByScope.personal,
    errorShared: errorByScope.shared,
    errorPersonal: errorByScope.personal,
    ensureTracks,
    refreshTracks,
    importTracks,
    deleteTrack,
    activeScope,
    currentTrack,
    liveVideoTitle,
    livePlaylistPosition,
    queue,
    isPlaying,
    getPlaybackProgress,
    volume,
    shuffle,
    loopMode,
    playerReady,
    playerError,
    needsUserGesture,
    playbackMode,
    sessionId,
    isListenTogether,
    playTrack,
    playTogether,
    leaveTogether,
    rejoinTogether,
    togglePlay,
    playPrev,
    playNext,
    toggleShuffle,
    cycleLoop,
    setVolume,
    seekTo,
    resumeAfterGesture,
  };

  return (
    <FocusMusicContext.Provider value={value}>
      {children}
    </FocusMusicContext.Provider>
  );
}

export const FocusMusicProvider = memo(FocusMusicProviderInner);
