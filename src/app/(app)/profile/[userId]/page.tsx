"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import Avatar from "@/components/Avatar";
import GiftComposer from "@/components/GiftComposer";
import { ChevronLeftIcon, EditIcon } from "@/components/Icons";
import { PetAvatar, getPetOption, isBundoqPixelPet, isMyDogPet } from "@/components/CompanionPet";
import SupportPanel, { FocusingNowBadge } from "@/components/SupportPanel";
import { openProfileModal } from "@/lib/gamification";
import {
  fetchFriendProfile,
  isFocusingNow,
  sendInteraction,
  subscribeSocialUpdates,
  type FriendProfileData,
  type PersonSummary,
  type ProfileRecord,
} from "@/lib/social";

function timeAgo(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diff = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  try {
    return new Date(ts).toLocaleDateString();
  } catch {
    return "";
  }
}

function personName(
  people: Record<string, PersonSummary>,
  id: string,
  profile: ProfileRecord,
  viewerId: string
): string {
  if (id === profile.user_id) return profile.display_name;
  if (id === viewerId) return "You";
  return people[id]?.display_name ?? "A friend";
}

export default function FriendProfilePage() {
  const params = useParams<{ userId: string | string[] }>();
  const rawParam = params?.userId;
  const userId = Array.isArray(rawParam) ? rawParam[0] : rawParam ?? "";

  const [data, setData] = useState<FriendProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [supportBusy, setSupportBusy] = useState(false);

  const load = useCallback(
    async (silent = false, targetId = userId) => {
      if (!targetId) {
        setError("Profile not found.");
        setLoading(false);
        return;
      }
      if (silent) setRefreshing(true);
      else setLoading(true);
      const res = await fetchFriendProfile(targetId);
      if (res.error || !res.data) {
        setError(res.error ?? "Could not load that profile.");
        if (!silent) setData(null);
      } else {
        setError(null);
        setData(res.data);
      }
      setLoading(false);
      setRefreshing(false);
    },
    [userId]
  );

  useEffect(() => {
    setData(null);
    setNotice(null);
    void load();
  }, [load]);

  useEffect(() => {
    return subscribeSocialUpdates(() => {
      void load(true);
    });
  }, [load]);

  async function handleQuickSupport() {
    if (!data || data.isSelf || supportBusy) return;
    setSupportBusy(true);
    setNotice(null);
    const err = await sendInteraction({
      targetUserId: data.profile.user_id,
      type: "reaction",
      emoji: "💪",
    });
    setSupportBusy(false);
    if (err) {
      setError(err);
      return;
    }
    setNotice(`Support sent to ${data.profile.display_name} 💪`);
    void load(true);
  }

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="skeleton h-40 rounded-3xl" />
        <div className="skeleton h-24 rounded-2xl" />
        <div className="grid gap-4 md:grid-cols-2">
          <div className="skeleton h-36 rounded-2xl" />
          <div className="skeleton h-36 rounded-2xl" />
        </div>
        <div className="skeleton h-44 rounded-2xl" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="space-y-4">
        <Link href="/leaderboard" className="btn-secondary text-xs">
          <ChevronLeftIcon className="h-3.5 w-3.5" />
          Back to Friends
        </Link>
        <div className="card py-10 text-center">
          <div className="text-sm font-semibold text-white">Profile unavailable</div>
          <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-mute">
            {error ?? "This profile is only visible to accepted friends."}
          </p>
        </div>
      </div>
    );
  }

  const { profile, viewerId, isSelf, stats, wallet, badges, gifts, interactions, people } = data;
  const pet = getPetOption(profile.pet_type);
  const dogPoseActive = isMyDogPet(profile.pet_type);
  const pixelDogActive = isBundoqPixelPet(profile.pet_type);
  const exclusivePoseActive = dogPoseActive || pixelDogActive;
  const customPetPhoto = exclusivePoseActive ? null : profile.pet_image_url;
  const petDisplayName = pixelDogActive ? pet.label : profile.pet_name;
  const focusing = isFocusingNow(profile);
  const unlockedCount = badges.filter((b) => b.unlocked).length;

  const metric = (label: string, value: string, hint?: string) => (
    <div className="rounded-xl border border-white/5 bg-surface/60 p-3">
      <div className="text-[10px] font-medium uppercase tracking-wide text-mute">{label}</div>
      <div className="mt-1 text-lg font-bold tabular-nums text-white">{value}</div>
      {hint && <div className="mt-0.5 text-[10px] text-mute">{hint}</div>}
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Cover + identity */}
      <div className="relative h-36 overflow-hidden rounded-3xl border border-white/10 bg-card sm:h-44">
        {profile.cover_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={profile.cover_url}
            alt={`${profile.display_name}'s cover photo`}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="relative h-full w-full bg-gradient-to-br from-accent/35 via-purple-500/15 to-indigo-500/10">
            <div className="pointer-events-none absolute -left-10 -top-12 h-40 w-40 rounded-full bg-accent/20 blur-2xl" />
            <div className="pointer-events-none absolute -bottom-16 right-4 h-44 w-44 rounded-full bg-indigo-400/15 blur-2xl" />
          </div>
        )}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-bg/90 via-bg/20 to-transparent" />
        <Link
          href="/leaderboard"
          className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full border border-white/10 bg-bg/70 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 backdrop-blur-md transition hover:border-accent/40 hover:text-white"
        >
          <ChevronLeftIcon className="h-3.5 w-3.5" />
          Friends
        </Link>
        {isSelf && (
          <span className="absolute right-3 top-3 rounded-full border border-accent/40 bg-accent/20 px-2.5 py-1 text-[10px] font-semibold text-accentLight backdrop-blur-md">
            Your profile
          </span>
        )}
      </div>

      <div className="card relative -mt-12 mx-2 p-4 sm:mx-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="-mt-12 shrink-0">
            <Avatar
              src={profile.avatar_url}
              name={profile.display_name}
              size={84}
              className="ring-4 ring-card"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-xl font-bold tracking-tight text-white sm:text-2xl">
                {profile.display_name}
              </h1>
              {isSelf && (
                <span className="rounded-full border border-accent/40 bg-accent/20 px-2 py-0.5 text-[10px] font-semibold text-accentLight">
                  You
                </span>
              )}
              {focusing && (
                <FocusingNowBadge
                  profile={profile}
                  onSupport={isSelf ? undefined : handleQuickSupport}
                  supporting={supportBusy}
                />
              )}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-mute">
              <span className="rounded-full border border-white/10 bg-surface px-2 py-0.5 font-mono text-[11px] text-slate-200">
                {profile.friend_code}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-orange-400/20 bg-orange-400/10 px-2 py-0.5 text-[11px] font-medium text-orange-300">
                🔥 {profile.current_streak} day{profile.current_streak === 1 ? "" : "s"}
              </span>
            </div>
          </div>
          {isSelf && (
            <button
              type="button"
              onClick={openProfileModal}
              className="btn-secondary shrink-0 text-xs"
            >
              <EditIcon className="h-3.5 w-3.5" />
              Edit Profile
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="rounded-xl border border-ok/30 bg-ok/10 px-3 py-2 text-xs text-ok">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-bad/30 bg-bad/10 px-3 py-2.5 text-xs leading-relaxed text-bad">
          {error}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {/* Companion pet */}
        <div className="card p-4">
          <div className="text-[11px] font-medium uppercase tracking-wide text-mute">
            Companion Pet
          </div>
          <div className="mt-3 flex items-center gap-3">
            <div className="relative shrink-0">
              {customPetPhoto && (
                <span
                  aria-hidden="true"
                  className="mf-pet-aura pointer-events-none absolute -inset-2 rounded-full bg-accent/25 blur-md"
                />
              )}
              <PetAvatar
                type={profile.pet_type}
                imageUrl={customPetPhoto}
                size={64}
                rounded="full"
                alt={petDisplayName}
                className={dogPoseActive ? "relative" : "relative shadow-glow"}
              />
            </div>
            <div className="min-w-0">
              <div className="truncate text-base font-semibold text-white">
                {petDisplayName}
              </div>
              <div className="text-xs text-mute">
                {pixelDogActive
                  ? "Pixel Art Edition companion"
                  : `${pet.label} companion${customPetPhoto ? " · custom photo" : ""}`}
              </div>
            </div>
          </div>
        </div>

        {/* Wallet */}
        <div className="card p-4">
          <div className="text-[11px] font-medium uppercase tracking-wide text-mute">
            Points &amp; Currencies Wallet
          </div>
          <div className="mt-2 flex flex-wrap items-baseline gap-2">
            <span className="text-2xl leading-none">{wallet.ownEmoji}</span>
            <span className="text-2xl font-bold tabular-nums text-white">
              {wallet.ownPoints}
            </span>
            <span className="text-[11px] text-mute">own points</span>
          </div>
          {wallet.received.length > 0 ? (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {wallet.received.map((item) => (
                <span
                  key={item.emoji}
                  title={`${item.count} gift${item.count === 1 ? "" : "s"} in ${item.emoji}`}
                  className="inline-flex items-center gap-1 rounded-full border border-accent/25 bg-accent/10 px-2.5 py-1 text-xs font-semibold text-accentLight"
                >
                  <span>{item.emoji}</span>
                  <span className="tabular-nums">{item.amount}</span>
                </span>
              ))}
            </div>
          ) : (
            <p className="mt-3 text-[11px] text-mute">No gift currencies received yet.</p>
          )}
          <p className="mt-2 text-[11px] leading-relaxed text-mute">
            Gifts keep the sender&apos;s original currency emoji.
          </p>
        </div>
      </div>

      {/* Stats & commitment */}
      <div className="card p-4">
        <div className="text-[11px] font-medium uppercase tracking-wide text-mute">
          Stats &amp; Commitment
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
          {metric(
            "Task commitment",
            stats.tasksPct === null ? "—" : `${Math.round(stats.tasksPct)}%`
          )}
          {metric(
            "Habit commitment",
            stats.habitsPct === null ? "—" : `${Math.round(stats.habitsPct)}%`
          )}
          {metric("Pomodoro minutes", `${stats.pomodoroMinutes}`)}
          {metric("Gifts received", `${stats.giftsReceived}`)}
          {metric("Reactions received", `${stats.reactionsReceived}`)}
        </div>
      </div>

      {/* Achievements */}
      <div className="card p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[11px] font-medium uppercase tracking-wide text-mute">
            Achievements &amp; Milestones
          </div>
          <span className="rounded-full border border-white/10 bg-surface px-2 py-0.5 text-[10px] font-medium text-mute">
            {unlockedCount}/{badges.length} unlocked
          </span>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {badges.map((badge) => (
            <div
              key={badge.id}
              className={`rounded-xl border p-2.5 transition ${
                badge.unlocked
                  ? "border-accent/30 bg-accent/10"
                  : "border-white/5 bg-surface/50 opacity-60"
              }`}
            >
              <div className="flex items-center gap-2">
                <span className="text-lg leading-none">{badge.emoji}</span>
                <span className="text-xs font-semibold text-white">{badge.label}</span>
                {badge.unlocked && (
                  <span className="ml-auto text-[10px] font-medium text-ok">Unlocked</span>
                )}
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-mute">
                {badge.description}
              </p>
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {/* Gifts send */}
        <div className="card p-4">
          <h2 className="text-sm font-semibold text-white">
            {isSelf ? "Gifts" : "Send a Gift"}
          </h2>
          <p className="mt-1 text-[11px] leading-relaxed text-mute">
            {isSelf
              ? "Gifts from friends land in your wallet with their original currency emoji."
              : `Send a free gift to ${profile.display_name}. They arrive stamped with your currency emoji.`}
          </p>
          <div className="mt-3">
            {isSelf ? (
              <Link href="/leaderboard" className="btn-secondary text-xs">
                Find friends to send gifts
              </Link>
            ) : (
              <GiftComposer
                receiverId={profile.user_id}
                receiverName={profile.display_name}
                onSent={() => {
                  setNotice(`Gift sent to ${profile.display_name}!`);
                  void load(true);
                }}
              />
            )}
          </div>
        </div>

        {/* Recent gifts feed */}
        <div className="card p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white">Recent Gifts</h2>
            <span className="text-[10px] text-mute">
              {wallet.totalReceived} received in gifts
            </span>
          </div>
          {gifts.length === 0 ? (
            <p className="mt-3 text-xs text-mute">No gifts yet.</p>
          ) : (
            <ul className="mt-3 max-h-72 space-y-2 overflow-y-auto pr-1">
              {gifts.slice(0, 20).map((gift) => (
                <li
                  key={gift.id}
                  className="rounded-xl border border-white/5 bg-surface/60 p-2.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="break-words">
                        <span className="font-semibold text-white">
                          {personName(people, gift.sender_id, profile, viewerId)}
                        </span>{" "}
                        <span className="text-mute">→</span>{" "}
                        <span className="font-semibold text-white">
                          {personName(people, gift.receiver_id, profile, viewerId)}
                        </span>
                      </div>
                      {gift.message && (
                        <p className="mt-1 break-words text-[11px] leading-relaxed text-slate-300">
                          “{gift.message}”
                        </p>
                      )}
                      <div className="mt-1 text-[10px] text-mute">
                        {timeAgo(gift.created_at)}
                      </div>
                    </div>
                    <span className="shrink-0 rounded-full border border-accent/30 bg-accent/15 px-2 py-0.5 text-xs font-semibold text-accentLight">
                      {gift.currency_emoji} {gift.amount}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Support & comments */}
      <div className="card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">Support &amp; Cheers</h2>
          <span className="text-[11px] text-mute">
            {stats.reactionsReceived} reaction{stats.reactionsReceived === 1 ? "" : "s"} received
          </span>
        </div>
        <div className="mt-3">
          <SupportPanel
            targetUserId={profile.user_id}
            targetName={profile.display_name}
            currentUserId={viewerId}
            interactions={interactions}
            people={people}
            onChanged={() => void load(true)}
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 px-1">
        <p className="text-[11px] leading-relaxed text-mute">
          Privacy: only aggregated commitment percentages, streaks, points, and support interactions are shared — never task titles, notes, or habit names.
        </p>
        <button
          type="button"
          onClick={() => void load(true)}
          className="btn-secondary shrink-0 !px-3 !py-1.5 text-xs"
          disabled={refreshing}
        >
          {refreshing ? "Refreshing…" : "Refresh"}
        </button>
      </div>
    </div>
  );
}
