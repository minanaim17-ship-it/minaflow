"use client";

import { useMemo, useState, type ReactNode } from "react";
import Avatar from "@/components/Avatar";
import { isNudgeComment } from "@/lib/nudge";
import {
  SUPPORT_REACTIONS,
  isFocusingNow,
  sendInteraction,
  type FriendInteractionRecord,
  type PersonSummary,
  type ProfileRecord,
} from "@/lib/social";

const QUICK_CHEERS = [
  "You got this! 💪",
  "Keep going! 🔥",
  "So proud of you! 🌟",
  "Stay focused ✨",
];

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

export function FocusingNowBadge({
  profile,
  onSupport,
  supporting = false,
}: {
  profile: Pick<ProfileRecord, "is_focusing" | "focus_ends_at">;
  onSupport?: () => void;
  supporting?: boolean;
}) {
  if (!isFocusingNow(profile)) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 rounded-full border border-ok/25 bg-ok/10 px-2.5 py-1 text-[11px] font-medium text-ok">
      <span className="relative flex h-2 w-2">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-ok/60" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-ok" />
      </span>
      <span>Focusing now</span>
      <span className="text-ok/70">· Focus Session</span>
      {onSupport && (
        <button
          type="button"
          onClick={onSupport}
          disabled={supporting}
          className="ml-0.5 rounded-full border border-ok/30 bg-ok/15 px-2 py-0.5 text-[10px] font-semibold text-ok transition hover:bg-ok/25 disabled:opacity-50"
        >
          {supporting ? "Sending…" : "Send Support"}
        </button>
      )}
    </span>
  );
}

