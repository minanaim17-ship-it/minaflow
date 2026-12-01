type Entry<T> = { at: number; data: T };

const MAX_AGE = 1000 * 60 * 60 * 12;

export function readCache<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem("mf:" + key);
    if (!raw) return null;
    const entry = JSON.parse(raw) as Entry<T>;
    if (!entry || typeof entry.at !== "number") return null;
    if (Date.now() - entry.at > MAX_AGE) return null;
    return entry.data;
  } catch {
    return null;
  }
}

export function writeCache(key: string, data: unknown) {
  if (typeof window === "undefined") return;
  try {
    const entry: Entry<unknown> = { at: Date.now(), data };
    localStorage.setItem("mf:" + key, JSON.stringify(entry));
  } catch {
    /* quota or private mode */
  }
}
