import { supabaseBrowser } from "@/lib/supabase/client";

export type MusicScope = "shared" | "personal";
export type LoopMode = "off" | "all" | "one";

export type MusicTrack = {
  id: string;
  title: string;
  youtube_id: string;
  added_by: string | null;
  added_by_name: string | null;
  is_shared: boolean;
  sort_order: number;
  created_at: string;
};

export type YouTubeMediaKind = "video" | "playlist";

export type ParsedYouTubeMedia = {
  kind: YouTubeMediaKind;
  id: string;
};

export type ExpandedPlaylistTrack = {
  youtubeId: string;
  title: string;
};

export type ExpandedPlaylist = {
  playlistTitle: string;
  tracks: ExpandedPlaylistTrack[];
};

export const YOUTUBE_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
export const YOUTUBE_FALLBACK_TITLE = "YouTube Track";
export const YOUTUBE_PLAYLIST_PREFIX = "playlist:";
export const YOUTUBE_PLAYLIST_ID_PATTERN = /^[A-Za-z0-9_-]{2,128}$/;
export const YOUTUBE_PLAYLIST_FALLBACK_TITLE = "YouTube Playlist";

function normalizeYouTubeId(value: string | null | undefined): string | null {
  const id = (value ?? "").trim();
  return YOUTUBE_ID_PATTERN.test(id) ? id : null;
}

function normalizePlaylistId(value: string | null | undefined): string | null {
  const id = (value ?? "").trim();
  return YOUTUBE_PLAYLIST_ID_PATTERN.test(id) ? id : null;
}

export function makePlaylistStorageId(listId: string): string {
  return `${YOUTUBE_PLAYLIST_PREFIX}${listId.trim()}`;
}

export function toYouTubeStorageId(media: ParsedYouTubeMedia): string {
  return media.kind === "playlist" ? makePlaylistStorageId(media.id) : media.id;
}

export function parseStoredYouTubeId(
  storedId: string | null | undefined
): ParsedYouTubeMedia | null {
  const raw = (storedId ?? "").trim();
  if (!raw) return null;
  if (raw.startsWith(YOUTUBE_PLAYLIST_PREFIX)) {
    const playlistId = normalizePlaylistId(
      raw.slice(YOUTUBE_PLAYLIST_PREFIX.length)
    );
    return playlistId ? { kind: "playlist", id: playlistId } : null;
  }
  const videoId = normalizeYouTubeId(raw);
  return videoId ? { kind: "video", id: videoId } : null;
}

export function isPlaylistStorageId(
  storedId: string | null | undefined
): boolean {
  return parseStoredYouTubeId(storedId)?.kind === "playlist";
}

export function getYouTubeFallbackTitle(
  storedId: string | null | undefined
): string {
  return isPlaylistStorageId(storedId)
    ? YOUTUBE_PLAYLIST_FALLBACK_TITLE
    : YOUTUBE_FALLBACK_TITLE;
}

export function parseYouTubeUrl(raw: string): ParsedYouTubeMedia | null {
  const trimmed = raw.trim().replace(/^["'([{<]+|["')\]}>.,;]+$/g, "");
  if (!trimmed) return null;

  const direct = parseStoredYouTubeId(trimmed);
  if (direct) return direct;

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }

  const host = url.hostname
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/^m\./, "");

  const isYoutubeHost =
    host === "youtu.be" ||
    host === "youtube.com" ||
    host === "music.youtube.com" ||
    host === "youtube-nocookie.com";
  if (!isYoutubeHost) return null;

  const listParam = normalizePlaylistId(url.searchParams.get("list"));
  const parts = url.pathname.split("/").filter(Boolean);

  if (host === "youtu.be") {
    if (listParam) return { kind: "playlist", id: listParam };
    const videoId = normalizeYouTubeId(parts[0]);
    return videoId ? { kind: "video", id: videoId } : null;
  }

  if (parts[0]?.toLowerCase() === "playlist") {
    return listParam ? { kind: "playlist", id: listParam } : null;
  }

  if (listParam) return { kind: "playlist", id: listParam };

  let candidate: string | null = null;
  if (url.pathname === "/watch" || url.pathname === "/watch/") {
    candidate = url.searchParams.get("v");
  } else {
    const kind = parts[0]?.toLowerCase();
    if (
      kind === "shorts" ||
      kind === "embed" ||
      kind === "live" ||
      kind === "v"
    ) {
      candidate = parts[1] ?? null;
    }
  }

  const videoId = normalizeYouTubeId(candidate);
  return videoId ? { kind: "video", id: videoId } : null;
}

