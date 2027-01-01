export const ALLOWED_PAIR_EMAILS = [
  "naimmina464@gmail.com",
  "claraaa17aa@gmail.com",
] as const;

export const PRIVATE_PAIR_ACTIONS = ["scream", "coffee", "celebrate"] as const;
export type PrivatePairAction = (typeof PRIVATE_PAIR_ACTIONS)[number];

export const SCREAM_COOLDOWN_MS = 60 * 60 * 1000;
export const PRIVATE_PAIR_EFFECT_DURATION_MS = 3200;

function soundUrl(filename: string): string {
  return `/sounds/${encodeURIComponent(filename)}`;
}

export const PRIVATE_NUDGE_DEFAULT_URL = soundUrl("ذاكر.m4a");
export const NUDGE_ALTERNATE_DEFAULT_URL = soundUrl("محمود.mp3");
export const SCREAM_DEFAULT_URL = soundUrl("صياح.mp3");
export const CELEBRATE_DEFAULT_URLS = [
  soundUrl("احتفال1.m4a"),
  soundUrl("احتفال2.m4a"),
] as const;
export const COFFEE_DEFAULT_URL = soundUrl("حبيبتي.m4a");
export const COINS_DEFAULT_URL = soundUrl("شحت.m4a");
export const SCREAM_DEFAULT_FILENAME = "صياح.mp3";
export const COFFEE_DEFAULT_FILENAME = "حبيبتي.m4a";
export const COINS_DEFAULT_FILENAME = "شحت.m4a";
export const COFFEE_BREAK_ASSET_URL = "/assets/coffee-break.png";

export function normalizePairEmail(email: string | null | undefined): string {
  return (email ?? "").trim().toLowerCase();
}

export function isPrivatePairEmail(email: string | null | undefined): boolean {
  const normalized = normalizePairEmail(email);
  return (ALLOWED_PAIR_EMAILS as readonly string[]).includes(normalized);
}

export function isPrivatePairPair(
  firstEmail: string | null | undefined,
  secondEmail: string | null | undefined
): boolean {
  const first = normalizePairEmail(firstEmail);
  const second = normalizePairEmail(secondEmail);
  if (!first || !second || first === second) return false;
  return (
    (ALLOWED_PAIR_EMAILS as readonly string[]).includes(first) &&
    (ALLOWED_PAIR_EMAILS as readonly string[]).includes(second)
  );
}

export function isPrivatePairAction(value: unknown): value is PrivatePairAction {
  return (
    typeof value === "string" &&
    (PRIVATE_PAIR_ACTIONS as readonly string[]).includes(value)
  );
}
