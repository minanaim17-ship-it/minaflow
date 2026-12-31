import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LIST_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const DEFAULT_PLAYLIST_TITLE = "YouTube Playlist";
const DEFAULT_TRACK_TITLE = "YouTube video";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

type PlaylistTrack = {
  youtubeId: string;
  title: string;
};

type PlaylistResult = {
  playlistTitle: string;
  tracks: PlaylistTrack[];
};

type YouTubeApiPlaylistItemsResponse = {
  items?: Array<{
    snippet?: {
      title?: string;
      resourceId?: { videoId?: string };
    };
  }>;
  nextPageToken?: string;
};

type YouTubeApiPlaylistResponse = {
  items?: Array<{
    snippet?: { title?: string };
  }>;
};

function decodeHtmlEntities(value: string): string {
  return value.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp);/g,
    (entity) => {
      const body = entity.slice(1, -1);
      if (body.startsWith("#")) {
        const isHex = body[1]?.toLowerCase() === "x";
        const codePoint = Number.parseInt(
          body.slice(isHex ? 2 : 1),
          isHex ? 16 : 10
        );
        if (
          Number.isFinite(codePoint) &&
          codePoint > 0 &&
          codePoint <= 0x10ffff
        ) {
          try {
            return String.fromCodePoint(codePoint);
          } catch {
            return entity;
          }
        }
        return entity;
      }
      switch (body.toLowerCase()) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        case "nbsp":
          return " ";
        default:
          return entity;
      }
    }
  );
}

function stripCdata(value: string): string {
  const trimmed = value.trim();
  const match = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(trimmed);
  return match ? match[1] : trimmed;
}

function cleanYouTubeTitle(raw: string): string {
  const decoded = decodeHtmlEntities(stripCdata(raw));
  return decoded.replace(/\s*-\s*YouTube\s*$/i, "").trim();
}

function extractText(value: unknown, depth = 0): string | null {
  if (depth > 6) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (!value || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    const joined = value
      .map((item) => extractText(item, depth + 1) ?? "")
      .join("")
      .trim();
    return joined || null;
  }
  const record = value as Record<string, unknown>;
  for (const key of [
    "simpleText",
    "content",
    "text",
    "title",
    "dynamicTextViewModel",
  ]) {
    const candidate = record[key];
    if (typeof candidate === "string") {
      const trimmed = candidate.trim();
      if (trimmed) return trimmed;
    } else if (candidate && typeof candidate === "object") {
      const nested = extractText(candidate, depth + 1);
      if (nested) return nested;
    }
  }
  if (Array.isArray(record.runs)) {
    const joined = record.runs
      .map((run) => {
        if (!run || typeof run !== "object") return "";
        const text = (run as Record<string, unknown>).text;
        return typeof text === "string" ? text : "";
      })
      .join("")
      .trim();
    if (joined) return joined;
  }
  return null;
}

function findFirstByKey(node: unknown, key: string): unknown | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findFirstByKey(item, key);
      if (found !== null && found !== undefined) return found;
    }
    return null;
  }
  const record = node as Record<string, unknown>;
  if (Object.prototype.hasOwnProperty.call(record, key)) return record[key];
  for (const value of Object.values(record)) {
    const found = findFirstByKey(value, key);
    if (found !== null && found !== undefined) return found;
  }
  return null;
}