export function parseYouTubeVideoId(raw: string): string | null {
  const media = parseYouTubeUrl(raw);
  return media?.kind === "video" ? media.id : null;
}

export function extractYouTubeMedia(raw: string): ParsedYouTubeMedia[] {
  if (!raw.trim()) return [];
  const tokens = raw.split(/[\s,]+/);
  const media: ParsedYouTubeMedia[] = [];
  for (const token of tokens) {
    const parsed = parseYouTubeUrl(token);
    if (parsed) media.push(parsed);
  }
  return media;
}

export function extractYouTubeVideoIds(raw: string): string[] {
  return extractYouTubeMedia(raw)
    .filter((media) => media.kind === "video")
    .map((media) => media.id);
}

async function fetchOEmbedTitle(
  mediaUrl: string,
  fallback: string
): Promise<string> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 7000);
  try {
    const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      mediaUrl
    )}&format=json`;
    const response = await fetch(endpoint, {
      method: "GET",
      credentials: "omit",
      signal: controller.signal,
    });
    if (!response.ok) return fallback;
    const data: unknown = await response.json();
    const title =
      data && typeof data === "object" && "title" in data
        ? (data as { title?: unknown }).title
        : null;
    if (typeof title === "string" && title.trim()) return title.trim();
    return fallback;
  } catch {
    return fallback;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function fetchYouTubeTitle(videoId: string): Promise<string> {
  const id = normalizeYouTubeId(videoId);
  if (!id) return YOUTUBE_FALLBACK_TITLE;
  return fetchOEmbedTitle(
    `https://www.youtube.com/watch?v=${id}`,
    YOUTUBE_FALLBACK_TITLE
  );
}

export async function fetchYouTubePlaylistTitle(
  listId: string
): Promise<string> {
  const id = normalizePlaylistId(listId);
  if (!id) return YOUTUBE_PLAYLIST_FALLBACK_TITLE;
  return fetchOEmbedTitle(
    `https://www.youtube.com/playlist?list=${id}`,
    YOUTUBE_PLAYLIST_FALLBACK_TITLE
  );
}

export async function fetchYouTubeMediaTitle(
  media: ParsedYouTubeMedia
): Promise<string> {
  return media.kind === "playlist"
    ? fetchYouTubePlaylistTitle(media.id)
    : fetchYouTubeTitle(media.id);
}

export async function fetchYouTubeTitles(
  sourceIds: string[]
): Promise<Record<string, string>> {
  const uniqueIds = Array.from(new Set(sourceIds));
  const entries = await Promise.all(
    uniqueIds.map(async (sourceId) => {
      const media = parseStoredYouTubeId(sourceId);
      const title = media
        ? await fetchYouTubeMediaTitle(media)
        : getYouTubeFallbackTitle(sourceId);
      return [sourceId, title] as const;
    })
  );
  return Object.fromEntries(entries);
}

