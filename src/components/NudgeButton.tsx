"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { showNoticeToast } from "@/lib/gamification";
import {
  NUDGE_MESSAGES,
  getNudgeCooldownRemaining,
  startNudgeCooldown,
  type NudgeMessage,
} from "@/lib/nudge";
import { sendNudge } from "@/lib/social";

const MENU_WIDTH = 224;
const MENU_HEIGHT_ESTIMATE = 160;
const VIEWPORT_MARGIN = 8;

type MenuPlacement = "up" | "down";
type MenuTheme = "classic" | "mech_lab" | "mech_blossom";

type MenuCoords = {
  top: number;
  left: number;
  placement: MenuPlacement;
};

function readMenuTheme(): MenuTheme {
  if (typeof document === "undefined") return "classic";
  const theme = document.documentElement.getAttribute("data-theme");
  if (theme === "mech_lab" || theme === "mech_blossom") return theme;
  return "classic";
}

function computeMenuPosition(
  rect: DOMRect,
  menuHeight: number,
  menuWidth: number
): MenuCoords {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const spaceAbove = rect.top;
  const spaceBelow = viewportHeight - rect.bottom;

  const placement: MenuPlacement =
    spaceAbove >= menuHeight + VIEWPORT_MARGIN || spaceAbove >= spaceBelow
      ? "up"
      : "down";

  const rawTop =
    placement === "up"
      ? rect.top - VIEWPORT_MARGIN - menuHeight
      : rect.bottom + VIEWPORT_MARGIN;
  const maxTop = Math.max(
    VIEWPORT_MARGIN,
    viewportHeight - VIEWPORT_MARGIN - menuHeight
  );
  const top = Math.min(Math.max(VIEWPORT_MARGIN, rawTop), maxTop);

  const maxLeft = Math.max(
    VIEWPORT_MARGIN,
    viewportWidth - VIEWPORT_MARGIN - menuWidth
  );
  const left = Math.min(
    Math.max(VIEWPORT_MARGIN, rect.right - menuWidth),
    maxLeft
  );

  return { top, left, placement };
}

function menuColors(theme: MenuTheme): {
  background: string;
  border: string;
  divider: string;
} {
  if (theme === "mech_blossom") {
    return {
      background: "#FFFAFC",
      border: "rgba(130, 60, 95, 0.25)",
      divider: "rgba(130, 60, 95, 0.14)",
    };
  }
  if (theme === "mech_lab") {
    return {
      background: "#0F172A",
      border: "#2B3B55",
      divider: "#1A253A",
    };
  }
  return {
    background: "#0F172A",
    border: "rgba(255,255,255,0.14)",
    divider: "rgba(255,255,255,0.1)",
  };
}

export default function NudgeButton({
  targetUserId,
  targetName,
}: {
  targetUserId: string;
  targetName: string;
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const [menuTheme, setMenuTheme] = useState<MenuTheme>("classic");
  const [remaining, setRemaining] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setRemaining(getNudgeCooldownRemaining(targetUserId));
    setOpen(false);
    setError(null);
  }, [targetUserId]);

  useEffect(() => {
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => {
      setRemaining(getNudgeCooldownRemaining(targetUserId));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [remaining, targetUserId]);

  const updatePosition = useCallback(() => {
    const button = buttonRef.current;
    if (!button) return;
    const menu = menuRef.current;
    const rect = button.getBoundingClientRect();
    const height = menu?.offsetHeight || MENU_HEIGHT_ESTIMATE;
    const width = menu?.offsetWidth || MENU_WIDTH;
    setMenuTheme(readMenuTheme());
    setCoords(computeMenuPosition(rect, height, width));
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, error, sending, updatePosition]);

  const coolingDown = remaining > 0;
  const seconds = Math.max(1, Math.ceil(remaining / 1000));

  function toggleMenu() {
    if (coolingDown) return;
    if (open) {
      setOpen(false);
      return;
    }
    setError(null);
    const button = buttonRef.current;
    if (!button) return;
    setMenuTheme(readMenuTheme());
    setCoords(
      computeMenuPosition(
        button.getBoundingClientRect(),
        MENU_HEIGHT_ESTIMATE,
        MENU_WIDTH
      )
    );
    setOpen(true);
  }

  async function handleNudge(message: NudgeMessage) {
    if (sending || coolingDown) return;
    setSending(true);
    setError(null);
    const err = await sendNudge(targetUserId, message);
    setSending(false);
    if (err) {
      setError(err);
      return;
    }
    startNudgeCooldown(targetUserId);
    setRemaining(getNudgeCooldownRemaining(targetUserId));
    setOpen(false);
    showNoticeToast("Nudge sent! 👋");
  }

  const colors = menuColors(menuTheme);

  return (
    <div ref={rootRef} className="relative inline-flex">
      <button
        ref={buttonRef}
        type="button"
        onClick={toggleMenu}
        disabled={coolingDown || sending}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={
          coolingDown ? `Nudge cooldown, ${seconds} seconds remaining` : `Nudge ${targetName}`
        }
        title={
          coolingDown
            ? `You can nudge ${targetName} again in ${seconds}s`
            : `Send a study nudge to ${targetName}`
        }
        className={`inline-flex min-h-8 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-semibold transition active:scale-95 disabled:cursor-not-allowed sm:min-h-7 ${
          coolingDown
            ? "border-white/10 bg-surface/60 text-mute"
            : open
              ? "border-accent/50 bg-accent/20 text-white shadow-glow"
              : "border-accent/30 bg-accent/10 text-accentLight hover:border-accent/50 hover:bg-accent/20"
        }`}
      >
        <span aria-hidden="true">👋</span>
        <span className="tabular-nums">
          {coolingDown ? `${seconds}s` : sending ? "Sending…" : "Nudge"}
        </span>
      </button>

      {open &&
        !coolingDown &&
        coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={`Choose a nudge for ${targetName}`}
            style={{
              position: "fixed",
              top: coords.top,
              left: coords.left,
              backgroundColor: colors.background,
              borderColor: colors.border,
            }}
            className={`fixed z-[80] w-56 overflow-hidden rounded-xl border bg-[#0F172A] text-left shadow-2xl ${
              coords.placement === "up" ? "mf-nudge-menu-up" : "mf-nudge-menu-down"
            }`}
          >
            <div
              className="truncate border-b px-3 py-2 text-[11px] font-medium text-mute"
              style={{ borderColor: colors.divider }}
            >
              Nudge {targetName}
            </div>
            <div className="p-1.5">
              {NUDGE_MESSAGES.map((message) => (
                <button
                  key={message}
                  type="button"
                  role="menuitem"
                  disabled={sending}
                  onClick={() => void handleNudge(message)}
                  className="block w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-100 transition hover:bg-accent/15 hover:text-white disabled:opacity-60"
                >
                  {message}
                </button>
              ))}
            </div>
            {error && (
              <p
                className="border-t px-3 py-2 text-[11px] leading-relaxed text-bad"
                style={{ borderColor: colors.divider }}
              >
                {error}
              </p>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
