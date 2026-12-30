export type RewardPriority = string;

export const PRIORITY_REWARD_POINTS = {
  low: 5,
  medium: 10,
  high: 15,
  urgent: 25,
  critical: 25,
} as const;

export const DEFAULT_TASK_ESTIMATED_MINUTES = 30;
export const DEFAULT_SUBTASK_ESTIMATED_MINUTES = 15;

const FOCUS_REWARD_ANCHORS = [
  { minutes: 0, coins: 0 },
  { minutes: 25, coins: 2 },
  { minutes: 50, coins: 5 },
  { minutes: 75, coins: 8 },
  { minutes: 100, coins: 12 },
] as const;

export const FOCUS_BONUS_MIN = 5;
export const FOCUS_BONUS_MAX = 15;
export const FOCUS_ROUNDS_PER_CYCLE = 4;
export const FOCUS_BONUS_COINS_PER_EXTRA_BLOCK = 4;
export const FOCUS_EXTRA_BLOCK_MINUTES = 25;
export const FOCUS_PAUSE_PENALTY_POINTS = 5;

export function getFocusPausePenaltyPoints(): number {
  const raw = process.env.NEXT_PUBLIC_FOCUS_PAUSE_PENALTY_POINTS;
  if (raw !== undefined && raw !== "") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) return Math.max(1, Math.round(parsed));
  }
  return FOCUS_PAUSE_PENALTY_POINTS;
}

export function getPriorityReward(priority: RewardPriority | null | undefined): number {
  const key = String(priority ?? "medium").trim().toLowerCase();
  if (key in PRIORITY_REWARD_POINTS) {
    return PRIORITY_REWARD_POINTS[key as keyof typeof PRIORITY_REWARD_POINTS];
  }
  return PRIORITY_REWARD_POINTS.medium;
}

export function getGiftFeeRate(amount: number): number {
  const safe = Math.max(0, Math.floor(Number.isFinite(amount) ? amount : 0));
  if (safe <= 15) return 0.30;
  if (safe <= 30) return 0.35;
  return 0.40;
}

export function calculateGiftFee(amount: number): number {
  const safe = Math.max(0, Math.floor(Number.isFinite(amount) ? amount : 0));
  if (safe <= 0) return 0;
  return Math.ceil(safe * getGiftFeeRate(safe));
}

export type GiftPreview = {
  amount: number;
  fee: number;
  totalDeducted: number;
  feeRate: number;
  balance: number;
  canAfford: boolean;
  shortfall: number;
};

export function buildGiftPreview(amount: number, balance: number): GiftPreview {
  const safeAmount = Math.max(0, Math.floor(Number.isFinite(amount) ? amount : 0));
  const safeBalance = Math.max(0, Math.floor(Number.isFinite(balance) ? balance : 0));
  const fee = calculateGiftFee(safeAmount);
  const totalDeducted = fee;
  return {
    amount: safeAmount,
    fee,
    totalDeducted,
    feeRate: getGiftFeeRate(safeAmount),
    balance: safeBalance,
    canAfford: safeAmount > 0 && safeBalance >= totalDeducted,
    shortfall: Math.max(0, totalDeducted - safeBalance),
  };
}

export function getFocusRewardForMinutes(minutes: number): number {
  const safe = Math.max(0, Number.isFinite(minutes) ? minutes : 0);
  if (safe <= 0) return 0;

  if (safe >= 100) {
    const extraMinutes = safe - 100;
    return (
      FOCUS_REWARD_ANCHORS[FOCUS_REWARD_ANCHORS.length - 1].coins +
      Math.round(
        (extraMinutes / FOCUS_EXTRA_BLOCK_MINUTES) * FOCUS_BONUS_COINS_PER_EXTRA_BLOCK
      )
    );
  }

  for (let i = 1; i < FOCUS_REWARD_ANCHORS.length; i += 1) {
    const prev = FOCUS_REWARD_ANCHORS[i - 1];
    const next = FOCUS_REWARD_ANCHORS[i];
    if (safe <= next.minutes) {
      const span = next.minutes - prev.minutes;
      const ratio = span > 0 ? (safe - prev.minutes) / span : 0;
      return Math.max(
        1,
        Math.round(prev.coins + ratio * (next.coins - prev.coins))
      );
    }
  }

  return FOCUS_REWARD_ANCHORS[FOCUS_REWARD_ANCHORS.length - 1].coins;
}

export type FocusStreakUpdate = {
  cumulativeFocusMinutes: number;
  totalValue: number;
  coinsAlreadyAwardedInStreak: number;
  delta: number;
};

