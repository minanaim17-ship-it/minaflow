"use client";

/* ─────────────────────────────────────────────────────────────────────────
   ENGINEERING THEMES — EASY REMOVAL
   To completely remove the theme switcher and return to pure Classic:
   1. Delete this file and src/styles/engineering-themes.css.
   2. In src/app/(app)/layout.tsx: delete the EngineeringThemeProvider import
      and remove the <EngineeringThemeProvider>...</EngineeringThemeProvider>
      wrapper (keep its children).
   3. In src/components/ProfileModal.tsx: delete the EngineeringThemeSwitcher
      import and the <EngineeringThemeSwitcher /> line.
   No database, page, E2EE, notification, subtask or companion logic depends
   on this file.
   ───────────────────────────────────────────────────────────────────────── */

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import "@/styles/engineering-themes.css";

export type EngineeringTheme = "classic" | "mech_lab" | "mech_blossom";

const STORAGE_KEY = "minaflow.engineering-theme";
const ALLOWED_EMAILS = new Set([
  "naimmina464@gmail.com",
  "claraaa17aa@gmail.com",
]);

const THEME_OPTIONS: { id: EngineeringTheme; label: string; title: string }[] = [
  { id: "classic", label: "Classic", title: "الكلاسيك" },
  { id: "mech_lab", label: "Mech Lab", title: "هندسي — ميكاترونكس & ميكانيكا" },
  { id: "mech_blossom", label: "Mech Blossom", title: "بناتي — هندسة الميكانيكا" },
];

type ThemeContextValue = {
  theme: EngineeringTheme;
  allowed: boolean;
  setTheme: (theme: EngineeringTheme) => void;
};

const ThemeContext = createContext<ThemeContextValue>({
  theme: "classic",
  allowed: false,
  setTheme: () => {},
});

function isAllowedEmail(email: string | null | undefined) {
  return !!email && ALLOWED_EMAILS.has(email.trim().toLowerCase());
}

function readSavedTheme(): EngineeringTheme {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "mech_lab" || saved === "mech_blossom") return saved;
  } catch {
    /* localStorage unavailable */
  }
  return "classic";
}

function applyThemeAttribute(theme: EngineeringTheme) {
  const root = document.documentElement;
  if (theme === "classic") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
}

export function EngineeringThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<EngineeringTheme>("classic");
  const [allowed, setAllowed] = useState(false);

  const setTheme = useCallback(
    (next: EngineeringTheme) => {
      if (!allowed || (next !== "classic" && next !== "mech_lab" && next !== "mech_blossom")) {
        applyThemeAttribute("classic");
        setThemeState("classic");
        return;
      }
      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        /* localStorage unavailable */
      }
      applyThemeAttribute(next);
      setThemeState(next);
    },
    [allowed]
  );

  useEffect(() => {
    let active = true;
    const sb = supabaseBrowser();

    const syncForEmail = (email: string | null | undefined) => {
      if (!active) return;
      const canUse = isAllowedEmail(email);
      setAllowed(canUse);
      const next = canUse ? readSavedTheme() : "classic";
      applyThemeAttribute(next);
      setThemeState(next);
    };

    sb.auth.getUser().then(({ data }) => {
      syncForEmail(data.user?.email ?? null);
    });

    const { data: sub } = sb.auth.onAuthStateChange((_event, session) => {
      syncForEmail(session?.user?.email ?? null);
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
      applyThemeAttribute("classic");
    };
  }, []);

  const value = useMemo(
    () => ({ theme, allowed, setTheme }),
    [theme, allowed, setTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function EngineeringThemeSwitcher() {
  const { theme, allowed, setTheme } = useContext(ThemeContext);
  if (!allowed) return null;

  return (
    <div className="mb-5 rounded-xl border border-white/10 bg-surface/50 p-3.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="text-xs font-semibold text-slate-100">Theme</div>
        <span className="text-[10px] text-mute">Allowed account</span>
      </div>
      <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-card/70 p-1">
        {THEME_OPTIONS.map((option) => {
          const active = theme === option.id;
          return (
            <button
              key={option.id}
              type="button"
              title={option.title}
              onClick={() => setTheme(option.id)}
              className={`rounded-lg px-2 py-1.5 text-[11px] font-semibold transition ${
                active
                  ? "bg-accent text-white shadow-glow"
                  : "text-mute hover:bg-white/5 hover:text-slate-200"
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
