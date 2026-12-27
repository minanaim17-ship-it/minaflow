"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Avatar from "@/components/Avatar";
import { CopyIcon, CrownIcon, TrophyIcon, UsersIcon } from "@/components/Icons";
import {
  acceptFriendRequest,
  buildLeaderboard,
  fetchSocialOverview,
  lookupFriend,
  removeFriendship,
  sendFriendRequest,
  timeframeLabel,
  type LookupResult,
  type PendingRequest,
  type RankingTab,
  type SocialOverview,
  type Timeframe,
} from "@/lib/social";

type PageTab = "rankings" | "friends";

const TIMEFRAMES: Timeframe[] = ["today", "week", "month"];
const RANK_TABS: { key: RankingTab; label: string; hint: string }[] = [
  { key: "overall", label: "Overall", hint: "Total points and current streak" },
  { key: "tasks", label: "Tasks", hint: "Completion rate (completed / scheduled)" },
  { key: "habits", label: "Habits", hint: "Habit completion rate" },
  { key: "pomodoro", label: "Pomodoro", hint: "Completed focus sessions" },
];

const PODIUM: Record<
  number,
  { ring: string; badge: string; bar: string; label: string }
> = {
  1: {
    ring: "ring-2 ring-amber-400/80",
    badge: "bg-amber-400/15 text-amber-300 border-amber-400/30",
    bar: "from-amber-400 to-yellow-300",
    label: "Gold",
  },
  2: {
    ring: "ring-2 ring-slate-300/70",
    badge: "bg-slate-300/15 text-slate-200 border-slate-300/30",
    bar: "from-slate-300 to-slate-100",
    label: "Silver",
  },
  3: {
    ring: "ring-2 ring-orange-400/70",
    badge: "bg-orange-400/15 text-orange-300 border-orange-400/30",
    bar: "from-orange-400 to-amber-500",
    label: "Bronze",
  },
};

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to legacy path */
  }
  try {
    const el = document.createElement("textarea");
    el.value = text;
    el.setAttribute("readonly", "");
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export default function LeaderboardPage() {
  const [tab, setTab] = useState<PageTab>("rankings");
  const [timeframe, setTimeframe] = useState<Timeframe>("week");
  const [rankTab, setRankTab] = useState<RankingTab>("overall");

  const [overview, setOverview] = useState<SocialOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [copied, setCopied] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchDone, setSearchDone] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [result, setResult] = useState<LookupResult | null>(null);
  const [sending, setSending] = useState(false);

  const load = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    const res = await fetchSocialOverview();
    if (res.error || !res.data) {
      setError(res.error ?? "Could not load leaderboard.");
      if (!silent) setOverview(null);
    } else {
      setError(null);
      setOverview(res.data);
    }
    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const board = useMemo(() => {
    if (!overview) return null;
    return buildLeaderboard(overview, timeframe, rankTab);
  }, [overview, timeframe, rankTab]);

  const relation = useMemo(() => {
    if (!overview || !result) return "none" as "self" | "friend" | "incoming" | "outgoing" | "none";
    if (result.user_id === overview.me.user_id) return "self";
    if (overview.friends.some((f) => f.user_id === result.user_id)) return "friend";
    if (overview.pendingIncoming.some((p) => p.other_user_id === result.user_id)) return "incoming";
    if (overview.pendingOutgoing.some((p) => p.other_user_id === result.user_id)) return "outgoing";
    return "none";
  }, [overview, result]);

  async function handleCopy() {
    if (!overview) return;
    const ok = await copyText(overview.me.friend_code);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } else {
      setNotice("Could not copy automatically. Select the code and copy it manually.");
    }
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (!q || searching) return;
    setSearching(true);
    setSearchError(null);
    setSearchDone(false);
    setResult(null);
    const res = await lookupFriend(q);
    setSearching(false);
    setSearchDone(true);
    if (res.error) {
      setSearchError(res.error);
      return;
    }
    setResult(res.data);
  }

  async function handleSend(targetId: string) {
    if (sending) return;
    setSending(true);
    setSearchError(null);
    const err = await sendFriendRequest(targetId);
    setSending(false);
    if (err) {
      setSearchError(err);
      return;
    }
    setNotice("Friend request sent.");
    await load(true);
  }

  async function handleAccept(req: PendingRequest) {
    if (busyId) return;
    setBusyId(req.friendship_id);
    setNotice(null);
    const err = await acceptFriendRequest(req.friendship_id);
    setBusyId(null);
    if (err) {
      setError(err);
      return;
    }
    setNotice(`You and ${req.display_name} are now friends.`);
    await load(true);
  }

  async function handleRemove(id: string, name: string, verb: string) {
    if (busyId) return;
    if (verb === "Remove" && !confirm(`Remove ${name} from your friends?`)) return;
    setBusyId(id);
    setNotice(null);
    const err = await removeFriendship(id);
    setBusyId(null);
    if (err) {
      setError(err);
      return;
    }
    setNotice(verb === "Decline" ? "Request declined." : verb === "Cancel" ? "Request cancelled." : "Friend removed.");
    await load(true);
  }

  const incomingCount = overview?.pendingIncoming.length ?? 0;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight text-white">
            <span>Friends</span>
            {overview && (
              <span className="rounded-full border border-white/10 bg-surface px-2.5 py-0.5 text-xs font-medium text-mute">
                {overview.friends.length} {overview.friends.length === 1 ? "friend" : "friends"}
              </span>
            )}
          </h1>
          <p className="mt-0.5 text-xs text-mute">
            Compare commitment fairly with friends. Only totals and percentages are shared — never task titles or habit names.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load(true)}
          className="btn-secondary text-xs"
          disabled={loading || refreshing}
        >
          {refreshing ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {/* Top tabs */}
      <div className="flex w-full max-w-sm rounded-xl border border-white/10 bg-surface p-1">
        <button
          type="button"
          onClick={() => setTab("rankings")}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
            tab === "rankings" ? "bg-accent text-white shadow-sm" : "text-mute hover:text-slate-200"
          }`}
        >
          <TrophyIcon className="h-3.5 w-3.5" />
          Rankings
        </button>
        <button
          type="button"
          onClick={() => setTab("friends")}
          className={`relative flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
            tab === "friends" ? "bg-accent text-white shadow-sm" : "text-mute hover:text-slate-200"
          }`}
        >
          <UsersIcon className="h-3.5 w-3.5" />
          Friends
          {incomingCount > 0 && (
            <span className="ml-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-bad px-1 text-[10px] font-bold text-white">
              {incomingCount}
            </span>
          )}
        </button>
      </div>

      {notice && (
        <div className="rounded-xl border border-ok/30 bg-ok/10 px-3 py-2 text-xs text-ok">{notice}</div>
      )}
      {error && (
        <div className="rounded-xl border border-bad/30 bg-bad/10 px-3 py-2.5 text-xs leading-relaxed text-bad">
          {error}
        </div>
      )}

      {loading && !overview ? (
        <div className="space-y-3">
          <div className="skeleton h-20 rounded-2xl" />
          <div className="skeleton h-14 rounded-2xl" />
          <div className="skeleton h-14 rounded-2xl" />
          <div className="skeleton h-14 rounded-2xl" />
        </div>
      ) : !overview ? null : tab === "rankings" ? (
        <>
          {/* Friend code strip */}
          <div className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="text-[11px] uppercase tracking-wide text-mute">Your friend code</div>
              <div className="mt-0.5 flex items-center gap-2">
                <span className="font-mono text-lg font-bold tracking-wider text-white">
                  {overview.me.friend_code}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-surface px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-accent/40 hover:bg-surfaceHover"
                  aria-label="Copy friend code"
                >
                  <CopyIcon className="h-3.5 w-3.5" />
                  {copied ? "Copied!" : "Copy"}
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setTab("friends")}
              className="btn-secondary text-xs"
            >
              <UsersIcon className="h-3.5 w-3.5" />
              Add friends
            </button>
          </div>

          {/* Timeframe switcher */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="inline-flex rounded-xl border border-white/10 bg-surface p-1">
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTimeframe(tf)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    timeframe === tf ? "bg-accent text-white shadow-sm" : "text-mute hover:text-slate-200"
                  }`}
                >
                  {timeframeLabel(tf)}
                </button>
              ))}
            </div>
            {rankTab !== "overall" && board && (
              <p className="text-[11px] text-mute">
                {board.range.start === board.range.end
                  ? board.range.start
                  : `${board.range.start} → ${board.range.end}`}
              </p>
            )}
          </div>

          {/* Ranking tabs */}
          <div className="flex flex-wrap gap-2">
            {RANK_TABS.map((rt) => {
              const active = rankTab === rt.key;
              return (
                <button
                  key={rt.key}
                  type="button"
                  onClick={() => setRankTab(rt.key)}
                  className={`rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                    active
                      ? "border-accent/50 bg-accent/20 text-white shadow-glow"
                      : "border-white/10 bg-surface text-mute hover:border-white/20 hover:text-slate-200"
                  }`}
                >
                  {rt.label}
                  {rt.key !== "overall" && (
                    <span className="ml-1 text-[10px] font-normal opacity-75">(%)</span>
                  )}
                </button>
              );
            })}
          </div>
          <p className="-mt-2 text-[11px] text-mute">
            {RANK_TABS.find((rt) => rt.key === rankTab)?.hint}
            {rankTab === "overall" ? " · all-time points" : ` · ${timeframeLabel(timeframe).toLowerCase()}`}
            {" · "}commitment % ranks higher than raw counts.
          </p>

          {/* Rows */}
          {board && board.entries.length === 0 ? (
            <div className="card py-10 text-center text-sm text-mute">No rankings to show yet.</div>
          ) : (
            <div className="space-y-2">
              {board?.entries.map((entry, index) => {
                const rank = index + 1;
                const podium = podiumStyle(rank);
                const view = rowView(entry, rankTab);
                const barPct =
                  view.barValue === null || board.maxValue <= 0
                    ? 0
                    : Math.max(0, Math.min(100, (view.barValue / board.maxValue) * 100));
                return (
                  <div
                    key={entry.profile.user_id}
                    className={`card card-hover relative flex items-center gap-3 p-3.5 transition-all sm:gap-4 ${
                      podium ? podium.ring : ""
                    } ${entry.isMe ? "border-accent/40 bg-accent/5" : ""}`}
                  >
                    {/* Rank */}
                    <div className="flex w-8 shrink-0 flex-col items-center justify-center">
                      {rank === 1 ? (
                        <CrownIcon className="h-5 w-5 text-amber-300" />
                      ) : rank === 2 ? (
                        <CrownIcon className="h-4 w-4 text-slate-300" />
                      ) : rank === 3 ? (
                        <CrownIcon className="h-4 w-4 text-orange-400" />
                      ) : null}
                      <span
                        className={`text-sm font-bold ${
                          rank === 1
                            ? "text-amber-300"
                            : rank === 2
                            ? "text-slate-200"
                            : rank === 3
                            ? "text-orange-300"
                            : "text-mute"
                        }`}
                      >
                        {rank}
                      </span>
                    </div>

                    <Avatar src={entry.profile.avatar_url} name={entry.profile.display_name} size={40} />

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-white">
                          {entry.profile.display_name}
                        </span>
                        {entry.isMe && (
                          <span className="rounded-full border border-accent/40 bg-accent/20 px-1.5 py-0.5 text-[10px] font-semibold text-accentLight">
                            You
                          </span>
                        )}
                        {rankTab === "overall" && (
                          <span className="rounded-full border border-orange-400/20 bg-orange-400/10 px-1.5 py-0.5 text-[10px] font-medium text-orange-300">
                            🔥 {entry.profile.current_streak} day{entry.profile.current_streak === 1 ? "" : "s"}
                          </span>
                        )}
                        {podium && (
                          <span className={`hidden rounded-full border px-1.5 py-0.5 text-[10px] font-medium sm:inline ${podium.badge}`}>
                            {podium.label}
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface">
                        <div
                          className={`h-full rounded-full bg-gradient-to-r ${
                            podium ? podium.bar : "from-accent to-purple-400"
                          } transition-[width] duration-500`}
                          style={{ width: `${barPct}%` }}
                        />
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <div className="text-sm font-bold text-white">{view.primary}</div>
                      {view.secondary && (
                        <div className="mt-0.5 text-[11px] text-mute">{view.secondary}</div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {overview.friends.length === 0 && (
            <div className="card flex flex-col items-center gap-3 py-8 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-accent/15 text-accentLight">
                <UsersIcon className="h-5 w-5" />
              </div>
              <div>
                <div className="text-sm font-semibold text-white">Invite a friend to compete</div>
                <p className="mt-1 text-xs text-mute">
                  Share your code <span className="font-mono text-slate-200">{overview.me.friend_code}</span> or add
                  someone by code / email.
                </p>
              </div>
              <button type="button" className="btn text-xs" onClick={() => setTab("friends")}>
                Go to Friends
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          {/* Friend code card */}
          <div className="card p-4">
            <div className="text-[11px] uppercase tracking-wide text-mute">Your friend code</div>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className="font-mono text-2xl font-bold tracking-wider text-white">
                {overview.me.friend_code}
              </span>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="btn-secondary !px-3 !py-1.5 text-xs"
              >
                <CopyIcon className="h-3.5 w-3.5" />
                {copied ? "Copied!" : "Copy Code"}
              </button>
            </div>
            <p className="mt-2 text-[11px] text-mute">
              Share this code with friends so they can find you. Search by exact friend code or email below.
            </p>
          </div>

          {/* Add friend */}
          <div className="card p-4">
            <h2 className="mb-3 text-sm font-semibold text-white">Add a friend</h2>
            <form onSubmit={handleSearch} className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSearchDone(false);
                  setResult(null);
                  setSearchError(null);
                }}
                placeholder="Friend code (MINA-1234) or email"
                className="input flex-1"
                aria-label="Friend code or email"
                autoComplete="off"
              />
              <button type="submit" className="btn text-xs" disabled={searching || !query.trim()}>
                {searching ? "Searching…" : "Search"}
              </button>
            </form>

            {searchError && (
              <div className="mt-3 rounded-xl border border-bad/30 bg-bad/10 px-3 py-2 text-xs text-bad">
                {searchError}
              </div>
            )}

            {searchDone && !searchError && !result && (
              <p className="mt-3 text-xs text-mute">
                No user found with that exact friend code or email. Double-check it and try again.
              </p>
            )}

            {result && (
              <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-surface p-3">
                <Avatar src={result.avatar_url} name={result.display_name} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-white">{result.display_name}</div>
                  <div className="text-[11px] text-mute">
                    <span className="font-mono">{result.friend_code}</span> · 🔥 {result.current_streak} day
                    {result.current_streak === 1 ? "" : "s"}
                  </div>
                </div>
                {relation === "none" && (
                  <button
                    type="button"
                    className="btn text-xs"
                    disabled={sending}
                    onClick={() => void handleSend(result.user_id)}
                  >
                    {sending ? "Sending…" : "Send Request"}
                  </button>
                )}
                {relation === "self" && (
                  <span className="rounded-full border border-white/10 bg-card px-2.5 py-1 text-[11px] text-mute">
                    That&apos;s you
                  </span>
                )}
                {relation === "friend" && (
                  <span className="rounded-full border border-ok/30 bg-ok/10 px-2.5 py-1 text-[11px] text-ok">
                    Already friends
                  </span>
                )}
                {relation === "incoming" && (
                  <button
                    type="button"
                    className="btn text-xs"
                    onClick={() => {
                      const req = overview.pendingIncoming.find((p) => p.other_user_id === result.user_id);
                      if (req) void handleAccept(req);
                    }}
                  >
                    Accept Request
                  </button>
                )}
                {relation === "outgoing" && (
                  <span className="rounded-full border border-warn/30 bg-warn/10 px-2.5 py-1 text-[11px] text-warn">
                    Request pending
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Incoming requests */}
          <div className="card p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">Incoming requests</h2>
              <span className="rounded-full border border-white/10 bg-surface px-2 py-0.5 text-[11px] text-mute">
                {overview.pendingIncoming.length}
              </span>
            </div>
            {overview.pendingIncoming.length === 0 ? (
              <p className="text-xs text-mute">No incoming requests right now.</p>
            ) : (
              <div className="space-y-2">
                {overview.pendingIncoming.map((req) => (
                  <div
                    key={req.friendship_id}
                    className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-surface p-3"
                  >
                    <Avatar src={req.avatar_url} name={req.display_name} size={36} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-white">{req.display_name}</div>
                      <div className="text-[11px] text-mute">wants to be friends</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        className="btn !px-3 !py-1.5 text-xs"
                        disabled={busyId === req.friendship_id}
                        onClick={() => void handleAccept(req)}
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        className="btn-ghost !px-3 !py-1.5 text-xs hover:!text-bad"
                        disabled={busyId === req.friendship_id}
                        onClick={() =>
                          void handleRemove(req.friendship_id, req.display_name, "Decline")
                        }
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Outgoing requests */}
          {overview.pendingOutgoing.length > 0 && (
            <div className="card p-4">
              <h2 className="mb-3 text-sm font-semibold text-white">Sent requests</h2>
              <div className="space-y-2">
                {overview.pendingOutgoing.map((req) => (
                  <div
                    key={req.friendship_id}
                    className="flex items-center gap-3 rounded-xl border border-white/10 bg-surface p-3"
                  >
                    <Avatar src={req.avatar_url} name={req.display_name} size={36} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-white">{req.display_name}</div>
                      <div className="text-[11px] text-mute">Waiting for response</div>
                    </div>
                    <button
                      type="button"
                      className="btn-ghost !px-3 !py-1.5 text-xs hover:!text-bad"
                      disabled={busyId === req.friendship_id}
                      onClick={() => void handleRemove(req.friendship_id, req.display_name, "Cancel")}
                    >
                      Cancel
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Friends list */}
          <div className="card p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">Your friends</h2>
              <span className="rounded-full border border-white/10 bg-surface px-2 py-0.5 text-[11px] text-mute">
                {overview.friends.length}
              </span>
            </div>
            {overview.friends.length === 0 ? (
              <p className="text-xs text-mute">
                No friends added yet. Share your code or send a request above to start competing.
              </p>
            ) : (
              <div className="space-y-2">
                {overview.friends.map((friend) => {
                  const link = overview.friendLinks.find((l) => l.user_id === friend.user_id);
                  return (
                    <div
                      key={friend.user_id}
                      className="flex items-center gap-3 rounded-xl border border-white/10 bg-surface p-3"
                    >
                      <Avatar src={friend.avatar_url} name={friend.display_name} size={36} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-white">{friend.display_name}</div>
                        <div className="text-[11px] text-mute">
                          {friend.currency_emoji} {friend.points} points · 🔥 {friend.current_streak} day
                          {friend.current_streak === 1 ? "" : "s"}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn-ghost !px-3 !py-1.5 text-xs hover:!text-bad"
                        disabled={!link || busyId === link.friendship_id}
                        onClick={() => {
                          if (link) void handleRemove(link.friendship_id, friend.display_name, "Remove");
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <p className="text-center text-[11px] text-mute">
            Privacy: friends can only see aggregated totals and percentages — never your raw task titles or habit names.
          </p>
        </>
      )}
    </div>
  );
}

function podiumStyle(rank: number) {
  return rank >= 1 && rank <= 3 ? PODIUM[rank] : null;
}

function rowView(
  entry: {
    profile: { points: number; currency_emoji: string };
    tasksDone: number;
    tasksTotal: number;
    tasksPct: number | null;
    habitsDone: number;
    habitsTotal: number;
    habitsPct: number | null;
    pomodoroSessions: number;
    pomodoroMinutes: number;
  },
  tab: RankingTab
): { primary: string; secondary: string | null; barValue: number | null } {
  if (tab === "overall") {
    return {
      primary: `${entry.profile.currency_emoji} ${entry.profile.points}`,
      secondary: "points",
      barValue: entry.profile.points,
    };
  }
  if (tab === "tasks") {
    if (entry.tasksPct === null || entry.tasksTotal === 0) {
      return { primary: "—", secondary: "no tasks scheduled", barValue: null };
    }
    return {
      primary: `${Math.round(entry.tasksPct)}%`,
      secondary: `(${entry.tasksDone}/${entry.tasksTotal})`,
      barValue: entry.tasksPct,
    };
  }
  if (tab === "habits") {
    if (entry.habitsPct === null || entry.habitsTotal === 0) {
      return { primary: "—", secondary: "no habits tracked", barValue: null };
    }
    return {
      primary: `${Math.round(entry.habitsPct)}%`,
      secondary: `(${entry.habitsDone}/${entry.habitsTotal})`,
      barValue: entry.habitsPct,
    };
  }
  return {
    primary: `${entry.pomodoroSessions} session${entry.pomodoroSessions === 1 ? "" : "s"}`,
    secondary: `${entry.pomodoroMinutes} focus min`,
    barValue: entry.pomodoroSessions,
  };
}
