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
  type RefObject,
} from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAuthUser } from "@/lib/useAuthUser";
import {
  getActiveSharedChallenge,
  subscribeActiveSharedChallenge,
  type ActiveSharedChallengeSnapshot,
} from "@/lib/activeSharedChallenge";
import { showNoticeToast } from "@/lib/gamification";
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

export type MusicTogetherRequest = {
  requestId: string;
  fromUserId: string;
  fromName: string;
  youtubeId: string;
  title: string;
  playlistIndex?: number;
};

export type MusicSyncPayload = {
  type: "music_sync";
  isPlaying: boolean;
  youtubeId: string;
  title: string;
  startedAt: number;
  positionSec: number;
  hostId: string;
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
  incomingRequest: MusicTogetherRequest | null;
  outgoingRequest: MusicTogetherRequest | null;
  playTrack: (track: MusicTrack, scope: MusicScope) => void;
  requestTogether: (track: MusicTrack) => void;
  acceptRequest: () => void;
  declineRequest: () => void;
  leaveTogether: () => void;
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
const SYNC_SEEK_THRESHOLD_SEC = 3;

const YouTubePlayerHost = memo(function YouTubePlayerHost({
  hostRef,
}: {
  hostRef: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      style={{
        contain: "strict",
        transform: "translateZ(0)",
      }}
      className="pointer-events-none fixed bottom-0 right-0 z-[-1] h-[112px] w-[200px] overflow-hidden opacity-0"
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

function createRequestId(): string {
  try {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
      return crypto.randomUUID();
    }
  } catch {
    // Fall back to a timestamp-based id when crypto is unavailable.
  }
  return `mf-music-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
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
    hostId: typeof payload.hostId === "string" ? payload.hostId : "",
    playlistIndex,
    sequence,
    queueMode,
  };
}

function buildSyncKey(payload: MusicSyncPayload): string {
  const seq =
    payload.sequence != null ? `s:${payload.sequence}` : `t:${payload.startedAt}`;
  return [
    payload.hostId,
    seq,
    payload.youtubeId,
    payload.playlistIndex ?? "",
    payload.isPlaying ? "1" : "0",
    Math.round(payload.positionSec * 10),
  ].join("|");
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
  const [incomingRequest, setIncomingRequest] =
    useState<MusicTogetherRequest | null>(null);
  const [outgoingRequest, setOutgoingRequest] =
    useState<MusicTogetherRequest | null>(null);

  const uidRef = useRef<string | null>(uid);
  const previousUidRef = useRef<string | null>(uid);
  const ownNameRef = useRef(ownName);
  const sessionId = activeShared?.id ?? null;
  const sessionIdRef = useRef<string | null>(sessionId);
  const partnerName = activeShared?.partnerName ?? "";
  const partnerNameRef = useRef(partnerName);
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
  const outgoingRef = useRef<MusicTogetherRequest | null>(outgoingRequest);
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
    Map<string, { sequence?: number; startedAt: number }>
  >(new Map());
  const loadedSourceRef = useRef<string | null>(null);
  const shufflePlayedRef = useRef<Set<string>>(new Set());
  const shuffleHistoryRef = useRef<string[]>([]);
  const handlingEndedRef = useRef(false);

  const playerHostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerLike | null>(null);
  const playerInitPromiseRef = useRef<Promise<YTPlayerLike> | null>(null);
  const autoplayTimerRef = useRef<number | null>(null);
  const onPlayerStateChangeRef = useRef<(state: number) => void>(() => {});
  const onPlayerErrorRef = useRef<(code: number) => void>(() => {});
  const applySyncPayloadRef = useRef<(payload: MusicSyncPayload) => void>(
    () => {}
  );
  const channelRef = useRef<
    ReturnType<ReturnType<typeof supabaseBrowser>["channel"]> | null
  >(null);

  uidRef.current = uid;
  ownNameRef.current = ownName;
  sessionIdRef.current = sessionId;
  partnerNameRef.current = partnerName;
  tracksRef.current = tracksByScope;
  activeScopeRef.current = activeScope;
  currentTrackRef.current = currentTrack;
  liveVideoTitleRef.current = liveVideoTitle;
  isPlayingRef.current = isPlaying;
  volumeRef.current = volume;
  shuffleRef.current = shuffle;
  loopModeRef.current = loopMode;
  playbackModeRef.current = playbackMode;
  outgoingRef.current = outgoingRequest;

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

  useEffect(() => {
    const sync = () => setActiveShared(getActiveSharedChallenge());
    sync();
    return subscribeActiveSharedChallenge(sync);
  }, []);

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
      clearAutoplayCheck();
      clearPlaylistNavTimer();
      clearPlaylistEndTimer();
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
      loadedSourceRef.current = null;
      desiredPlayingRef.current = false;
      isPlayingRef.current = false;
      setIsPlaying(false);
      currentTrackRef.current = null;
      setCurrentTrack(null);
      activeScopeRef.current = null;
      setActiveScope(null);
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
    setIncomingRequest(null);
    setOutgoingRequest(null);
    outgoingRef.current = null;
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
  }, [uid]);

  useEffect(() => {
    sessionIdRef.current = sessionId;
    setIncomingRequest(null);
    setOutgoingRequest(null);
    outgoingRef.current = null;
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
    if (sessionId && uidRef.current) {
      void loadScopeTracks("shared");
    }
  }, [sessionId, uid, loadScopeTracks]);

  const ensurePlayer = useCallback(async (): Promise<YTPlayerLike> => {
    if (playerRef.current) return playerRef.current;
    if (playerInitPromiseRef.current) return playerInitPromiseRef.current;
    const host = playerHostRef.current;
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
      try {
        playerRef.current?.destroy?.();
      } catch {
        // Ignore destroy errors on unmount.
      }
      playerRef.current = null;
      playerInitPromiseRef.current = null;
      loadedSourceRef.current = null;
      try {
        playerHostRef.current?.replaceChildren();
      } catch {
        // Ignore cleanup errors.
      }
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
      void sb.removeChannel(channel);
    };
  }, [uid]);

  function clearAutoplayCheck() {
    if (autoplayTimerRef.current != null) {
      window.clearTimeout(autoplayTimerRef.current);
      autoplayTimerRef.current = null;
    }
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
    const parsed = parseStoredYouTubeId(sourceId);
    return parsed ? toYouTubeStorageId(parsed) : sourceId;
  }

  function isSourceLoadedInPlayer(sourceId: string): boolean {
    if (!playerRef.current) return false;
    return loadedSourceRef.current === normalizeSourceId(sourceId);
  }

  function nextSyncSequence(): number {
    syncSequenceRef.current += 1;
    return syncSequenceRef.current;
  }

  function isStaleOrDuplicateSync(payload: MusicSyncPayload): boolean {
    const key = buildSyncKey(payload);
    if (lastSyncKeyRef.current === key) return true;
    const hostKey = payload.hostId || "unknown";
    const previous = lastSyncByHostRef.current.get(hostKey);
    if (!previous) return false;
    if (payload.sequence != null && previous.sequence != null) {
      const olderSequence = payload.sequence < previous.sequence;
      const olderTime = payload.startedAt < previous.startedAt;
      if (olderSequence && olderTime) return true;
      if (
        payload.sequence === previous.sequence &&
        payload.startedAt <= previous.startedAt
      ) {
        return true;
      }
      return false;
    }
    return payload.startedAt <= previous.startedAt;
  }

  function recordAppliedSync(payload: MusicSyncPayload) {
    lastSyncKeyRef.current = buildSyncKey(payload);
    const hostKey = payload.hostId || "unknown";
    const previous = lastSyncByHostRef.current.get(hostKey);
    lastSyncByHostRef.current.set(hostKey, {
      sequence: payload.sequence ?? previous?.sequence,
      startedAt: payload.startedAt,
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
    } = {}
  ) {
    clearAutoplayCheck();
    clearPlaylistNavTimer();
    clearPlaylistEndTimer();
    resyncAfterGestureRef.current = null;
    pendingPlaylistNavRef.current = false;

    const parsedMedia = parseStoredYouTubeId(sourceId);
    const playlist = parsedMedia?.kind === "playlist" ? parsedMedia : null;
    const canonicalSourceId = parsedMedia
      ? toYouTubeStorageId(parsedMedia)
      : sourceId;
    if (loadedSourceRef.current !== canonicalSourceId) {
      clearLiveVideoTitle();
      clearLivePlaylistPosition();
    }
    const playlistIndex = playlist
      ? Math.max(0, Math.floor(options.playlistIndex ?? 0))
      : 0;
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

    try {
      const player = await ensurePlayer();
      try {
        player.setVolume?.(volumeRef.current);
      } catch {
        // Ignore volume failures on a freshly created player.
      }
      if (loadedSourceRef.current === canonicalSourceId) {
        if (playlist) {
          const currentIndex = readPlaylistIndex(player, playlistIndex);
          const indexChanged = currentIndex !== playlistIndex;
          if (indexChanged) {
            if (!player.playVideoAt) {
              throw new Error("Playlist navigation is unavailable.");
            }
            player.playVideoAt(playlistIndex);
            if (safeStart > 0) {
              try {
                player.seekTo(safeStart, true);
              } catch {
                // Navigating the playlist already loads from the start.
              }
            }
          } else {
            try {
              player.seekTo(safeStart, true);
            } catch {
              // Keep the current position if seeking is unavailable.
            }
          }
          applyPlaylistModes(player);
        } else {
          try {
            player.seekTo(safeStart, true);
          } catch {
            // Keep the current position if seeking is unavailable.
          }
        }
        try {
          if (shouldPlay) {
            player.playVideo();
            scheduleAutoplayCheck();
          } else {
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
            player.seekTo(safeStart, true);
            player.pauseVideo();
          } catch {
            // Cueing is enough; pause is a best effort for remote paused sync.
          }
        }
      } else if (shouldPlay) {
        player.loadVideoById(sourceId, safeStart);
        scheduleAutoplayCheck();
      } else {
        player.cueVideoById(sourceId, safeStart);
        try {
          player.seekTo(safeStart, true);
          player.pauseVideo();
        } catch {
          // Cueing is enough; pause is a best effort for remote paused sync.
        }
      }
      loadedSourceRef.current = canonicalSourceId;
    } catch {
      suppressPlaylistBroadcastRef.current = false;
      setPlayerReady(false);
      desiredPlayingRef.current = false;
      isPlayingRef.current = false;
      setIsPlaying(false);
      setNeedsUserGesture(true);
      setPlayerError(
        "Couldn't start YouTube playback. Tap Play / Sync & Play to retry."
      );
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
    const hostId = overrides.hostId ?? uidRef.current ?? "";
    const payload: MusicSyncPayload = {
      type: "music_sync",
      isPlaying: overrides.isPlaying ?? isPlayingRef.current,
      youtubeId,
      title:
        overrides.title ??
        track?.title ??
        getYouTubeFallbackTitle(youtubeId),
      startedAt: overrides.startedAt ?? Date.now(),
      positionSec: overrides.positionSec ?? getCurrentPosition(),
      hostId,
      sequence: nextSyncSequence(),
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
    const player = playerRef.current;
    if (player) {
      updatePlaybackRefsFromPlayer(player);
      refreshLiveVideoTitle(player);
      refreshLivePlaylistPosition(player);
    }
    if (state === 3) return;
    if (state === 1) {
      if (!desiredPlayingRef.current) {
        try {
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
        return;
      }
      if (
        isPlaylistActive &&
        (playlistAdvanced || forcePlaylistBroadcast) &&
        !suppressPlaylistBroadcast &&
        playbackModeRef.current === "together" &&
        canBroadcastPlaylistAutoAdvance()
      ) {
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
    clearAutoplayCheck();
    clearPlaylistNavTimer();
    clearPlaylistEndTimer();
    pendingPlaylistNavRef.current = false;
    suppressPlaylistBroadcastRef.current = false;
    loadedSourceRef.current = null;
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

    if (parsedMedia?.kind === "playlist") {
      if (loop === "one" || loop === "all") {
        const restartIndex =
          loop === "one" ? playlistIndexRef.current : 0;
        startTrack(track, {
          positionSec: 0,
          playlistIndex: restartIndex,
          broadcast: together,
        });
        return;
      }
      const next = pickNextTrack(list, track, true);
      if (next) {
        startTrack(next, { broadcast: together });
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
          player.seekTo(0, true);
          player.playVideo();
        } else {
          void startVideo(track.youtube_id, 0, true);
        }
      } catch {
        void startVideo(track.youtube_id, 0, true);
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
      startTrack(next, { broadcast: together });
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
    const canFollow =
      playbackModeRef.current === "together" ||
      Boolean(outgoingRef.current);
    if (!canFollow) return;
    if (isStaleOrDuplicateSync(payload)) return;
    recordAppliedSync(payload);

    if (outgoingRef.current) {
      outgoingRef.current = null;
      setOutgoingRequest(null);
    }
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
    setIncomingRequest(null);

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

    const elapsed = payload.isPlaying
      ? Math.max(0, (Date.now() - payload.startedAt) / 1000)
      : 0;
    const target = Math.max(0, payload.positionSec + elapsed);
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
            player.seekTo(target, true);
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
            player.pauseVideo();
          } catch {
            // Ignore pause errors.
          }
        }
        return;
      }

      if (shouldSeekSyncedTarget(player, target)) {
        try {
          player.seekTo(target, true);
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
    });
  }

  function playTrack(track: MusicTrack, scope: MusicScope) {
    if (playbackModeRef.current === "together") {
      broadcastEvent("music_leave", {
        type: "music_leave",
        fromUserId: uidRef.current ?? "",
      });
    }
    if (outgoingRef.current) {
      broadcastEvent("music_decline", {
        type: "music_decline",
        requestId: outgoingRef.current.requestId,
        fromUserId: uidRef.current ?? "",
      });
    }
    playbackModeRef.current = "solo";
    setPlaybackMode("solo");
    outgoingRef.current = null;
    setOutgoingRequest(null);
    setIncomingRequest(null);
    pendingSyncRef.current = null;
    syncHostIdRef.current = null;
    activeScopeRef.current = scope;
    setActiveScope(scope);
    shuffleHistoryRef.current = [];
    shufflePlayedRef.current = new Set([track.id]);
    startTrack(track);
  }

  function requestTogether(track: MusicTrack) {
    if (!sessionIdRef.current || !uidRef.current) return;
    if (playbackModeRef.current === "together") {
      activeScopeRef.current = "shared";
      setActiveScope("shared");
      startTrack(track, { broadcast: true });
      return;
    }
    const isPlaylist = isPlaylistStorageId(track.youtube_id);
    const request: MusicTogetherRequest = {
      requestId: createRequestId(),
      fromUserId: uidRef.current,
      fromName: ownNameRef.current || "Your partner",
      youtubeId: track.youtube_id,
      title: track.title || getYouTubeFallbackTitle(track.youtube_id),
      ...(isPlaylist ? { playlistIndex: 0 } : {}),
    };
    outgoingRef.current = request;
    setOutgoingRequest(request);
    broadcastEvent("music_request", {
      type: "music_request",
      ...request,
    });
  }

  function acceptRequest() {
    const request = incomingRequest;
    if (!request || !uidRef.current || !sessionIdRef.current) return;
    setIncomingRequest(null);
    const isPlaylist = isPlaylistStorageId(request.youtubeId);
    const payload: MusicSyncPayload = {
      type: "music_sync",
      isPlaying: true,
      youtubeId: request.youtubeId,
      title: request.title || getYouTubeFallbackTitle(request.youtubeId),
      startedAt: Date.now(),
      positionSec: 0,
      hostId: uidRef.current,
      sequence: nextSyncSequence(),
      ...(isPlaylist
        ? { playlistIndex: Math.max(0, Math.floor(request.playlistIndex ?? 0)) }
        : {}),
      queueMode: {
        loop: loopModeRef.current,
        shuffle: shuffleRef.current,
      },
    };
    playbackModeRef.current = "together";
    setPlaybackMode("together");
    outgoingRef.current = null;
    setOutgoingRequest(null);
    applySyncPayload(payload);
    broadcastEvent("music_sync", payload);
  }

  function declineRequest() {
    const request = incomingRequest;
    if (!request) return;
    setIncomingRequest(null);
    broadcastEvent("music_decline", {
      type: "music_decline",
      requestId: request.requestId,
    });
  }

  function leaveTogether() {
    if (playbackModeRef.current === "together") {
      broadcastEvent("music_leave", {
        type: "music_leave",
        fromUserId: uidRef.current ?? "",
      });
    }
    if (outgoingRef.current) {
      broadcastEvent("music_decline", {
        type: "music_decline",
        requestId: outgoingRef.current.requestId,
        fromUserId: uidRef.current ?? "",
      });
    }
    playbackModeRef.current = "solo";
    setPlaybackMode("solo");
    outgoingRef.current = null;
    setOutgoingRequest(null);
    setIncomingRequest(null);
    pendingSyncRef.current = null;
    syncHostIdRef.current = null;
    suppressPlaylistBroadcastRef.current = false;
    pendingPlaylistNavRef.current = false;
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
      player.seekTo(pos, true);
      player.playVideo();
      scheduleAutoplayCheck();
    } catch {
      void startVideo(track.youtube_id, pos, true, {
        playlistIndex: playlistIndexRef.current,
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
    try {
      playerRef.current?.seekTo?.(target, true);
    } catch {
      // If the player is not ready yet, store the requested position.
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
    const parsedMedia = parseStoredYouTubeId(youtubeId);
    const playlistIndex =
      parsedMedia?.kind === "playlist"
        ? Math.max(0, Math.floor(pending?.playlistIndex ?? playlistIndexRef.current))
        : 0;
    let target = positionSecRef.current;
    if (pending) {
      const elapsed = pending.isPlaying
        ? Math.max(0, (Date.now() - pending.startedAt) / 1000)
        : 0;
      target = Math.max(0, pending.positionSec + elapsed);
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
        const canonicalSourceId = parsedMedia
          ? toYouTubeStorageId(parsedMedia)
          : youtubeId;
        if (loadedSourceRef.current === canonicalSourceId) {
          if (parsedMedia?.kind === "playlist") {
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
                player.seekTo(target, true);
              } catch {
                // Keep uninterrupted playback if seeking fails.
              }
            }
            applyPlaylistModes(player);
          } else if (shouldSeekSyncedTarget(player, target)) {
            try {
              player.seekTo(target, true);
            } catch {
              // Keep uninterrupted playback if seeking fails.
            }
          }
          player.playVideo();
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
        } else {
          player.loadVideoById(youtubeId, target);
        }
        loadedSourceRef.current = canonicalSourceId;
        player.playVideo();
        scheduleAutoplayCheck();
      } catch {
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

  useEffect(() => {
    if (!uid || !sessionId) return;
    const sb = supabaseBrowser();
    const channel = sb.channel(`shared-focus-music:${sessionId}`, {
      config: { broadcast: { self: false } },
    });
    channelRef.current = channel;

    channel
      .on("broadcast", { event: "music_request" }, (message) => {
        const payload = message.payload as Partial<MusicTogetherRequest> | null;
        if (!payload || payload.fromUserId === uidRef.current) return;
        const parsedMedia =
          typeof payload.youtubeId === "string"
            ? parseStoredYouTubeId(payload.youtubeId)
            : null;
        if (typeof payload.requestId !== "string" || !parsedMedia) return;
        const youtubeId = payload.youtubeId as string;
        setIncomingRequest({
          requestId: payload.requestId,
          fromUserId:
            typeof payload.fromUserId === "string" ? payload.fromUserId : "",
          fromName:
            typeof payload.fromName === "string" && payload.fromName.trim()
              ? payload.fromName.trim()
              : "Your partner",
          youtubeId,
          title:
            typeof payload.title === "string" && payload.title.trim()
              ? payload.title.trim()
              : getYouTubeFallbackTitle(youtubeId),
          ...(parsedMedia.kind === "playlist"
            ? {
                playlistIndex:
                  typeof payload.playlistIndex === "number" &&
                  Number.isFinite(payload.playlistIndex)
                    ? Math.max(0, Math.floor(payload.playlistIndex))
                    : 0,
              }
            : {}),
        });
      })
      .on("broadcast", { event: "music_decline" }, (message) => {
        const payload = message.payload as { requestId?: unknown } | null;
        const requestId =
          typeof payload?.requestId === "string" ? payload.requestId : null;
        if (!requestId) return;
        setIncomingRequest((current) =>
          current && current.requestId === requestId ? null : current
        );
        if (outgoingRef.current?.requestId === requestId) {
          outgoingRef.current = null;
          setOutgoingRequest(null);
          showNoticeToast("Listen-together request was declined.", "Music");
        }
      })
      .on("broadcast", { event: "music_sync" }, (message) => {
        const payload = normalizeSyncPayload(message.payload);
        if (!payload) return;
        applySyncPayloadRef.current(payload);
      })
      .on("broadcast", { event: "music_leave" }, (message) => {
        const payload = message.payload as { fromUserId?: unknown } | null;
        if (payload?.fromUserId === uidRef.current) return;
        if (playbackModeRef.current === "together" || outgoingRef.current) {
          playbackModeRef.current = "solo";
          setPlaybackMode("solo");
          outgoingRef.current = null;
          setOutgoingRequest(null);
          pendingSyncRef.current = null;
          syncHostIdRef.current = null;
          suppressPlaylistBroadcastRef.current = false;
          pendingPlaylistNavRef.current = false;
          showNoticeToast(
            `${partnerNameRef.current || "Your partner"} left listen-together mode.`,
            "Music"
          );
        }
      })
      .subscribe();

    return () => {
      if (channelRef.current === channel) channelRef.current = null;
      void sb.removeChannel(channel);
    };
  }, [uid, sessionId]);

  const sharedTracks = tracksByScope.shared;
  const personalTracks = tracksByScope.personal;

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
    incomingRequest,
    outgoingRequest,
    playTrack,
    requestTogether,
    acceptRequest,
    declineRequest,
    leaveTogether,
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
      <YouTubePlayerHost hostRef={playerHostRef} />
      {incomingRequest && (
        <div className="pointer-events-none fixed left-1/2 top-[calc(0.75rem+env(safe-area-inset-top))] z-[110] w-[min(92vw,27rem)] -translate-x-1/2">
          <div className="pointer-events-auto flex items-center gap-2 rounded-2xl border border-accent/40 bg-card/95 px-3 py-2 text-[11px] text-slate-200 shadow-glow backdrop-blur-md">
            <span className="min-w-0 flex-1 leading-snug">
              <span className="font-semibold text-slate-100">
                {incomingRequest.fromName}
              </span>{" "}
              wants to listen to{" "}
              <span className="font-semibold text-accentLight">
                {incomingRequest.title}
              </span>{" "}
              together
            </span>
            <button
              type="button"
              onClick={acceptRequest}
              className="shrink-0 rounded-full bg-accent px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-accentHover active:scale-95"
            >
              Accept
            </button>
            <button
              type="button"
              onClick={declineRequest}
              className="shrink-0 rounded-full border border-white/15 px-2.5 py-1 text-[11px] font-semibold text-slate-200 transition hover:border-accent/50 hover:text-white active:scale-95"
            >
              Decline
            </button>
          </div>
        </div>
      )}
    </FocusMusicContext.Provider>
  );
}

export const FocusMusicProvider = memo(FocusMusicProviderInner);
