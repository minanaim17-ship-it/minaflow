"use client";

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
    <span className={`${className} text-mute`} title="Unlock Privacy Lock to view this item">
      🔒 Locked
    </span>
  );
}