export async function fetchYouTubePlaylistTracks(
  listId: string
): Promise<{ playlist: ExpandedPlaylist | null; error: string | null }> {
  const id = normalizePlaylistId(listId);
  if (!id) {
    return { playlist: null, error: "Invalid YouTube playlist link." };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(
      `/api/youtube/playlist?list=${encodeURIComponent(id)}`,
      {
        method: "GET",
        credentials: "same-origin",
        signal: controller.signal,
      }
    );
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const message =
        data &&
        typeof data === "object" &&
        "error" in data &&
        typeof (data as { error?: unknown }).error === "string"
          ? (data as { error: string }).error
          : "Could not load the videos in that playlist.";
      return { playlist: null, error: message };
    }

    const record =
      data && typeof data === "object"
        ? (data as Record<string, unknown>)
        : null;
    const playlistTitle =
      record &&
      typeof record.playlistTitle === "string" &&
      record.playlistTitle.trim()
        ? record.playlistTitle.trim()
        : YOUTUBE_PLAYLIST_FALLBACK_TITLE;
    const rawTracks =
      record && Array.isArray(record.tracks) ? record.tracks : [];
    const tracks: ExpandedPlaylistTrack[] = [];
    for (const rawTrack of rawTracks) {
      if (!rawTrack || typeof rawTrack !== "object") continue;
      const entry = rawTrack as Record<string, unknown>;
      const youtubeId =
        typeof entry.youtubeId === "string" ? entry.youtubeId.trim() : "";
      if (!YOUTUBE_ID_PATTERN.test(youtubeId)) continue;
      const title =
        typeof entry.title === "string" && entry.title.trim()
          ? entry.title.trim()
          : YOUTUBE_FALLBACK_TITLE;
      tracks.push({ youtubeId, title });
    }

    return {
      playlist: { playlistTitle, tracks },
      error: null,
    };
  } catch (error) {
    const timedOut =
      error instanceof Error &&
      (error.name === "AbortError" || error.name === "TimeoutError");
    return {
      playlist: null,
      error: timedOut
        ? "Timed out loading playlist tracks. Try again."
        : "Could not load playlist tracks. Check your connection and try again.",
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export function parseMusicTrackRow(row: unknown): MusicTrack | null {
  if (!row || typeof row !== "object") return null;
  const raw = row as Record<string, unknown>;
  const id = typeof raw.id === "string" ? raw.id : "";
  const title = typeof raw.title === "string" ? raw.title : "";
  const youtubeId =
    typeof raw.youtube_id === "string" ? raw.youtube_id : "";
  if (!id || !title || !youtubeId) return null;
  return {
    id,
    title,
    youtube_id: youtubeId,
    added_by: typeof raw.added_by === "string" ? raw.added_by : null,
    added_by_name:
      typeof raw.added_by_name === "string" ? raw.added_by_name : null,
    is_shared: raw.is_shared === true,
    sort_order:
      typeof raw.sort_order === "number" && Number.isFinite(raw.sort_order)
        ? raw.sort_order
        : 0,
    created_at:
      typeof raw.created_at === "string"
        ? raw.created_at
        : new Date().toISOString(),
  };
}

export function sortMusicTracks(tracks: MusicTrack[]): MusicTrack[] {
  return [...tracks].sort((a, b) => {
    const orderDelta = a.sort_order - b.sort_order;
    if (orderDelta !== 0) return orderDelta;
    const createdDelta = a.created_at.localeCompare(b.created_at);
    if (createdDelta !== 0) return createdDelta;
    return a.id.localeCompare(b.id);
  });
}

export async function fetchMusicTracks(
  scope: MusicScope,
  uid: string
): Promise<{ tracks: MusicTrack[]; error: string | null }> {
  if (!uid) return { tracks: [], error: null };
  const sb = supabaseBrowser();
  let query = sb
    .from("shared_music_tracks")
    .select(
      "id,title,youtube_id,added_by,added_by_name,is_shared,sort_order,created_at"
    );

  if (scope === "shared") {
    query = query.eq("is_shared", true);
  } else {
    query = query.eq("is_shared", false).eq("added_by", uid);
  }

  const { data, error } = await query
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });

  if (error) {
    return {
      tracks: [],
      error:
        error.message ||
        "Could not load music tracks. Make sure the shared_music_tracks migration has been applied.",
    };
  }

  const tracks = (Array.isArray(data) ? data : [])
    .map(parseMusicTrackRow)
    .filter((track): track is MusicTrack => Boolean(track));

  return { tracks: sortMusicTracks(tracks), error: null };
}

export type NewMusicTrackInput = {
  title: string;
  youtube_id: string;
};

export async function insertMusicTracks(
  scope: MusicScope,
  uid: string,
  userName: string | null,
  entries: NewMusicTrackInput[],
  nextSortOrder: number
): Promise<{ tracks: MusicTrack[]; error: string | null }> {
  if (!uid) return { tracks: [], error: "Sign in to save music tracks." };
  if (!entries.length) return { tracks: [], error: null };

  const rows = entries.map((entry, index) => ({
    title:
      entry.title.trim() || getYouTubeFallbackTitle(entry.youtube_id),
    youtube_id: entry.youtube_id,
    added_by: uid,
    added_by_name: userName?.trim() || null,
    is_shared: scope === "shared",
    sort_order: nextSortOrder + index,
  }));

  const sb = supabaseBrowser();
  const { data, error } = await sb
    .from("shared_music_tracks")
    .insert(rows)
    .select(
      "id,title,youtube_id,added_by,added_by_name,is_shared,sort_order,created_at"
    );

  if (error) {
    return {
      tracks: [],
      error:
        error.message ||
        "Could not save tracks. Check the shared_music_tracks table and RLS policies.",
    };
  }

  const tracks = (Array.isArray(data) ? data : [])
    .map(parseMusicTrackRow)
    .filter((track): track is MusicTrack => Boolean(track));

  return { tracks: sortMusicTracks(tracks), error: null };
}

export async function deleteMusicTrack(
  trackId: string
): Promise<{ error: string | null }> {
  const sb = supabaseBrowser();
  const { error } = await sb
    .from("shared_music_tracks")
    .delete()
    .eq("id", trackId);
  return {
    error: error?.message ?? null,
  };
}