export function getFocusStreakUpdate(
  previousMinutes: number,
  addedMinutes: number,
  coinsAlreadyAwarded: number
): FocusStreakUpdate {
  const safePrevious = Math.max(0, Number.isFinite(previousMinutes) ? previousMinutes : 0);
  const safeAdded = Math.max(0, Number.isFinite(addedMinutes) ? addedMinutes : 0);
  const cumulative = Math.round(safePrevious + safeAdded);
  const alreadyAwarded = Math.max(
    0,
    Math.round(Number.isFinite(coinsAlreadyAwarded) ? coinsAlreadyAwarded : 0)
  );
  const totalValue = getFocusRewardForMinutes(cumulative);
  const delta = Math.max(0, totalValue - alreadyAwarded);
  return {
    cumulativeFocusMinutes: cumulative,
    totalValue,
    coinsAlreadyAwardedInStreak: Math.max(alreadyAwarded, totalValue),
    delta,
  };
}

export function rollFourRoundBonus(random: () => number = Math.random): number {
  const roll = Number(random());
  const clamped = Number.isFinite(roll) ? Math.min(0.999999, Math.max(0, roll)) : 0;
  return FOCUS_BONUS_MIN + Math.floor(clamped * (FOCUS_BONUS_MAX - FOCUS_BONUS_MIN + 1));
}

export function resolveEstimatedMinutes(
  value: number | string | null | undefined,
  fallback: number
): number {
  const parsed =
    typeof value === "string"
      ? value.trim()
        ? parseInt(value, 10)
        : NaN
      : Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.max(1, Math.round(parsed));
}

export function getTaskEstimatedMinutes(value: number | string | null | undefined): number {
  return resolveEstimatedMinutes(value, DEFAULT_TASK_ESTIMATED_MINUTES);
}

export function getSubtaskEstimatedMinutes(value: number | string | null | undefined): number {
  return resolveEstimatedMinutes(value, DEFAULT_SUBTASK_ESTIMATED_MINUTES);
}

export type TimedRewardTier = "early" | "on_time" | "overtime";

export type TimedRewardResult = {
  basePoints: number;
  estimatedMinutes: number;
  elapsedMinutes: number;
  multiplier: number;
  reward: number;
  tier: TimedRewardTier;
  label: string;
};

export function calculateTimedReward(
  basePoints: number,
  estimatedMinutes: number | string | null | undefined,
  elapsedMinutes: number
): TimedRewardResult {
  const base = Math.max(1, Math.round(Number.isFinite(basePoints) ? basePoints : 0));
  const estimated = resolveEstimatedMinutes(estimatedMinutes, DEFAULT_TASK_ESTIMATED_MINUTES);
  const elapsed = Math.max(0, Number.isFinite(elapsedMinutes) ? elapsedMinutes : 0);

  if (elapsed <= 0.85 * estimated) {
    return {
      basePoints: base,
      estimatedMinutes: estimated,
      elapsedMinutes: elapsed,
      multiplier: 1.35,
      reward: Math.ceil(base * 1.35),
      tier: "early",
      label: "Finished early! +35% bonus",
    };
  }

  if (elapsed <= 1.10 * estimated) {
    return {
      basePoints: base,
      estimatedMinutes: estimated,
      elapsedMinutes: elapsed,
      multiplier: 1,
      reward: base,
      tier: "on_time",
      label: "On time!",
    };
  }

  const ratio = elapsed / estimated;
  const scaled = 1.10 / ratio;
  const multiplier = Math.max(0.4, scaled);
  const floor = Math.max(1, Math.ceil(base * 0.4));
  const reward = Math.max(floor, Math.floor(base * multiplier));

  return {
    basePoints: base,
    estimatedMinutes: estimated,
    elapsedMinutes: elapsed,
    multiplier,
    reward,
    tier: "overtime",
    label: "Overtime — reduced reward",
  };
}

export function elapsedMinutesSince(
  startedAt: string | null | undefined,
  now = Date.now()
): number {
  if (!startedAt) return 0;
  const started = Date.parse(startedAt);
  if (!Number.isFinite(started)) return 0;
  return Math.max(0, (now - started) / 60000);
}

export function elapsedSecondsSince(
  startedAt: string | null | undefined,
  now = Date.now()
): number {
  return Math.max(0, Math.floor(elapsedMinutesSince(startedAt, now) * 60));
}

export function formatElapsedClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const minutes = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
