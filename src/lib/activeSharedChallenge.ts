"use client";

export type ActiveSharedChallengeSnapshot = {
  id: string;
  mode: "friendly" | "wager";
  title: string | null;
  durationMinutes: number;
  startsAt: string | null;
  endsAt: string | null;
  partnerId: string;
  partnerName: string;
  partnerStatus: string;
  ownStatus: string;
  stake: number;
};

let current: ActiveSharedChallengeSnapshot | null = null;
const listeners = new Set<() => void>();

function sameSnapshot(
  a: ActiveSharedChallengeSnapshot | null,
  b: ActiveSharedChallengeSnapshot | null
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    a.mode === b.mode &&
    a.title === b.title &&
    a.durationMinutes === b.durationMinutes &&
    a.startsAt === b.startsAt &&
    a.endsAt === b.endsAt &&
    a.partnerId === b.partnerId &&
    a.partnerName === b.partnerName &&
    a.partnerStatus === b.partnerStatus &&
    a.ownStatus === b.ownStatus &&
    a.stake === b.stake
  );
}

export function getActiveSharedChallenge(): ActiveSharedChallengeSnapshot | null {
  return current;
}

export function subscribeActiveSharedChallenge(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setActiveSharedChallenge(next: ActiveSharedChallengeSnapshot | null): void {
  if (sameSnapshot(current, next)) return;
  current = next;
  for (const listener of listeners) listener();
}