function findBalancedJsonObject(source: string, startBrace: number): unknown | null {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = startBrace; index < source.length; index += 1) {
    const char = source[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(source.slice(startBrace, index + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function extractYtInitialData(html: string): unknown | null {
  const patterns = [
    /ytInitialData\s*=\s*\{/,
    /ytInitialData"?\]\s*=\s*\{/,
    /"ytInitialData"\s*:\s*\{/,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(html);
    if (!match) continue;
    const braceIndex = html.indexOf("{", match.index);
    if (braceIndex < 0) continue;
    const parsed = findBalancedJsonObject(html, braceIndex);
    if (parsed) return parsed;
  }
  return null;
}

function extractHtmlMetaTitle(html: string): string | null {
  const metaPatterns = [
    /<meta[^>]+(?:property|name)=["']og:title["'][^>]*content=["']([^"']*)["'][^>]*>/i,
    /<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']og:title["'][^>]*>/i,
  ];
  for (const pattern of metaPatterns) {
    const match = pattern.exec(html);
    if (match?.[1]) {
      const title = cleanYouTubeTitle(match[1]);
      if (title) return title;
    }
  }
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (titleMatch?.[1]) {
    const title = cleanYouTubeTitle(titleMatch[1]);
    if (title) return title;
  }
  return null;
}

function extractPlaylistTitleFromData(data: unknown): string | null {
  for (const key of [
    "playlistMetadataRenderer",
    "playlistHeaderRenderer",
    "pageHeaderViewModel",
  ]) {
    const node = findFirstByKey(data, key);
    if (!node || typeof node !== "object") continue;
    const title = extractText((node as Record<string, unknown>).title);
    if (title) return cleanYouTubeTitle(title);
  }
  return null;
}

function collectTracksFromNode(
  node: unknown,
  tracks: PlaylistTrack[],
  seen: Set<string>,
  includeGenericVideoRenderer: boolean
) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectTracksFromNode(item, tracks, seen, includeGenericVideoRenderer);
    }
    return;
  }
  const record = node as Record<string, unknown>;

  const playlistVideo = record.playlistVideoRenderer;
  if (playlistVideo && typeof playlistVideo === "object") {
    const renderer = playlistVideo as Record<string, unknown>;
    const videoId =
      typeof renderer.videoId === "string" ? renderer.videoId.trim() : "";
    if (VIDEO_ID_PATTERN.test(videoId) && !seen.has(videoId)) {
      seen.add(videoId);
      tracks.push({
        youtubeId: videoId,
        title: extractText(renderer.title)?.trim() || DEFAULT_TRACK_TITLE,
      });
    }
  }

  const panelVideo = record.playlistPanelVideoRenderer;
  if (panelVideo && typeof panelVideo === "object") {
    const renderer = panelVideo as Record<string, unknown>;
    const videoId =
      typeof renderer.videoId === "string" ? renderer.videoId.trim() : "";
    if (VIDEO_ID_PATTERN.test(videoId) && !seen.has(videoId)) {
      seen.add(videoId);
      tracks.push({
        youtubeId: videoId,
        title: extractText(renderer.title)?.trim() || DEFAULT_TRACK_TITLE,
      });
    }
  }

  const lockup = record.lockupViewModel;
  if (lockup && typeof lockup === "object") {
    const lockupRecord = lockup as Record<string, unknown>;
    const contentId =
      typeof lockupRecord.contentId === "string"
        ? lockupRecord.contentId.trim()
        : "";
    const contentType =
      typeof lockupRecord.contentType === "string"
        ? lockupRecord.contentType.toUpperCase()
        : "";
    if (
      VIDEO_ID_PATTERN.test(contentId) &&
      !contentType.includes("PLAYLIST") &&
      !seen.has(contentId)
    ) {
      let title = extractText(lockupRecord.title);
      if (!title) {
        const metadata = lockupRecord.metadata;
        const metadataViewModel =
          metadata && typeof metadata === "object"
            ? findFirstByKey(metadata, "lockupMetadataViewModel")
            : null;
        if (metadataViewModel && typeof metadataViewModel === "object") {
          title = extractText(
            (metadataViewModel as Record<string, unknown>).title
          );
        }
      }
      seen.add(contentId);
      tracks.push({
        youtubeId: contentId,
        title: title?.trim() || DEFAULT_TRACK_TITLE,
      });
    }
  }

  if (includeGenericVideoRenderer) {
    const video = record.videoRenderer;
    if (video && typeof video === "object") {
      const renderer = video as Record<string, unknown>;
      const videoId =
        typeof renderer.videoId === "string" ? renderer.videoId.trim() : "";
      if (VIDEO_ID_PATTERN.test(videoId) && !seen.has(videoId)) {
        seen.add(videoId);
        tracks.push({
          youtubeId: videoId,
          title: extractText(renderer.title)?.trim() || DEFAULT_TRACK_TITLE,
        });
      }
    }
  }

  for (const value of Object.values(record)) {
    collectTracksFromNode(value, tracks, seen, includeGenericVideoRenderer);
  }
}

async function fetchText(url: string, timeoutMs = 12000): Promise<string> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      cache: "no-store",
      headers: {
        "User-Agent": USER_AGENT,
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`YouTube responded with ${response.status}.`);
    }
    return await response.text();
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchJson<T>(url: string, timeoutMs = 12000): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      cache: "no-store",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`YouTube API responded with ${response.status}.`);
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchFromApi(
  listId: string,
  apiKey: string
): Promise<PlaylistResult> {
  let playlistTitle = "";
  try {
    const metaParams = new URLSearchParams({
      part: "snippet",
      id: listId,
      key: apiKey,
    });
    const meta = await fetchJson<YouTubeApiPlaylistResponse>(
      `https://www.googleapis.com/youtube/v3/playlists?${metaParams.toString()}`
    );
    const rawTitle = meta.items?.[0]?.snippet?.title;
    if (typeof rawTitle === "string" && rawTitle.trim()) {
      playlistTitle = rawTitle.trim();
    }
  } catch {
    // Playlist title is optional; tracks can still be returned.
  }

  const tracks: PlaylistTrack[] = [];
  const seen = new Set<string>();
  let pageToken = "";
  let pages = 0;
  do {
    const params = new URLSearchParams({
      part: "snippet",
      playlistId: listId,
      maxResults: "50",
      key: apiKey,
    });
    if (pageToken) params.set("pageToken", pageToken);
    const data = await fetchJson<YouTubeApiPlaylistItemsResponse>(
      `https://www.googleapis.com/youtube/v3/playlistItems?${params.toString()}`
    );
    const items = Array.isArray(data.items) ? data.items : [];
    for (const item of items) {
      const snippet = item?.snippet;
      const videoId =
        typeof snippet?.resourceId?.videoId === "string"
          ? snippet.resourceId.videoId.trim()
          : "";
      if (!VIDEO_ID_PATTERN.test(videoId) || seen.has(videoId)) continue;
      seen.add(videoId);
      const title =
        typeof snippet?.title === "string" && snippet.title.trim()
          ? snippet.title.trim()
          : DEFAULT_TRACK_TITLE;
      tracks.push({ youtubeId: videoId, title });
    }
    pageToken = typeof data.nextPageToken === "string" ? data.nextPageToken : "";
    pages += 1;
  } while (pageToken && pages < 20);

  return {
    playlistTitle: playlistTitle || DEFAULT_PLAYLIST_TITLE,
    tracks,
  };
}

async function fetchFromPage(listId: string): Promise<PlaylistResult> {
  const html = await fetchText(
    `https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`
  );
  const data = extractYtInitialData(html);
  const tracks: PlaylistTrack[] = [];
  if (data) {
    const seen = new Set<string>();
    const listRenderer = findFirstByKey(data, "playlistVideoListRenderer");
    if (listRenderer) {
      collectTracksFromNode(listRenderer, tracks, seen, true);
    }
    if (!tracks.length) {
      collectTracksFromNode(data, tracks, seen, false);
    }
  }
  const title =
    (data ? extractPlaylistTitleFromData(data) : null) ||
    extractHtmlMetaTitle(html) ||
    "";
  return { playlistTitle: title, tracks };
}

async function fetchFromRss(listId: string): Promise<PlaylistResult> {
  const xml = await fetchText(
    `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(listId)}`
  );
  const tracks: PlaylistTrack[] = [];
  const seen = new Set<string>();
  const entryPattern = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let match: RegExpExecArray | null;
  while ((match = entryPattern.exec(xml))) {
    const entry = match[1];
    const idMatch = /<yt:videoId\b[^>]*>([\s\S]*?)<\/yt:videoId>/i.exec(entry);
    if (!idMatch) continue;
    const videoId = stripCdata(idMatch[1]).trim();
    if (!VIDEO_ID_PATTERN.test(videoId) || seen.has(videoId)) continue;
    seen.add(videoId);
    const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(entry);
    const title = titleMatch ? cleanYouTubeTitle(titleMatch[1]) : "";
    tracks.push({
      youtubeId: videoId,
      title: title || DEFAULT_TRACK_TITLE,
    });
  }
  let playlistTitle = "";
  const feedTitleMatch = /<feed\b[\s\S]*?<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(
    xml
  );
  if (feedTitleMatch?.[1]) {
    playlistTitle = cleanYouTubeTitle(feedTitleMatch[1]);
  }
  return { playlistTitle, tracks };
}

async function fetchPlaylist(listId: string): Promise<PlaylistResult> {
  let title = "";
  let anySuccess = false;
  const apiKey = process.env.YOUTUBE_API_KEY?.trim();

  if (apiKey) {
    try {
      const apiResult = await fetchFromApi(listId, apiKey);
      anySuccess = true;
      if (
        apiResult.playlistTitle &&
        apiResult.playlistTitle !== DEFAULT_PLAYLIST_TITLE
      ) {
        title = apiResult.playlistTitle;
      }
      if (apiResult.tracks.length) {
        return {
          playlistTitle:
            apiResult.playlistTitle || title || DEFAULT_PLAYLIST_TITLE,
          tracks: apiResult.tracks,
        };
      }
    } catch {
      // Fall back to the public page and RSS feed.
    }
  }

  try {
    const page = await fetchFromPage(listId);
    anySuccess = true;
    if (page.playlistTitle) title = page.playlistTitle;
    if (page.tracks.length) {
      return {
        playlistTitle: page.playlistTitle || title || DEFAULT_PLAYLIST_TITLE,
        tracks: page.tracks,
      };
    }
  } catch {
    // Fall back to the public RSS feed.
  }

  try {
    const rss = await fetchFromRss(listId);
    anySuccess = true;
    if (!title && rss.playlistTitle) title = rss.playlistTitle;
    if (rss.tracks.length) {
      return {
        playlistTitle: title || rss.playlistTitle || DEFAULT_PLAYLIST_TITLE,
        tracks: rss.tracks,
      };
    }
  } catch {
    // No source could be reached.
  }

  if (!anySuccess) {
    throw new Error("Could not load YouTube playlist.");
  }
  return { playlistTitle: title || DEFAULT_PLAYLIST_TITLE, tracks: [] };
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const listId = searchParams.get("list") ?? "";
  if (!listId || listId.length > 128 || !LIST_ID_PATTERN.test(listId)) {
    return NextResponse.json(
      { error: "Invalid YouTube playlist id." },
      { status: 400 }
    );
  }

  try {
    const result = await fetchPlaylist(listId);
    return NextResponse.json(result, {
      headers: {
        "Cache-Control":
          "public, max-age=300, s-maxage=300, stale-while-revalidate=600",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Could not load YouTube playlist tracks." },
      { status: 502 }
    );
  }
}
