"use client";

import { useEffect, useRef, useState } from "react";
import { useFocusMusic } from "@/components/FocusMusicProvider";
import type { LoopMode, MusicScope, MusicTrack } from "@/lib/youtubeMusic";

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
  const [open, setOpen] = useState(defaultOpen ?? scope === "shared");
  const [showImporter, setShowImporter] = useState(false);
  const [linksText, setLinksText] = useState("");
  const [singleTitle, setSingleTitle] = useState("");
  const [importing, setImporting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorFeedback, setErrorFeedback] = useState<string | null>(null);

  const ensureTracksRef = useRef(music.ensureTracks);
  ensureTracksRef.current = music.ensureTracks;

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
  const duration = Math.floor(music.durationSec);
  const position = Math.floor(music.positionSec);
  const showFallback = Boolean(music.playerError || music.needsUserGesture);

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
      setFeedback(
        result.skipped > 0
          ? `Added ${result.added} ${trackWord} (${result.skipped} ${duplicateWord} skipped)`
          : `Added ${result.added} ${trackWord}`
      );
      if (result.added > 0) {
        setLinksText("");
        setSingleTitle("");
      }
    } finally {
      setImporting(false);
    }
  }

  async function handleDelete(track: MusicTrack) {
    if (deletingId) return;
    setDeletingId(track.id);
    setFeedback(null);
    setErrorFeedback(null);
    try {
      const result = await music.deleteTrack(scope, track);
      if (result.error) setErrorFeedback(result.error);
      else setFeedback("Track deleted.");
    } finally {
      setDeletingId(null);
    }
  }

  const scopeLabel = scope === "shared" ? "Shared Playlist" : "My Playlist";

  return (
    <section
      className={`rounded-2xl border border-white/10 bg-[#0B0F19]/70 ${className}`}
    >
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className="text-sm" aria-hidden="true">
            ♪
          </span>
          <span className="truncate text-[11px] font-semibold uppercase tracking-[0.16em] text-indigo-100">
            Focus Music
          </span>
          {scope === "shared" && (
            <span
              className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                isTogether
                  ? "border-emerald-400/40 bg-emerald-500/10 text-emerald-200"
                  : "border-indigo-400/30 bg-indigo-500/10 text-indigo-200"
              }`}
            >
              {isTogether ? "Listen Together" : "Solo"}
            </span>
          )}
          {hasNowPlaying && (
            <span className="hidden min-w-0 truncate text-[11px] text-slate-400 sm:inline">
              · {music.currentTrack?.title}
            </span>
          )}
        </button>
        <span className="shrink-0 text-[10px] tabular-nums text-slate-500">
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
        <div className="space-y-2.5 border-t border-white/[0.06] px-3 pb-3 pt-2.5">
          {scope === "shared" && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-2.5 py-2 text-[11px]">
              {isTogether ? (
                <>
                  <span className="text-indigo-200">
                    Listening together with{" "}
                    <strong className="text-white">{partner}</strong>. Timer
                    stays unaffected.
                  </span>
                  <button
                    type="button"
                    onClick={music.leaveTogether}
                    className="rounded-full border border-white/15 px-2.5 py-1 text-[10px] font-semibold text-slate-200 transition hover:border-white/30 hover:text-white active:scale-95"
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
            <p className="rounded-xl border border-indigo-400/25 bg-indigo-500/10 px-2.5 py-1.5 text-[11px] text-indigo-200">
              Waiting for {partner} to accept “{music.outgoingRequest.title}”…
            </p>
          )}

          {hasNowPlaying && music.currentTrack && (
            <div className="rounded-xl border border-[#8B5CF6]/25 bg-[#8B5CF6]/[0.07] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-white">
                    {music.currentTrack.title}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {music.isPlaying
                      ? "Playing"
                      : music.needsUserGesture
                        ? "Ready to play"
                        : "Paused"}{" "}
                    · {formatClock(music.positionSec)}
                    {music.durationSec > 0
                      ? ` / ${formatClock(music.durationSec)}`
                      : ""}
                    {music.activeScope === "shared" && isTogether
                      ? " · synced"
                      : ""}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={music.playPrev}
                    aria-label="Previous track"
                    title="Previous"
                    className="rounded-full border border-white/10 px-2 py-1 text-[11px] text-slate-200 transition hover:border-white/30 hover:text-white active:scale-95"
                  >
                    |&lt;
                  </button>
                  <button
                    type="button"
                    onClick={music.togglePlay}
                    aria-label={music.isPlaying ? "Pause" : "Play"}
                    title={music.isPlaying ? "Pause" : "Play"}
                    className="rounded-full bg-[#8B5CF6] px-3 py-1 text-[11px] font-bold text-white transition hover:bg-[#7C4DFF] active:scale-95"
                  >
                    {music.isPlaying ? "❚❚" : "▶"}
                  </button>
                  <button
                    type="button"
                    onClick={music.playNext}
                    aria-label="Next track"
                    title="Next"
                    className="rounded-full border border-white/10 px-2 py-1 text-[11px] text-slate-200 transition hover:border-white/30 hover:text-white active:scale-95"
                  >
                    &gt;|
                  </button>
                </div>
              </div>

              {showFallback && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-100">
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

              {duration > 0 && (
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, duration)}
                  step={1}
                  value={Math.min(position, duration)}
                  onChange={(event) =>
                    music.seekTo(Number(event.target.value))
                  }
                  aria-label="Seek"
                  className="mt-2 h-1 w-full cursor-pointer accent-[#8B5CF6]"
                />
              )}

              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={music.toggleShuffle}
                  aria-pressed={music.shuffle}
                  className={`rounded-full border px-2 py-1 text-[10px] font-semibold transition active:scale-95 ${
                    music.shuffle
                      ? "border-[#8B5CF6]/60 bg-[#8B5CF6]/20 text-indigo-100"
                      : "border-white/10 text-slate-300 hover:border-white/25"
                  }`}
                >
                  Shuffle {music.shuffle ? "On" : "Off"}
                </button>
                <button
                  type="button"
                  onClick={music.cycleLoop}
                  className={`rounded-full border px-2 py-1 text-[10px] font-semibold transition active:scale-95 ${
                    music.loopMode !== "off"
                      ? "border-[#8B5CF6]/60 bg-[#8B5CF6]/20 text-indigo-100"
                      : "border-white/10 text-slate-300 hover:border-white/25"
                  }`}
                >
                  {loopText}
                </button>
                <label className="ml-auto flex items-center gap-1.5 text-[10px] text-slate-400">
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
                    className="h-1 w-20 cursor-pointer accent-[#8B5CF6]"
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
              className="rounded-full border border-white/10 px-2.5 py-1 text-[10px] font-semibold text-indigo-200 transition hover:border-indigo-400/40 hover:text-white"
            >
              {showImporter ? "− Hide import" : "+ Add YouTube links"}
            </button>
            {scope === "shared" && !isTogether && (
              <span className="text-[10px] text-slate-500">
                Solo by default · Request to sync
              </span>
            )}
          </div>

          {showImporter && (
            <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.02] p-2.5">
              <textarea
                value={linksText}
                onChange={(event) => setLinksText(event.target.value)}
                rows={3}
                placeholder="Paste one or more YouTube links — one per line, space, or comma separated"
                aria-label="YouTube links"
                className="w-full resize-y rounded-lg border border-white/10 bg-[#0B0F19] px-2.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-[#8B5CF6]/60 focus:outline-none"
              />
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={singleTitle}
                  onChange={(event) => setSingleTitle(event.target.value)}
                  placeholder="Optional title for a single link"
                  aria-label="Optional title for a single link"
                  className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#0B0F19] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-[#8B5CF6]/60 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    void handleImport();
                  }}
                  disabled={importing || !linksText.trim()}
                  className="shrink-0 rounded-full bg-[#8B5CF6] px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[#7C4DFF] active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {importing ? "Adding…" : `Add to ${scopeLabel}`}
                </button>
              </div>
              <p className="text-[10px] text-slate-500">
                Links only — audio streams from YouTube. Titles auto-fetch when
                no title is provided.
              </p>
            </div>
          )}

          {(feedback || errorFeedback) && (
            <p
              role="status"
              className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                errorFeedback
                  ? "border-rose-400/30 bg-rose-500/10 text-rose-200"
                  : "border-emerald-400/30 bg-emerald-500/10 text-emerald-200"
              }`}
            >
              {errorFeedback || feedback}
            </p>
          )}

          {loadError && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-400/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200">
              <span>{loadError}</span>
              <button
                type="button"
                onClick={() => {
                  void music.refreshTracks(scope);
                }}
                className="rounded-full border border-rose-300/30 px-2 py-0.5 text-[10px] font-semibold"
              >
                Retry
              </button>
            </div>
          )}

          {loading && !tracks.length ? (
            <p className="px-1 py-3 text-center text-[11px] text-slate-500">
              Loading playlist…
            </p>
          ) : tracks.length === 0 ? (
            <p className="rounded-xl border border-dashed border-white/10 px-3 py-4 text-center text-[11px] text-slate-500">
              No tracks yet. Paste YouTube links to build your{" "}
              {scope === "shared" ? "shared" : "personal"} playlist.
            </p>
          ) : (
            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
              {tracks.map((track, index) => {
                const isCurrent =
                  music.currentTrack?.youtube_id === track.youtube_id;
                const canDelete = Boolean(
                  music.uid && track.added_by === music.uid
                );
                return (
                  <div
                    key={track.id}
                    className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 ${
                      isCurrent
                        ? "border-[#8B5CF6]/60 bg-[#8B5CF6]/10"
                        : "border-white/10 bg-white/[0.02]"
                    }`}
                  >
                    <span className="w-4 shrink-0 text-right text-[10px] tabular-nums text-slate-500">
                      {index + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-slate-100">
                        {track.title}
                      </div>
                      <div className="truncate text-[10px] text-slate-500">
                        {track.added_by_name
                          ? `Added by ${track.added_by_name}`
                          : "YouTube"}{" "}
                        · {track.youtube_id}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => music.playTrack(track, scope)}
                        title="Play solo"
                        aria-label={`Play ${track.title} solo`}
                        className="rounded-full border border-white/10 px-2 py-1 text-[10px] font-semibold text-slate-200 transition hover:border-[#8B5CF6]/60 hover:text-white active:scale-95"
                      >
                        {scope === "shared" ? "Play (Solo)" : "Play"}
                      </button>
                      {scope === "shared" && (
                        <button
                          type="button"
                          onClick={() => music.requestTogether(track)}
                          title={
                            isTogether
                              ? "Play together"
                              : "Listen Together / Request"
                          }
                          aria-label={
                            isTogether
                              ? `Play ${track.title} together`
                              : `Request to listen to ${track.title} together`
                          }
                          className="rounded-full border border-[#8B5CF6]/45 bg-[#8B5CF6]/15 px-2 py-1 text-[10px] font-semibold text-indigo-100 transition hover:bg-[#8B5CF6]/30 active:scale-95"
                        >
                          {isTogether ? "Play Together" : "Listen Together"}
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => {
                            void handleDelete(track);
                          }}
                          disabled={deletingId === track.id}
                          title="Delete track"
                          aria-label={`Delete ${track.title}`}
                          className="rounded-full border border-white/10 px-2 py-1 text-[10px] text-slate-400 transition hover:border-rose-400/40 hover:text-rose-200 active:scale-95 disabled:opacity-40"
                        >
                          🗑
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
