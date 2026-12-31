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

export const YOUTUBE_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
export const YOUTUBE_FALLBACK_TITLE = "YouTube Track";

function normalizeYouTubeId(value: string | null | undefined): string | null {
  const id = (value ?? "").trim();
  return YOUTUBE_ID_PATTERN.test(id) ? id : null;
}

export function parseYouTubeVideoId(raw: string): string | null {
  const trimmed = raw.trim().replace(/^["'([{<]+|["')\]}>.,;]+$/g, "");
  if (!trimmed) return null;

  const direct = normalizeYouTubeId(trimmed);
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

  let candidate: string | null = null;

  if (host === "youtu.be") {
    candidate = url.pathname.split("/").filter(Boolean)[0] ?? null;
  } else if (
    host === "youtube.com" ||
    host === "music.youtube.com" ||
    host === "youtube-nocookie.com"
  ) {
    if (url.pathname === "/watch" || url.pathname === "/watch/") {
      candidate = url.searchParams.get("v");
    } else {
      const parts = url.pathname.split("/").filter(Boolean);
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
  }

  return normalizeYouTubeId(candidate);
}

export function extractYouTubeVideoIds(raw: string): string[] {
  if (!raw.trim()) return [];
  const tokens = raw.split(/[\s,]+/);
  const ids: string[] = [];
  for (const token of tokens) {
    const id = parseYouTubeVideoId(token);
    if (id) ids.push(id);
  }
  return ids;
}

export async function fetchYouTubeTitle(videoId: string): Promise<string> {
  if (!YOUTUBE_ID_PATTERN.test(videoId)) return YOUTUBE_FALLBACK_TITLE;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 7000);
  try {
    const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`
    )}&format=json`;
    const response = await fetch(endpoint, {
      method: "GET",
      credentials: "omit",
      signal: controller.signal,
    });
    if (!response.ok) return YOUTUBE_FALLBACK_TITLE;
    const data: unknown = await response.json();
    const title =
      data && typeof data === "object" && "title" in data
        ? (data as { title?: unknown }).title
        : null;
    if (typeof title === "string" && title.trim()) return title.trim();
    return YOUTUBE_FALLBACK_TITLE;
  } catch {
    return YOUTUBE_FALLBACK_TITLE;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function fetchYouTubeTitles(
  videoIds: string[]
): Promise<Record<string, string>> {
  const uniqueIds = Array.from(new Set(videoIds));
  const entries = await Promise.all(
    uniqueIds.map(async (id) => [id, await fetchYouTubeTitle(id)] as const)
  );
  return Object.fromEntries(entries);
}

function parseTrackRow(row: unknown): MusicTrack | null {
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
    .map(parseTrackRow)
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
    title: entry.title.trim() || YOUTUBE_FALLBACK_TITLE,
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
    .map(parseTrackRow)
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
