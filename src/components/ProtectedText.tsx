"use client";

import { openProfileModal } from "@/lib/gamification";
import { LOCKED_PLACEHOLDER } from "@/lib/e2ee";

export default function ProtectedText({
  text,
  className = "",
}: {
  text: string | null | undefined;
  className?: string;
}) {
  if (!text) return null;
  if (text !== LOCKED_PLACEHOLDER) return <span className={className}>{text}</span>;

  return (
    <span className={`inline-flex flex-wrap items-center gap-1.5 ${className}`}>
      <span>{text}</span>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
          openProfileModal();
        }}
        className="shrink-0 rounded-md border border-accent/30 bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accentLight transition hover:bg-accent/25"
      >
        Unlock
      </button>
    </span>
  );
}
