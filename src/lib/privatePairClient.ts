"use client";

import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAuthUser } from "@/lib/useAuthUser";
import {
  SCREAM_COOLDOWN_MS,
  isPrivatePairEmail,
  isPrivatePairPair,
} from "@/lib/privatePairConfig";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SCREAM_COOLDOWN_KEY = "minaflow.privatePair.screamCooldown.v1";

const pairCache = new Map<string, boolean>();

export async function isCurrentUserPrivatePairMember(): Promise<boolean> {
  try {
    const sb = supabaseBrowser();
    const { data, error } = await sb.auth.getUser();
    if (error || !data.user) return false;
    return isPrivatePairEmail(data.user.email);
  } catch {
    return false;
  }
}

export function usePrivatePairMember(): boolean {
  const { email, ready } = useAuthUser();
  return ready && isPrivatePairEmail(email);
}

export async function isPrivatePairWith(targetUserId: string): Promise<boolean> {
  const target = targetUserId.trim();
  if (!UUID_RE.test(target)) return false;
  try {
    const sb = supabaseBrowser();
    const { data: authData, error: authError } = await sb.auth.getUser();
    const user = authData.user;
    if (authError || !user || user.id === target) return false;
    const cacheKey = `${user.id}:${target}`;
    const cached = pairCache.get(cacheKey);
    if (cached !== undefined) return cached;

    const { data, error } = await sb.rpc("is_private_pair", { p_other: target });
    let allowed: boolean | null = error ? null : data === true;
    if (error) {
      const { data: profile, error: profileError } = await sb
        .from("profiles")
        .select("email")
        .eq("user_id", target)
        .maybeSingle();
      if (!profileError) {
        allowed = isPrivatePairPair(
          user.email,
          (profile as { email?: string | null } | null)?.email
        );
      }
    }
    // Don't cache transient lookup failures as a permanent "no".
    if (allowed === null) return false;
    pairCache.set(cacheKey, allowed);
    return allowed;
  } catch {
    return false;
  }
}

export function usePrivatePair(targetUserId: string | null | undefined): boolean {
  const [allowed, setAllowed] = useState(false);
  const target = (targetUserId ?? "").trim();

  useEffect(() => {
    let active = true;
    setAllowed(false);
    if (!target) return;
    void isPrivatePairWith(target).then((result) => {
      if (active) setAllowed(result);
    });
    return () => {
      active = false;
    };
  }, [target]);

  return allowed;
}

function readScreamCooldownMap(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(SCREAM_COOLDOWN_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const map: Record<string, number> = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const expiresAt = Number(value);
      if (id && Number.isFinite(expiresAt)) map[id] = expiresAt;
    }
    return map;
  } catch {
    return {};
  }
}

function writeScreamCooldownMap(map: Record<string, number>): void {
  if (typeof window === "undefined") return;
  try {
    const now = Date.now();
    const pruned: Record<string, number> = {};
    for (const [id, expiresAt] of Object.entries(map)) {
      if (expiresAt > now) pruned[id] = expiresAt;
    }
    window.localStorage.setItem(SCREAM_COOLDOWN_KEY, JSON.stringify(pruned));
  } catch {
    // The live component timer still enforces the cooldown for this session.
  }
}

export function getScreamCooldownRemaining(targetUserId: string, now = Date.now()): number {
  const id = targetUserId.trim();
  if (!id) return 0;
  const map = readScreamCooldownMap();
  const expiresAt = map[id] ?? 0;
  const remaining = expiresAt - now;
  if (remaining <= 0) {
    if (expiresAt) {
      delete map[id];
      writeScreamCooldownMap(map);
    }
    return 0;
  }
  return remaining;
}

export function setScreamCooldownExpiresAt(
  targetUserId: string,
  expiresAt: number,
  now = Date.now()
): number {
  const id = targetUserId.trim();
  if (!id || !Number.isFinite(expiresAt)) return 0;
  const map = readScreamCooldownMap();
  map[id] = expiresAt;
  writeScreamCooldownMap(map);
  return Math.max(0, expiresAt - now);
}

export function startScreamCooldown(targetUserId: string, now = Date.now()): number {
  return setScreamCooldownExpiresAt(targetUserId, now + SCREAM_COOLDOWN_MS, now);
}

export async function reconcileScreamCooldown(targetUserId: string): Promise<number> {
  const target = targetUserId.trim();
  const localRemaining = getScreamCooldownRemaining(target);
  if (!UUID_RE.test(target)) return localRemaining;
  try {
    const sb = supabaseBrowser();
    const { data: authData, error: authError } = await sb.auth.getUser();
    const uid = authData.user?.id;
    if (authError || !uid) return localRemaining;
    const { data, error } = await sb
      .from("friend_interactions")
      .select("created_at")
      .eq("sender_id", uid)
      .eq("target_user_id", target)
      .eq("type", "scream")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return localRemaining;
    const createdAt =
      typeof (data as { created_at?: unknown }).created_at === "string"
        ? Date.parse((data as { created_at: string }).created_at)
        : NaN;
    if (!Number.isFinite(createdAt)) return localRemaining;
    const expiresAt = createdAt + SCREAM_COOLDOWN_MS;
    const remaining = expiresAt - Date.now();
    if (remaining > localRemaining) {
      return setScreamCooldownExpiresAt(target, expiresAt);
    }
    return localRemaining;
  } catch {
    return localRemaining;
  }
}
