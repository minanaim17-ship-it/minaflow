"use client";

import {
  createContext,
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
  subscribeActiveSharedChallenge,
  type ActiveSharedChallengeSnapshot,
} from "@/lib/activeSharedChallenge";
import { showNoticeToast } from "@/lib/gamification";
import {
  deleteMusicTrack as deleteMusicTrackRow,
  extractYouTubeVideoIds,
  fetchMusicTracks,
  fetchYouTubeTitles,
  insertMusicTracks,
  sortMusicTracks,
  YOUTUBE_FALLBACK_TITLE,
  YOUTUBE_ID_PATTERN,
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
};

export type MusicSyncPayload = {
  type: "music_sync";
  isPlaying: boolean;
  youtubeId: string;
  title: string;
  startedAt: number;
  positionSec: number;
  hostId: string;
  queueMode?: {
    loop: LoopMode;
    shuffle: boolean;
  };
};

type ImportTracksResult = {
  added: number;
  skipped: number;
  error: string | null;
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
  queue: MusicTrack[];
  isPlaying: boolean;
  positionSec: number;
  durationSec: number;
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
  if (!YOUTUBE_ID_PATTERN.test(youtubeId)) return null;

  const startedAt =
    typeof payload.startedAt === "number" && Number.isFinite(payload.startedAt)
      ? payload.startedAt
      : Date.now();
  const positionSec =
    typeof payload.positionSec === "number" &&
    Number.isFinite(payload.positionSec)
      ? Math.max(0, payload.positionSec)
      : 0;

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
        : YOUTUBE_FALLBACK_TITLE,
    startedAt,
    positionSec,
    hostId: typeof payload.hostId === "string" ? payload.hostId : "",
    queueMode,
  };
}

