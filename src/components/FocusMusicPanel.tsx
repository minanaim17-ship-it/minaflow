"use client";

import { memo, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useFocusMusic } from "@/components/FocusMusicProvider";
import {
  isPlaylistStorageId,
  parseStoredYouTubeId,
  type LoopMode,
  type MusicScope,
  type MusicTrack,
} from "@/lib/youtubeMusic";

function formatClock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function loopLabel(mode: LoopMode): string {
  if (mode === "all") return "Loop All";
  if (mode === "one") return "Loop One";
  return "Loop Off";
}

type PlaybackProgressProps = {
  active: boolean;
  isPlaying: boolean;
  trackKey: string;
  statusLabel: string;
  synced: boolean;
  getProgress: () => { positionSec: number; durationSec: number };
  onSeek: (seconds: number) => void;
  children?: ReactNode;
};

function PlaybackProgress({
  active,
  isPlaying,
  trackKey,
  statusLabel,
  synced,
  getProgress,
  onSeek,
  children,
}: PlaybackProgressProps) {
  const [progress, setProgress] = useState({ positionSec: 0, durationSec: 0 });
  const [pageVisible, setPageVisible] = useState(() =>
    typeof document === "undefined"
      ? true
      : document.visibilityState !== "hidden"
  );
  const [inView, setInView] = useState(true);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const getProgressRef = useRef(getProgress);
  getProgressRef.current = getProgress;
  const onSeekRef = useRef(onSeek);
  onSeekRef.current = onSeek;

  useEffect(() => {
    const syncVisibility = () =>
      setPageVisible(document.visibilityState !== "hidden");
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () => {
      document.removeEventListener("visibilitychange", syncVisibility);
    };
  }, []);

  useEffect(() => {
    const node = rootRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setInView(entry.isIntersecting);
      },
      { threshold: 0.01 }
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!active || !pageVisible || !inView) return;
    let cancelled = false;
    const read = () => {
      if (cancelled) return;
      const next = getProgressRef.current();
      const nextPosition = Number.isFinite(next.positionSec)
        ? Math.max(0, next.positionSec)
        : 0;
      const nextDuration = Number.isFinite(next.durationSec)
        ? Math.max(0, next.durationSec)
        : 0;
      setProgress((prev) =>
        Math.abs(prev.positionSec - nextPosition) < 0.25 &&
        Math.abs(prev.durationSec - nextDuration) < 0.25
          ? prev
          : { positionSec: nextPosition, durationSec: nextDuration }
      );
    };
    read();
    if (!isPlaying) {
      return () => {
        cancelled = true;
      };
    }
    const timer = window.setInterval(read, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [active, pageVisible, inView, isPlaying, trackKey]);

  const duration = Math.floor(progress.durationSec);
  const position = Math.floor(progress.positionSec);

  return (
    <div ref={rootRef}>
      <div className="text-[10px] text-mute">
        {statusLabel} · {formatClock(progress.positionSec)}
        {progress.durationSec > 0
          ? ` / ${formatClock(progress.durationSec)}`
          : ""}
        {synced ? " · synced" : ""}
      </div>
      {children}
      {duration > 0 && (
        <input
          type="range"
          min={0}
          max={Math.max(1, duration)}
          step={1}
          value={Math.min(position, duration)}
          onChange={(event) => {
            const value = Number(event.target.value);
            if (!Number.isFinite(value)) return;
            setProgress((prev) => ({ ...prev, positionSec: value }));
            onSeekRef.current(value);
          }}
          aria-label="Seek"
          className="mt-2 h-1 w-full cursor-pointer accent-accent"
        />
      )}
    </div>
  );
}

type TrackRowProps = {
  track: MusicTrack;
  index: number;
  scope: MusicScope;
  isCurrent: boolean;
  liveVideoTitle: string | null;
  canDelete: boolean;
  deleting: boolean;
  isTogether: boolean;
  onPlay: (track: MusicTrack) => void;
  onRequestTogether: (track: MusicTrack) => void;
  onDelete: (track: MusicTrack) => void;
};

