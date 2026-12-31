export type YTPlayerStateValue = -1 | 0 | 1 | 2 | 3 | 5;

export type YTPlaylistOptions = {
  list: string;
  listType?: "playlist";
  index?: number;
  startSeconds?: number;
};

export type YTPlayerLike = {
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  loadVideoById: (videoId: string, startSeconds?: number) => void;
  cueVideoById: (videoId: string, startSeconds?: number) => void;
  loadPlaylist?: (options: YTPlaylistOptions) => void;
  cuePlaylist?: (options: YTPlaylistOptions) => void;
  nextVideo?: () => void;
  previousVideo?: () => void;
  playVideoAt?: (index: number) => void;
  setShuffle?: (shuffle: boolean) => void;
  setLoop?: (loop: boolean) => void;
  setPlaybackQuality?: (quality: string) => void;
  getPlaylist?: () => string[];
  getPlaylistIndex?: () => number;
  getVideoData?: () => { video_id?: string; title?: string } | undefined;
  getPlayerState?: () => number;
  getCurrentTime?: () => number;
  getDuration?: () => number;
  setVolume?: (volume: number) => void;
  getVolume?: () => number;
  destroy?: () => void;
};

type YTPlayerEvent = {
  target: YTPlayerLike;
  data?: number;
};

type YTPlayerOptions = {
  width?: string | number;
  height?: string | number;
  videoId?: string;
  playerVars?: Record<string, string | number>;
  events?: {
    onReady?: (event: YTPlayerEvent) => void;
    onStateChange?: (event: YTPlayerEvent) => void;
    onError?: (event: YTPlayerEvent) => void;
  };
};

type YTNamespace = {
  Player: new (element: HTMLElement, options: YTPlayerOptions) => YTPlayerLike;
  PlayerState: {
    UNSTARTED: -1;
    ENDED: 0;
    PLAYING: 1;
    PAUSED: 2;
    BUFFERING: 3;
    CUED: 5;
  };
};

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const YT_SCRIPT_ID = "mf-youtube-iframe-api";
const YT_SCRIPT_SRC = "https://www.youtube.com/iframe_api";
let apiPromise: Promise<YTNamespace> | null = null;

export function isYouTubeIframeApiLoaded(): boolean {
  return typeof window !== "undefined" && Boolean(window.YT?.Player);
}

export function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("YouTube IFrame API requires a browser."));
  }
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;

  apiPromise = new Promise<YTNamespace>((resolve, reject) => {
    let settled = false;
    let timeoutId = 0;

    const finish = () => {
      if (settled) return;
      if (!window.YT?.Player) return;
      settled = true;
      window.clearTimeout(timeoutId);
      resolve(window.YT);
    };

    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      apiPromise = null;
      reject(new Error(message));
    };

    const previousReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      try {
        previousReady?.();
      } catch {
        // Ignore a previous handler failing; the API itself is still usable.
      }
      finish();
    };

    let script = document.getElementById(YT_SCRIPT_ID) as
      | HTMLScriptElement
      | null;
    if (!script) {
      script = document.createElement("script");
      script.id = YT_SCRIPT_ID;
      script.src = YT_SCRIPT_SRC;
      script.async = true;
      script.onerror = () => fail("Could not load the YouTube IFrame API.");
      document.head.appendChild(script);
    }

    timeoutId = window.setTimeout(() => {
      if (window.YT?.Player) finish();
      else fail("YouTube IFrame API timed out. Check your connection.");
    }, 15000);
  });

  return apiPromise;
}

export function createYouTubePlayer(
  element: HTMLElement,
  callbacks: {
    onReady?: (player: YTPlayerLike) => void;
    onStateChange?: (state: number) => void;
    onError?: (code: number) => void;
  }
): Promise<YTPlayerLike> {
  return loadYouTubeIframeApi().then(
    (YT) =>
      new Promise<YTPlayerLike>((resolve, reject) => {
        let settled = false;
        let player: YTPlayerLike;

        const timeoutId = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(new Error("YouTube player timed out while starting."));
        }, 12000);

        try {
          player = new YT.Player(element, {
            width: "200",
            height: "112",
            videoId: "",
            playerVars: {
              autoplay: 0,
              controls: 0,
              disablekb: 1,
              fs: 0,
              playsinline: 1,
              rel: 0,
              modestbranding: 1,
              origin: window.location.origin,
            },
            events: {
              onReady: () => {
                if (settled) return;
                settled = true;
                window.clearTimeout(timeoutId);
                callbacks.onReady?.(player);
                resolve(player);
              },
              onStateChange: (event) => {
                callbacks.onStateChange?.(event.data ?? -1);
              },
              onError: (event) => {
                callbacks.onError?.(event.data ?? 150);
              },
            },
          });
        } catch (error) {
          window.clearTimeout(timeoutId);
          reject(
            error instanceof Error
              ? error
              : new Error("Could not create the YouTube player.")
          );
        }
      })
  );
}