export function FocusMusicProvider({ children }: { children: ReactNode }) {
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
  const [isPlaying, setIsPlaying] = useState(false);
  const [positionSec, setPositionSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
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
  const refreshTimersRef = useRef<Record<MusicScope, number | null>>({
    shared: null,
    personal: null,
  });
  const activeScopeRef = useRef<MusicScope | null>(activeScope);
  const currentTrackRef = useRef<MusicTrack | null>(currentTrack);
  const queueRef = useRef<MusicTrack[]>([]);
  const isPlayingRef = useRef(isPlaying);
  const positionSecRef = useRef(positionSec);
  const durationSecRef = useRef(durationSec);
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
  } | null>(null);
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
  isPlayingRef.current = isPlaying;
  positionSecRef.current = positionSec;
  durationSecRef.current = durationSec;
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

  const scheduleRefresh = useCallback(
    (scope: MusicScope) => {
      const existing = refreshTimersRef.current[scope];
      if (existing != null) window.clearTimeout(existing);
      refreshTimersRef.current[scope] = window.setTimeout(() => {
        refreshTimersRef.current[scope] = null;
        void loadScopeTracks(scope, true);
      }, 300);
    },
    [loadScopeTracks]
  );

  useEffect(() => {
    if (previousUidRef.current === uid) return;
    previousUidRef.current = uid;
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
  }, [uid]);

  useEffect(() => {
    sessionIdRef.current = sessionId;
    setIncomingRequest(null);
    setOutgoingRequest(null);
    outgoingRef.current = null;
    playbackModeRef.current = "solo";
    setPlaybackMode("solo");
    pendingSyncRef.current = null;
    if (sessionId && uidRef.current) {
      void loadScopeTracks("shared", true);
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
      mount.className = "h-px w-px";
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
      (["shared", "personal"] as MusicScope[]).forEach((scope) => {
        const timer = refreshTimersRef.current[scope];
        if (timer != null) window.clearTimeout(timer);
        refreshTimersRef.current[scope] = null;
      });
      try {
        playerRef.current?.destroy?.();
      } catch {
        // Ignore destroy errors on unmount.
      }
      playerRef.current = null;
      playerInitPromiseRef.current = null;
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
    const channel = sb
      .channel(`shared-music-tracks:${uid}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "shared_music_tracks" },
        (payload) => {
          const raw = payload as unknown as {
            new?: Record<string, unknown>;
            old?: Record<string, unknown>;
          };
          const row = raw.new ?? raw.old;
          if (!row) return;
          if (row.is_shared === true) {
            if (loadedRef.current.shared || sessionIdRef.current) {
              scheduleRefresh("shared");
            }
          } else if (row.added_by === uidRef.current) {
            if (loadedRef.current.personal) scheduleRefresh("personal");
          }
        }
      )
      .subscribe();
    return () => {
      void sb.removeChannel(channel);
    };
  }, [uid, scheduleRefresh]);

  useEffect(() => {
    if (!currentTrack) return;
    const timer = window.setInterval(() => {
      const player = playerRef.current;
      if (!player) return;
      try {
        const time = player.getCurrentTime?.();
        if (typeof time === "number" && Number.isFinite(time)) {
          positionSecRef.current = time;
          setPositionSec(time);
        }
        const duration = player.getDuration?.();
        if (
          typeof duration === "number" &&
          Number.isFinite(duration) &&
          duration > 0
        ) {
          durationSecRef.current = duration;
          setDurationSec(duration);
        }
      } catch {
        // Player may still be initializing.
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [currentTrack]);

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

  async function startVideo(
    videoId: string,
    startSeconds: number,
    shouldPlay: boolean
  ) {
    clearAutoplayCheck();
    resyncAfterGestureRef.current = null;
    setPlayerError(null);
    setNeedsUserGesture(false);
    desiredPlayingRef.current = shouldPlay;
    isPlayingRef.current = shouldPlay;
    setIsPlaying(shouldPlay);
    const safeStart = Number.isFinite(startSeconds)
      ? Math.max(0, startSeconds)
      : 0;
    positionSecRef.current = safeStart;
    setPositionSec(safeStart);

    try {
      const player = await ensurePlayer();
      try {
        player.setVolume?.(volumeRef.current);
      } catch {
        // Ignore volume failures on a freshly created player.
      }
      if (shouldPlay) {
        player.loadVideoById(videoId, safeStart);
        scheduleAutoplayCheck();
      } else {
        player.cueVideoById(videoId, safeStart);
        try {
          player.seekTo(safeStart, true);
          player.pauseVideo();
        } catch {
          // Cueing is enough; pause is a best effort for remote paused sync.
        }
      }
    } catch {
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
    }> = {}
  ) {
    if (playbackModeRef.current !== "together" || !sessionIdRef.current) return;
    const track = currentTrackRef.current;
    const youtubeId = overrides.youtubeId ?? track?.youtube_id;
    if (!youtubeId) return;
    const payload: MusicSyncPayload = {
      type: "music_sync",
      isPlaying: overrides.isPlaying ?? isPlayingRef.current,
      youtubeId,
      title:
        overrides.title ?? track?.title ?? YOUTUBE_FALLBACK_TITLE,
      startedAt: overrides.startedAt ?? Date.now(),
      positionSec: overrides.positionSec ?? getCurrentPosition(),
      hostId: overrides.hostId ?? uidRef.current ?? "",
      queueMode: {
        loop: loopModeRef.current,
        shuffle: shuffleRef.current,
      },
    };
    broadcastEvent("music_sync", payload);
  }

  function handlePlayerStateChange(state: number) {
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
      isPlayingRef.current = true;
      setIsPlaying(true);
      setNeedsUserGesture(false);
      setPlayerError(null);
      pendingSyncRef.current = null;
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
        handleTrackEnded();
        window.setTimeout(() => {
          handlingEndedRef.current = false;
        }, 500);
      }
    }
  }

  function handlePlayerError(code: number) {
    clearAutoplayCheck();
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
    options: { positionSec?: number; broadcast?: boolean } = {}
  ) {
    const start = options.positionSec ?? 0;
    currentTrackRef.current = track;
    setCurrentTrack(track);
    durationSecRef.current = 0;
    setDurationSec(0);
    positionSecRef.current = start;
    setPositionSec(start);
    setPlayerError(null);
    setNeedsUserGesture(false);
    pendingSyncRef.current = null;
    void startVideo(track.youtube_id, start, true);
    if (options.broadcast) {
      broadcastSyncNow({
        isPlaying: true,
        youtubeId: track.youtube_id,
        title: track.title,
        positionSec: start,
        startedAt: Date.now(),
        hostId: uidRef.current ?? "",
      });
    }
  }

  function handleTrackEnded() {
    const track = currentTrackRef.current;
    if (!track) return;
    const list = queueRef.current;
    const loop = loopModeRef.current;
    const together = playbackModeRef.current === "together";

    if (loop === "one") {
      desiredPlayingRef.current = true;
      isPlayingRef.current = true;
      setIsPlaying(true);
      positionSecRef.current = 0;
      setPositionSec(0);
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

    if (outgoingRef.current) {
      outgoingRef.current = null;
      setOutgoingRequest(null);
    }
    if (payload.queueMode) {
      const nextLoop = payload.queueMode.loop;
      if (loopModeRef.current !== nextLoop) {
        loopModeRef.current = nextLoop;
        setLoopModeState(nextLoop);
      }
      const nextShuffle = payload.queueMode.shuffle;
      if (shuffleRef.current !== nextShuffle) {
        shuffleRef.current = nextShuffle;
        setShuffleState(nextShuffle);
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
      title: payload.title || YOUTUBE_FALLBACK_TITLE,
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
    desiredPlayingRef.current = payload.isPlaying;
    isPlayingRef.current = payload.isPlaying;
    setIsPlaying(payload.isPlaying);
    setPlayerError(null);
    setNeedsUserGesture(false);
    pendingSyncRef.current = payload.isPlaying ? payload : null;
    durationSecRef.current = 0;
    setDurationSec(0);
    positionSecRef.current = target;
    setPositionSec(target);
    void startVideo(payload.youtubeId, target, payload.isPlaying);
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
    const request: MusicTogetherRequest = {
      requestId: createRequestId(),
      fromUserId: uidRef.current,
      fromName: ownNameRef.current || "Your partner",
      youtubeId: track.youtube_id,
      title: track.title || YOUTUBE_FALLBACK_TITLE,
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
    const payload: MusicSyncPayload = {
      type: "music_sync",
      isPlaying: true,
      youtubeId: request.youtubeId,
      title: request.title || YOUTUBE_FALLBACK_TITLE,
      startedAt: Date.now(),
      positionSec: 0,
      hostId: uidRef.current,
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
      void startVideo(track.youtube_id, start, true);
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
      setPositionSec(pos);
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
      void startVideo(track.youtube_id, pos, true);
    }
    if (together) {
      broadcastSyncNow({
        isPlaying: true,
        positionSec: pos,
        startedAt: Date.now(),
      });
    }
  }

  function playNext() {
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
    const duration = durationSecRef.current;
    const target = Math.max(
      0,
      duration > 0 ? Math.min(seconds, duration) : seconds
    );
    positionSecRef.current = target;
    setPositionSec(target);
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
    setPositionSec(target);
    const syncTitle =
      pending?.title ?? track?.title ?? YOUTUBE_FALLBACK_TITLE;
    resyncAfterGestureRef.current =
      playbackModeRef.current === "together"
        ? { youtubeId, title: syncTitle, positionSec: target }
        : null;

    void (async () => {
      try {
        const player = await ensurePlayer();
        try {
          player.setVolume?.(volumeRef.current);
        } catch {
          // Ignore volume errors.
        }
        player.loadVideoById(youtubeId, target);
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
    const parsedIds = extractYouTubeVideoIds(rawLinks);
    if (!parsedIds.length) {
      return {
        added: 0,
        skipped: 0,
        error: "No valid YouTube links found.",
      };
    }

    const existing = tracksRef.current[scope];
    const existingIds = new Set(existing.map((track) => track.youtube_id));
    const batchSeen = new Set<string>();
    const newIds: string[] = [];
    let skipped = 0;
    for (const id of parsedIds) {
      if (existingIds.has(id) || batchSeen.has(id)) {
        skipped += 1;
        continue;
      }
      batchSeen.add(id);
      newIds.push(id);
    }

    if (!newIds.length) {
      return { added: 0, skipped, error: null };
    }

    let titles: Record<string, string> = {};
    const trimmedTitle = (singleTitle ?? "").trim();
    if (newIds.length === 1 && trimmedTitle) {
      titles[newIds[0]] = trimmedTitle;
    } else {
      titles = await fetchYouTubeTitles(newIds);
    }

    const entries = newIds.map((id) => ({
      youtube_id: id,
      title: (titles[id] ?? "").trim() || YOUTUBE_FALLBACK_TITLE,
    }));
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
      return { added: 0, skipped, error };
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

    return { added: inserted.length, skipped, error: null };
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
        if (
          typeof payload.requestId !== "string" ||
          typeof payload.youtubeId !== "string" ||
          !YOUTUBE_ID_PATTERN.test(payload.youtubeId)
        ) {
          return;
        }
        setIncomingRequest({
          requestId: payload.requestId,
          fromUserId:
            typeof payload.fromUserId === "string" ? payload.fromUserId : "",
          fromName:
            typeof payload.fromName === "string" && payload.fromName.trim()
              ? payload.fromName.trim()
              : "Your partner",
          youtubeId: payload.youtubeId,
          title:
            typeof payload.title === "string" && payload.title.trim()
              ? payload.title.trim()
              : YOUTUBE_FALLBACK_TITLE,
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
    queue,
    isPlaying,
    positionSec,
    durationSec,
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
      <div
        ref={playerHostRef}
        aria-hidden="true"
        className="pointer-events-none fixed bottom-0 right-0 h-px w-px overflow-hidden opacity-0"
      />
      {incomingRequest && (
        <div className="pointer-events-none fixed left-1/2 top-[calc(0.75rem+env(safe-area-inset-top))] z-[110] w-[min(92vw,27rem)] -translate-x-1/2">
          <div className="pointer-events-auto flex items-center gap-2 rounded-2xl border border-indigo-400/40 bg-[#111827]/95 px-3 py-2 text-[11px] text-indigo-50 shadow-glow backdrop-blur-md">
            <span className="min-w-0 flex-1 leading-snug">
              <span className="font-semibold text-white">
                {incomingRequest.fromName}
              </span>{" "}
              wants to listen to{" "}
              <span className="font-semibold text-indigo-200">
                {incomingRequest.title}
              </span>{" "}
              together
            </span>
            <button
              type="button"
              onClick={acceptRequest}
              className="shrink-0 rounded-full bg-indigo-500 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-indigo-400 active:scale-95"
            >
              Accept
            </button>
            <button
              type="button"
              onClick={declineRequest}
              className="shrink-0 rounded-full border border-white/15 px-2.5 py-1 text-[11px] font-semibold text-slate-200 transition hover:border-white/30 hover:text-white active:scale-95"
            >
              Decline
            </button>
          </div>
        </div>
      )}
    </FocusMusicContext.Provider>
  );
}