const TrackRow = memo(function TrackRow({
  track,
  index,
  scope,
  isCurrent,
  liveVideoTitle,
  canDelete,
  deleting,
  isTogether,
  onPlay,
  onRequestTogether,
  onDelete,
}: TrackRowProps) {
  const isPlaylist = isPlaylistStorageId(track.youtube_id);
  const rowTitle =
    isCurrent && isPlaylist && liveVideoTitle
      ? liveVideoTitle
      : track.title;
  const displayId =
    parseStoredYouTubeId(track.youtube_id)?.id ?? track.youtube_id;
  return (
    <div
      aria-current={isCurrent ? "true" : undefined}
      className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 ${
        isCurrent
          ? "border-accent/70 bg-accent/15"
          : "border-white/10 bg-white/5"
      }`}
    >
      <span
        className={`w-4 shrink-0 text-right text-[10px] tabular-nums ${
          isCurrent ? "font-semibold text-accentLight" : "text-mute"
        }`}
      >
        {index + 1}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-xs font-medium text-slate-100">
            {rowTitle}
          </span>
          {isCurrent && (
            <span className="shrink-0 rounded-full border border-accent/40 bg-accent/20 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-accentLight">
              Now playing
            </span>
          )}
          {isPlaylist && (
            <span className="shrink-0 rounded-full border border-accent/40 bg-accent/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-accentLight">
              Playlist
            </span>
          )}
        </div>
        <div className="truncate text-[10px] text-mute">
          {track.added_by_name ? `Added by ${track.added_by_name}` : "YouTube"}{" "}
          · {displayId}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
        <button
          type="button"
          onClick={() => onPlay(track)}
          title="Play solo"
          aria-label={`Play ${track.title} solo`}
          className="rounded-full border border-white/10 px-2 py-1 text-[10px] font-semibold text-slate-200 transition hover:border-accent/50 hover:text-white active:scale-95"
        >
          {scope === "shared" ? "Play (Solo)" : "Play"}
        </button>
        {scope === "shared" && (
          <button
            type="button"
            onClick={() => onRequestTogether(track)}
            title={
              isTogether ? "Play together" : "Listen Together / Request"
            }
            aria-label={
              isTogether
                ? `Play ${track.title} together`
                : `Request to listen to ${track.title} together`
            }
            className="rounded-full border border-accent/40 bg-accent/15 px-2 py-1 text-[10px] font-semibold text-accentLight transition hover:bg-accent/25 active:scale-95"
          >
            {isTogether ? "Play Together" : "Listen Together"}
          </button>
        )}
        {canDelete && (
          <button
            type="button"
            onClick={() => onDelete(track)}
            disabled={deleting}
            title="Delete track"
            aria-label={`Delete ${track.title}`}
            className="rounded-full border border-white/10 px-2 py-1 text-[10px] text-mute transition hover:border-bad/40 hover:text-rose-200 active:scale-95 disabled:opacity-40"
          >
            🗑
          </button>
        )}
      </div>
    </div>
  );
});

export function FocusMusicPanel({
  scope,
  defaultOpen,
  partnerName,
  className = "",
}: {
  scope: MusicScope;
  defaultOpen?: boolean;
  partnerName?: string;
  className?: string;
}) {
  const music = useFocusMusic();
  const [open, setOpen] = useState(defaultOpen ?? false);
  const [showImporter, setShowImporter] = useState(false);
  const [linksText, setLinksText] = useState("");
  const [singleTitle, setSingleTitle] = useState("");
  const [importing, setImporting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorFeedback, setErrorFeedback] = useState<string | null>(null);

  const ensureTracksRef = useRef(music.ensureTracks);
  ensureTracksRef.current = music.ensureTracks;
  const playTrackRef = useRef(music.playTrack);
  playTrackRef.current = music.playTrack;
  const requestTogetherRef = useRef(music.requestTogether);
  requestTogetherRef.current = music.requestTogether;
  const deleteTrackRef = useRef(music.deleteTrack);
  deleteTrackRef.current = music.deleteTrack;
  const deletingIdRef = useRef<string | null>(null);

  const handlePlay = useCallback(
    (track: MusicTrack) => {
      playTrackRef.current(track, scope);
    },
    [scope]
  );

  const handleRequestTogether = useCallback((track: MusicTrack) => {
    requestTogetherRef.current(track);
  }, []);

  const handleDelete = useCallback(
    async (track: MusicTrack) => {
      if (deletingIdRef.current) return;
      deletingIdRef.current = track.id;
      setDeletingId(track.id);
      setFeedback(null);
      setErrorFeedback(null);
      try {
        const result = await deleteTrackRef.current(scope, track);
        if (result.error) setErrorFeedback(result.error);
        else setFeedback("Track deleted.");
      } finally {
        deletingIdRef.current = null;
        setDeletingId(null);
      }
    },
    [scope]
  );

  useEffect(() => {
    if (open && music.uid) {
      void ensureTracksRef.current(scope);
    }
  }, [open, scope, music.uid]);

  const tracks =
    scope === "shared" ? music.sharedTracks : music.personalTracks;
  const loading =
    scope === "shared" ? music.loadingShared : music.loadingPersonal;
  const loadError =
    scope === "shared" ? music.errorShared : music.errorPersonal;
  const partner = partnerName || music.partnerName || "your partner";
  const isTogether = scope === "shared" && music.playbackMode === "together";
  const loopText = loopLabel(music.loopMode);
  const hasNowPlaying = Boolean(music.currentTrack);
  const showFallback = Boolean(music.playerError || music.needsUserGesture);
  const currentTrack = music.currentTrack;
  const queue = music.queue;
  const currentQueueIndex = currentTrack
    ? queue.findIndex(
        (track) =>
          track.id === currentTrack.id ||
          track.youtube_id === currentTrack.youtube_id
      )
    : -1;
  const previousTrack =
    queue.length > 1 && currentQueueIndex >= 0
      ? queue[currentQueueIndex > 0 ? currentQueueIndex - 1 : queue.length - 1]
      : null;
  const nextTrack =
    queue.length > 1 && currentQueueIndex >= 0
      ? queue[(currentQueueIndex + 1) % queue.length]
      : null;
  const currentIsLegacyPlaylist = Boolean(
    currentTrack && isPlaylistStorageId(currentTrack.youtube_id)
  );
  const displayTitle = currentTrack
    ? currentIsLegacyPlaylist && music.liveVideoTitle
      ? music.liveVideoTitle
      : currentTrack.title
    : null;
  const showQueuePreview =
    !currentIsLegacyPlaylist && queue.length > 1 && currentQueueIndex >= 0;
  const legacyPlaylistPosition = currentIsLegacyPlaylist
    ? music.livePlaylistPosition
    : null;

  async function handleImport() {
    if (importing) return;
    setImporting(true);
    setFeedback(null);
    setErrorFeedback(null);
    try {
      const result = await music.importTracks(scope, linksText, singleTitle);
      if (result.error) {
        setErrorFeedback(result.error);
        return;
      }
      const trackWord = result.added === 1 ? "track" : "tracks";
      const duplicateWord = result.skipped === 1 ? "duplicate" : "duplicates";
      if (result.fromPlaylists) {
        const playlistWord =
          (result.playlistCount ?? 1) === 1 ? "playlist" : "playlists";
        const base = `Imported ${result.added} ${trackWord} from ${playlistWord}`;
        setFeedback(
          result.skipped > 0
            ? `${base} (${result.skipped} ${duplicateWord} skipped)`
            : base
        );
      } else {
        setFeedback(
          result.skipped > 0
            ? `Added ${result.added} ${trackWord} (${result.skipped} ${duplicateWord} skipped)`
            : `Added ${result.added} ${trackWord}`
        );
      }
      if (result.added > 0) {
        setLinksText("");
        setSingleTitle("");
      }
    } finally {
      setImporting(false);
    }
  }

  const scopeLabel = scope === "shared" ? "Shared Playlist" : "My Playlist";

  return (
    <section
      className={`rounded-2xl border border-white/10 bg-card/80 ${className}`}
    >
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className="text-sm text-accent" aria-hidden="true">
            ♪
          </span>
          <span className="truncate text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-100">
            Focus Music
          </span>
          {scope === "shared" && (
            <span
              className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                isTogether
                  ? "border-ok/30 bg-ok/10 text-ok"
                  : "border-accent/30 bg-accent/10 text-accentLight"
              }`}
            >
              {isTogether ? "Listen Together" : "Solo"}
            </span>
          )}
          {hasNowPlaying && displayTitle && (
            <span className="hidden min-w-0 truncate text-[11px] text-slate-400 sm:inline">
              · {displayTitle}
            </span>
          )}
        </button>
        <span className="shrink-0 text-[10px] tabular-nums text-mute">
          {tracks.length} {tracks.length === 1 ? "track" : "tracks"}
        </span>
        <button
          type="button"
          onClick={() => {
            void music.refreshTracks(scope);
          }}
          disabled={loading || !music.uid}
          aria-label={`Refresh ${scopeLabel}`}
          title="Refresh playlist"
          className="shrink-0 rounded-full border border-white/10 px-2 py-1 text-[10px] text-slate-300 transition hover:border-white/25 hover:text-white disabled:opacity-40"
        >
          {loading ? "…" : "↻"}
        </button>
      </div>

      {open && (
        <div className="space-y-2.5 border-t border-white/5 px-3 pb-3 pt-2.5">
          {scope === "shared" && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/5 px-2.5 py-2 text-[11px]">
              {isTogether ? (
                <>
                  <span className="text-slate-200">
                    Listening together with{" "}
                    <strong className="text-slate-100">{partner}</strong>. Timer
                    stays unaffected.
                  </span>
                  <button
                    type="button"
                    onClick={music.leaveTogether}
                    className="rounded-full border border-white/15 px-2.5 py-1 text-[10px] font-semibold text-slate-200 transition hover:border-accent/50 hover:text-white active:scale-95"
                  >
                    Leave Sync (Back to Solo)
                  </button>
                </>
              ) : (
                <span className="text-slate-400">
                  Solo mode — your playback stays local and won&apos;t
                  interrupt {partner}.
                </span>
              )}
            </div>
          )}

          {scope === "shared" && music.outgoingRequest && !isTogether && (
            <p className="rounded-xl border border-accent/25 bg-accent/10 px-2.5 py-1.5 text-[11px] text-accentLight">
              Waiting for {partner} to accept “{music.outgoingRequest.title}”…
            </p>
          )}

          {hasNowPlaying && currentTrack && (
            <div className="rounded-xl border border-accent/25 bg-accent/10 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <div className="min-w-0 truncate text-xs font-semibold text-slate-100">
                      {displayTitle ?? currentTrack.title}
                    </div>
                    {currentIsLegacyPlaylist && (
                      <span className="shrink-0 rounded-full border border-accent/40 bg-accent/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-accentLight">
                        Playlist
                      </span>
                    )}
                  </div>
                  {(showQueuePreview || legacyPlaylistPosition) && (
                    <div className="mt-0.5 flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap text-[10px] text-mute">
                      {showQueuePreview ? (
                        <>
                          <span className="shrink-0 tabular-nums">
                            Track{" "}
                            {Math.min(currentQueueIndex + 1, queue.length)} /{" "}
                            {queue.length}
                          </span>
                          {previousTrack && (
                            <span
                              className="min-w-0 truncate"
                              title={`Previous: ${previousTrack.title}`}
                            >
                              · Prev: {previousTrack.title}
                            </span>
                          )}
                          {nextTrack && (
                            <span
                              className="min-w-0 truncate"
                              title={`Next: ${nextTrack.title}`}
                            >
                              · Next: {nextTrack.title}
                            </span>
                          )}
                        </>
                      ) : legacyPlaylistPosition ? (
                        <span className="shrink-0 tabular-nums">
                          Playlist track{" "}
                          {Math.min(
                            legacyPlaylistPosition.index + 1,
                            legacyPlaylistPosition.total
                          )}{" "}
                          / {legacyPlaylistPosition.total}
                        </span>
                      ) : null}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={music.playPrev}
                    aria-label="Previous track"
                    title="Previous"
                    className="rounded-full border border-white/10 px-2 py-1 text-[11px] text-slate-200 transition hover:border-accent/50 hover:text-white active:scale-95"
                  >
                    |&lt;
                  </button>
                  <button
                    type="button"
                    onClick={music.togglePlay}
                    aria-label={music.isPlaying ? "Pause" : "Play"}
                    title={music.isPlaying ? "Pause" : "Play"}
                    className="rounded-full bg-accent px-3 py-1 text-[11px] font-bold text-white transition hover:bg-accentHover active:scale-95"
                  >
                    {music.isPlaying ? "❚❚" : "▶"}
                  </button>
                  <button
                    type="button"
                    onClick={music.playNext}
                    aria-label="Next track"
                    title="Next"
                    className="rounded-full border border-white/10 px-2 py-1 text-[11px] text-slate-200 transition hover:border-accent/50 hover:text-white active:scale-95"
                  >
                    &gt;|
                  </button>
                </div>
              </div>

              <PlaybackProgress
                active={open}
                isPlaying={music.isPlaying}
                trackKey={currentTrack.id}
                statusLabel={
                  music.isPlaying
                    ? "Playing"
                    : music.needsUserGesture
                      ? "Ready to play"
                      : "Paused"
                }
                synced={music.activeScope === "shared" && isTogether}
                getProgress={music.getPlaybackProgress}
                onSeek={music.seekTo}
              >
                {showFallback && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warn/30 bg-warn/10 px-2 py-1.5 text-[11px] text-warn">
                    <span className="min-w-0 flex-1">
                      {music.playerError ||
                        "Autoplay was blocked by your browser. Tap to continue in sync."}
                    </span>
                    <button
                      type="button"
                      onClick={music.resumeAfterGesture}
                      className="shrink-0 rounded-full bg-amber-400 px-2.5 py-1 text-[10px] font-semibold text-slate-950 transition hover:bg-amber-300 active:scale-95"
                    >
                      Play / Sync &amp; Play
                    </button>
                  </div>
                )}
              </PlaybackProgress>

              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={music.toggleShuffle}
                  aria-pressed={music.shuffle}
                  className={`rounded-full border px-2 py-1 text-[10px] font-semibold transition active:scale-95 ${
                    music.shuffle
                      ? "border-accent/60 bg-accent/20 text-slate-100"
                      : "border-white/10 text-slate-300 hover:border-accent/50 hover:text-white"
                  }`}
                >
                  Shuffle {music.shuffle ? "On" : "Off"}
                </button>
                <button
                  type="button"
                  onClick={music.cycleLoop}
                  className={`rounded-full border px-2 py-1 text-[10px] font-semibold transition active:scale-95 ${
                    music.loopMode !== "off"
                      ? "border-accent/60 bg-accent/20 text-slate-100"
                      : "border-white/10 text-slate-300 hover:border-accent/50 hover:text-white"
                  }`}
                >
                  {loopText}
                </button>
                <label className="ml-auto flex items-center gap-1.5 text-[10px] text-mute">
                  <span>Vol</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={music.volume}
                    onChange={(event) =>
                      music.setVolume(Number(event.target.value))
                    }
                    aria-label="Volume"
                    className="h-1 w-20 cursor-pointer accent-accent"
                  />
                </label>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowImporter((value) => !value)}
              aria-expanded={showImporter}
              className="rounded-full border border-white/10 px-2.5 py-1 text-[10px] font-semibold text-accentLight transition hover:border-accent/50 hover:text-white"
            >
              {showImporter ? "− Hide import" : "+ Add YouTube links"}
            </button>
            {scope === "shared" && !isTogether && (
              <span className="text-[10px] text-mute">
                Solo by default · Request to sync
              </span>
            )}
          </div>

          {showImporter && (
            <div className="space-y-2 rounded-xl border border-white/10 bg-white/5 p-2.5">
              <textarea
                value={linksText}
                onChange={(event) => setLinksText(event.target.value)}
                rows={3}
                placeholder="Paste one or more YouTube video or playlist links — one per line, space, or comma separated"
                aria-label="YouTube links"
                className="input w-full resize-y rounded-lg bg-bg px-2.5 py-2 text-xs"
              />
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={singleTitle}
                  onChange={(event) => setSingleTitle(event.target.value)}
                  placeholder="Optional title for a single link"
                  aria-label="Optional title for a single link"
                  className="input min-w-0 flex-1 rounded-lg bg-bg px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    void handleImport();
                  }}
                  disabled={importing || !linksText.trim()}
                  className="shrink-0 rounded-full bg-accent px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-accentHover active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {importing ? "Adding…" : `Add to ${scopeLabel}`}
                </button>
              </div>
              <p className="text-[10px] text-mute">
                Video &amp; playlist links — playlists import every video as its
                own track. Audio streams from YouTube and titles auto-fetch.
              </p>
            </div>
          )}

          {(feedback || errorFeedback) && (
            <p
              role="status"
              className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                errorFeedback
                  ? "border-bad/30 bg-bad/10 text-rose-200"
                  : "border-ok/30 bg-ok/10 text-emerald-200"
              }`}
            >
              {errorFeedback || feedback}
            </p>
          )}

          {loadError && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-bad/30 bg-bad/10 px-2.5 py-1.5 text-[11px] text-rose-200">
              <span>{loadError}</span>
              <button
                type="button"
                onClick={() => {
                  void music.refreshTracks(scope);
                }}
                className="rounded-full border border-bad/40 bg-white/5 px-2 py-0.5 text-[10px] font-semibold text-rose-200 transition hover:bg-bad/20 active:scale-95"
              >
                Retry
              </button>
            </div>
          )}

          {loading && !tracks.length ? (
            <p className="px-1 py-3 text-center text-[11px] text-mute">
              Loading playlist…
            </p>
          ) : tracks.length === 0 ? (
            <p className="rounded-xl border border-dashed border-white/10 px-3 py-4 text-center text-[11px] text-mute">
              No tracks yet. Paste YouTube links to build your{" "}
              {scope === "shared" ? "shared" : "personal"} playlist.
            </p>
          ) : (
            <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
              {tracks.map((track, index) => {
                const isCurrent = currentTrack?.youtube_id === track.youtube_id;
                const canDelete = Boolean(
                  music.uid && track.added_by === music.uid
                );
                return (
                  <TrackRow
                    key={track.id}
                    track={track}
                    index={index}
                    scope={scope}
                    isCurrent={isCurrent}
                    liveVideoTitle={isCurrent ? music.liveVideoTitle : null}
                    canDelete={canDelete}
                    deleting={deletingId === track.id}
                    isTogether={isTogether}
                    onPlay={handlePlay}
                    onRequestTogether={handleRequestTogether}
                    onDelete={handleDelete}
                  />
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