export default function SupportPanel({
  targetUserId,
  targetName,
  currentUserId,
  interactions,
  people = {},
  onChanged,
  compact = false,
  actionDock,
}: {
  targetUserId: string;
  targetName: string;
  currentUserId?: string | null;
  interactions: FriendInteractionRecord[];
  people?: Record<string, PersonSummary>;
  onChanged?: () => void;
  compact?: boolean;
  actionDock?: ReactNode;
}) {
  const isSelf = Boolean(currentUserId && currentUserId === targetUserId);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [showComments, setShowComments] = useState(!compact);

  const targetInteractions = useMemo(
    () => interactions.filter((i) => i.target_user_id === targetUserId),
    [interactions, targetUserId]
  );

  const reactionCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const emoji of SUPPORT_REACTIONS) counts[emoji] = 0;
    for (const item of targetInteractions) {
      if (item.type === "reaction" && item.emoji) {
        counts[item.emoji] = (counts[item.emoji] ?? 0) + 1;
      }
    }
    return counts;
  }, [targetInteractions]);

  const comments = useMemo(
    () =>
      targetInteractions
        .filter((i) => i.type === "comment" && i.comment && !isNudgeComment(i.comment))
        .slice()
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)),
    [targetInteractions]
  );

  const totalReactions = SUPPORT_REACTIONS.reduce(
    (sum, emoji) => sum + (reactionCounts[emoji] ?? 0),
    0
  );

  function senderInfo(id: string): PersonSummary {
    const person = people[id];
    if (currentUserId && id === currentUserId) {
      return {
        display_name: "You",
        avatar_url: person?.avatar_url ?? null,
      };
    }
    return {
      display_name: person?.display_name || "A friend",
      avatar_url: person?.avatar_url ?? null,
    };
  }

  async function react(emoji: string) {
    if (isSelf || busy) return;
    setBusy(`reaction:${emoji}`);
    setError(null);
    setNotice(null);
    const err = await sendInteraction({
      targetUserId,
      type: "reaction",
      emoji,
    });
    setBusy(null);
    if (err) {
      setError(err);
      return;
    }
    setNotice(`Sent ${emoji} to ${targetName}`);
    onChanged?.();
  }

  async function submitComment(text: string, key: string) {
    if (isSelf || busy) return;
    const trimmed = text.trim();
    if (!trimmed) {
      setError("Write a short cheer first.");
      return;
    }
    setBusy(key);
    setError(null);
    setNotice(null);
    const err = await sendInteraction({
      targetUserId,
      type: "comment",
      comment: trimmed,
    });
    setBusy(null);
    if (err) {
      setError(err);
      return;
    }
    if (key === "custom") setComment("");
    setShowComments(true);
    setNotice("Cheer sent!");
    onChanged?.();
  }

  const reactionGroup = (
    <>
      <span className="text-[11px] font-medium text-mute">
        {isSelf ? "Reactions" : "React"}
      </span>
      {SUPPORT_REACTIONS.map((emoji) => {
        const count = reactionCounts[emoji] ?? 0;
        return (
          <button
            key={emoji}
            type="button"
            disabled={isSelf || Boolean(busy)}
            onClick={() => void react(emoji)}
            aria-label={`Send ${emoji} to ${targetName}`}
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition active:scale-95 disabled:cursor-default disabled:opacity-70 ${
              busy === `reaction:${emoji}`
                ? "border-accent/50 bg-accent/20 text-white"
                : "border-white/10 bg-surface text-slate-200 hover:border-accent/40 hover:bg-surfaceHover"
            }`}
          >
            <span className="text-sm leading-none">{emoji}</span>
            {count > 0 && (
              <span className="text-[10px] font-semibold tabular-nums text-mute">
                {count}
              </span>
            )}
          </button>
        );
      })}
      {totalReactions > 0 && (
        <span className="text-[10px] text-mute">
          {totalReactions} reaction{totalReactions === 1 ? "" : "s"}
        </span>
      )}
    </>
  );

  const cheerButton = !isSelf ? (
    <button
      type="button"
      onClick={() => setShowComments((v) => !v)}
      className={`${
        actionDock ? "" : "ml-auto"
      } inline-flex min-h-8 items-center gap-1 whitespace-nowrap rounded-full border border-white/10 bg-surface px-2.5 py-0.5 text-[11px] font-medium text-slate-300 transition hover:border-accent/40 hover:text-white sm:min-h-7`}
    >
      💬 {showComments ? "Hide" : compact ? "Cheer" : "Cheers"}
      {comments.length > 0 && (
        <span className="text-[10px] tabular-nums text-mute">{comments.length}</span>
      )}
    </button>
  ) : null;

  return (
    <div className={compact ? "mt-2.5 space-y-2" : "space-y-3"}>
      {actionDock ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">{reactionGroup}</div>
          <div className="flex flex-wrap items-center gap-1 rounded-2xl border border-white/10 bg-surface/70 p-1 sm:shrink-0 sm:justify-end">
            {cheerButton}
            {actionDock}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {reactionGroup}
          {cheerButton}
        </div>
      )}

      {(showComments || !compact) && (
        <div className={compact ? "space-y-2 rounded-xl border border-white/5 bg-surface/50 p-2.5" : "space-y-2.5"}>
          {!isSelf && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {QUICK_CHEERS.map((cheer) => (
                  <button
                    key={cheer}
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => void submitComment(cheer, `quick:${cheer}`)}
                    className="rounded-lg border border-white/10 bg-card px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-accent/40 hover:bg-surfaceHover active:scale-95 disabled:opacity-50"
                  >
                    {cheer}
                  </button>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitComment(comment, "custom");
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={comment}
                  onChange={(e) => {
                    setComment(e.target.value);
                    setError(null);
                  }}
                  maxLength={140}
                  placeholder={`Write a short cheer for ${targetName}…`}
                  aria-label={`Cheer for ${targetName}`}
                  className="input !py-2 text-xs"
                  disabled={Boolean(busy)}
                />
                <button
                  type="submit"
                  className="btn shrink-0 !px-3 !py-1.5 text-xs"
                  disabled={Boolean(busy) || !comment.trim()}
                >
                  {busy === "custom" ? "Sending…" : "Send"}
                </button>
              </form>
            </div>
          )}

          {comments.length > 0 ? (
            <ul className="space-y-1.5">
              {comments.slice(0, compact ? 4 : 20).map((item) => {
                const info = senderInfo(item.sender_id);
                return (
                  <li
                    key={item.id}
                    className="flex items-start gap-2 rounded-lg border border-white/5 bg-card/60 px-2.5 py-2"
                  >
                    <Avatar src={info.avatar_url} name={info.display_name} size={22} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="font-semibold text-slate-200">{info.display_name}</span>
                        <span className="text-mute">{timeAgo(item.created_at)}</span>
                      </div>
                      <p className="mt-0.5 whitespace-pre-wrap break-words text-xs text-slate-300">
                        {item.comment}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-[11px] text-mute">
              {isSelf
                ? "No cheers yet — friends can react or comment on your profile."
                : "No cheers yet. Be the first to encourage them!"}
            </p>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-bad/30 bg-bad/10 px-2.5 py-1.5 text-[11px] text-bad">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-ok/25 bg-ok/10 px-2.5 py-1.5 text-[11px] text-ok">
          {notice}
        </div>
      )}
    </div>
  );
}
