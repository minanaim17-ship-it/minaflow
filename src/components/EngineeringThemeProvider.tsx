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
import { MechaReactionOverlay } from "@/components/MechaModeUI";
import "@/styles/engineering-themes.css";

export type EngineeringTheme = "classic" | "mech_lab" | "mech_blossom" | "mecha_mode";

const STORAGE_KEY = "minaflow.engineering-theme";
const ALLOWED_EMAILS = new Set([
  "naimmina464@gmail.com",
  "claraaa17aa@gmail.com",
]);

const THEME_OPTIONS: { id: EngineeringTheme; label: string; title: string }[] = [
  { id: "classic", label: "Classic", title: "Classic theme" },
  { id: "mech_lab", label: "Mech Lab", title: "Mech Lab — mechatronics & mechanics" },
  { id: "mech_blossom", label: "Mech Blossom", title: "Mech Blossom — mechanical engineering" },
  { id: "mecha_mode", label: "Mecha Mode", title: "Mecha Mode — robotics & mechatronics" },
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

export function useEngineeringTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

function isAllowedEmail(email: string | null | undefined) {
  return !!email && ALLOWED_EMAILS.has(email.trim().toLowerCase());
}

function isSelectableTheme(value: string | null): value is EngineeringTheme {
  return (
    value === "classic" ||
    value === "mech_lab" ||
    value === "mech_blossom" ||
    value === "mecha_mode"
  );
}

function readSavedTheme(): EngineeringTheme {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (isSelectableTheme(saved)) return saved;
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

function Gear({
  teeth,
  outerR,
  innerR,
  strokeWidth = 1.2,
}: {
  teeth: number;
  outerR: number;
  innerR: number;
  strokeWidth?: number;
}) {
  const toothWidth = Math.max(6, ((2 * Math.PI * outerR) / teeth) * 0.45);
  const toothHeight = Math.max(8, outerR * 0.16);
  return (
    <g fill="none" stroke="currentColor" strokeWidth={strokeWidth}>
      <circle r={outerR} />
      <circle r={innerR} />
      <circle r={innerR * 0.35} />
      {Array.from({ length: teeth }).map((_, i) => (
        <rect
          key={i}
          x={-toothWidth / 2}
          y={-outerR - toothHeight + 2}
          width={toothWidth}
          height={toothHeight + 4}
          rx={1.5}
          transform={`rotate(${(360 / teeth) * i})`}
        />
      ))}
    </g>
  );
}

function MechLabBackdrop() {
  return (
    <svg className="mf-backdrop-svg" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {/* PCB circuit traces */}
      <g className="mf-circuit-trace">
        <path d="M -20 168 H 256 L 304 216 H 430" />
        <path d="M -20 726 H 190 L 238 678 H 372" />
        <path d="M 1460 318 H 1218 L 1178 358 H 1050" />
        <path d="M 1460 654 H 1296 L 1248 606 H 1130" />
        <path d="M 500 -20 L 558 38 V 128 H 660" />
        <path d="M 780 920 L 730 870 V 800 H 900" />
        <circle className="mf-circuit-pad" cx="430" cy="216" r="3.2" />
        <circle className="mf-circuit-pad" cx="372" cy="678" r="3.2" />
        <circle className="mf-circuit-pad" cx="1050" cy="358" r="3.2" />
        <circle className="mf-circuit-pad" cx="1130" cy="606" r="3.2" />
        <circle className="mf-circuit-pad" cx="660" cy="128" r="3.2" />
        <circle className="mf-circuit-pad" cx="900" cy="800" r="3.2" />
      </g>

      {/* Traveling pulse dots along trace segments */}
      <g transform="translate(-20 168)">
        <g className="mf-circuit-pulse mf-pulse-1">
          <line x1="-20" y1="0" x2="0" y2="0" />
          <circle cx="0" cy="0" r="3.2" />
        </g>
      </g>
      <g transform="translate(-20 726)">
        <g className="mf-circuit-pulse mf-pulse-2">
          <line x1="-20" y1="0" x2="0" y2="0" />
          <circle cx="0" cy="0" r="3.2" />
        </g>
      </g>
      <g transform="translate(1218 318)">
        <g className="mf-circuit-pulse mf-pulse-3">
          <line x1="-20" y1="0" x2="0" y2="0" />
          <circle cx="0" cy="0" r="3.2" />
        </g>
      </g>
      <g transform="translate(1296 654)">
        <g className="mf-circuit-pulse mf-pulse-4">
          <line x1="-20" y1="0" x2="0" y2="0" />
          <circle cx="0" cy="0" r="3.2" />
        </g>
      </g>
      <g transform="translate(730 800)">
        <g className="mf-circuit-pulse mf-pulse-5">
          <line x1="-20" y1="0" x2="0" y2="0" />
          <circle cx="0" cy="0" r="3.2" />
        </g>
      </g>

      {/* Interlocking gears — top-right pair */}
      <g transform="translate(1310 126)">
        <g className="mf-gear-cw" style={{ animationDuration: "38s" }}>
          <Gear teeth={12} outerR={92} innerR={34} />
        </g>
      </g>
      <g transform="translate(1180 202)">
        <g className="mf-gear-ccw" style={{ animationDuration: "23s" }}>
          <Gear teeth={8} outerR={58} innerR={22} />
        </g>
      </g>

      {/* Interlocking gears — bottom-left pair, opposite direction */}
      <g transform="translate(122 786)">
        <g className="mf-gear-ccw" style={{ animationDuration: "36s" }}>
          <Gear teeth={12} outerR={86} innerR={32} />
        </g>
      </g>
      <g transform="translate(242 714)">
        <g className="mf-gear-cw" style={{ animationDuration: "22s" }}>
          <Gear teeth={8} outerR={54} innerR={20} />
        </g>
      </g>
    </svg>
  );
}

function MechaBackdrop() {
  return (
    <svg className="mf-backdrop-svg mf-mecha-svg" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {/* Blueprint arcs and HUD framing */}
      <g className="mf-drafting-arc">
        <path d="M 0 280 A 280 280 0 0 1 280 0" />
        <path d="M 1440 620 A 280 280 0 0 1 1160 900" />
      </g>
      <g className="mf-drafting-line">
        <path d="M 0 44 H 330" />
        <path d="M 44 0 V 290" />
        <path d="M 1440 856 H 1110" />
        <path d="M 1396 900 V 610" />
        <path d="M 1130 44 H 1220" />
        <path d="M 44 610 H 150" />
      </g>
      <circle className="mf-drafting-dot" cx="330" cy="44" r="3" />
      <circle className="mf-drafting-dot" cx="1110" cy="856" r="3" />
      <text className="mf-dim-label" x="58" y="34">MECHA MODE // SYS 01</text>
      <text className="mf-dim-label" x="1144" y="844">TORQUE 248 NM</text>

      {/* Interlocking mechanical gear pair — top right */}
      <g transform="translate(1322 126)">
        <g className="mf-gear-cw" style={{ animationDuration: "40s" }}>
          <Gear teeth={12} outerR={90} innerR={32} />
        </g>
      </g>
      <g transform="translate(1192 200)">
        <g className="mf-gear-ccw" style={{ animationDuration: "24s" }}>
          <Gear teeth={8} outerR={56} innerR={21} />
        </g>
      </g>

      {/* Interlocking mechanical gear pair — bottom left */}
      <g transform="translate(132 786)">
        <g className="mf-gear-ccw" style={{ animationDuration: "38s" }}>
          <Gear teeth={12} outerR={84} innerR={30} />
        </g>
      </g>
      <g transform="translate(250 716)">
        <g className="mf-gear-cw" style={{ animationDuration: "23s" }}>
          <Gear teeth={8} outerR={52} innerR={19} />
        </g>
      </g>
    </svg>
  );
}

function BlossomBackdrop() {
  return (
    <svg className="mf-backdrop-svg" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {/* Compass drafting arcs */}
      <g className="mf-drafting-arc">
        <path d="M 300 0 A 300 300 0 0 1 0 300" />
        <path d="M 1140 900 A 300 300 0 0 1 1440 600" />
      </g>
      <g className="mf-drafting-arc-solid">
        <path d="M 380 0 A 380 380 0 0 1 0 380" />
        <path d="M 1060 900 A 380 380 0 0 1 1440 520" />
        <circle cx="1440" cy="0" r="250" />
        <circle cx="0" cy="900" r="230" />
      </g>

      {/* Dimension lines and ticks */}
      <g className="mf-drafting-line">
        <path d="M 48 54 H 360" />
        <path d="M 48 44 V 64" />
        <path d="M 360 44 V 64" />
        <path d="M 48 54 V 252" />
        <path d="M 38 252 H 58" />
        <path d="M 48 54 L 60 48 M 48 54 L 60 60" />
        <path d="M 360 54 L 348 48 M 360 54 L 348 60" />
        <path d="M 1080 846 H 1392" />
        <path d="M 1080 836 V 856" />
        <path d="M 1392 836 V 856" />
        <path d="M 1392 648 V 846" />
        <path d="M 1382 648 H 1402" />
        <path d="M 1080 846 L 1092 840 M 1080 846 L 1092 852" />
        <path d="M 1392 846 L 1380 840 M 1392 846 L 1380 852" />
      </g>
      <circle className="mf-drafting-dot" cx="48" cy="54" r="3" />
      <circle className="mf-drafting-dot" cx="1392" cy="846" r="3" />
      <text className="mf-dim-label" x="142" y="42">DWG 01 · MECH</text>
      <text className="mf-dim-label" x="1118" y="834">SCALE 1:2</text>

      {/* Delicate interlocking mechanical gears */}
      <g transform="translate(1272 150)">
        <g className="mf-gear-cw" style={{ animationDuration: "42s" }}>
          <Gear teeth={10} outerR={76} innerR={28} strokeWidth={1.1} />
        </g>
      </g>
      <g transform="translate(1174 222)">
        <g className="mf-gear-ccw" style={{ animationDuration: "27s" }}>
          <Gear teeth={7} outerR={48} innerR={18} strokeWidth={1.1} />
        </g>
      </g>
      <g transform="translate(148 780)">
        <g className="mf-gear-ccw" style={{ animationDuration: "40s" }}>
          <Gear teeth={10} outerR={80} innerR={30} strokeWidth={1.1} />
        </g>
      </g>
      <g transform="translate(258 714)">
        <g className="mf-gear-cw" style={{ animationDuration: "25s" }}>
          <Gear teeth={7} outerR={50} innerR={19} strokeWidth={1.1} />
        </g>
      </g>
    </svg>
  );
}

function BackdropIllustration({ src, className }: { src: string; className: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" aria-hidden="true" draggable={false} decoding="async" className={`mf-illustration ${className}`} />;
}

function EngineeringBackdrop({ theme }: { theme: EngineeringTheme }) {
  if (theme === "classic") return null;
  const backdropClass =
    theme === "mech_lab"
      ? "mf-backdrop-lab"
      : theme === "mecha_mode"
      ? "mf-backdrop-mecha"
      : "mf-backdrop-blossom";
  return (
    <div className={`mf-theme-backdrop ${backdropClass}`} aria-hidden="true">
      {theme === "mech_lab" ? (
        <>
          <MechLabBackdrop />
          <BackdropIllustration src="/themes/lab-piston.png" className="mf-illus-piston" />
          <BackdropIllustration src="/themes/lab-robot-arm.png" className="mf-illus-robot" />
          <BackdropIllustration src="/themes/mecha/crankshaft.png" className="mf-illus-lab-engine" />
        </>
      ) : theme === "mecha_mode" ? (
        <>
          <MechaBackdrop />
          <BackdropIllustration src="/themes/mecha/robot-m.png" className="mf-illus-mecha-robot" />
          <BackdropIllustration src="/themes/mecha/v8-engine.png" className="mf-illus-mecha-engine" />
          <BackdropIllustration src="/themes/mecha/turbo.png" className="mf-illus-mecha-turbo" />
          <BackdropIllustration src="/themes/mecha/pistons.png" className="mf-illus-mecha-piston" />
          <BackdropIllustration src="/themes/mecha/arduino.png" className="mf-float-icon mf-float-arduino" />
          <BackdropIllustration src="/themes/mecha/stm32.png" className="mf-float-icon mf-float-stm32" />
          <BackdropIllustration src="/themes/mecha/servo.png" className="mf-float-icon mf-float-servo" />
          <BackdropIllustration src="/themes/mecha/gear.png" className="mf-float-icon mf-float-gear" />
          <BackdropIllustration src="/themes/mecha/robot-arm.png" className="mf-float-icon mf-float-robot-arm" />
          <BackdropIllustration src="/themes/mecha/crankshaft.png" className="mf-float-icon mf-float-crankshaft" />
        </>
      ) : (
        <>
          <BlossomBackdrop />
          <BackdropIllustration src="/themes/blossom/turbo.png" className="mf-illus-piston" />
          <BackdropIllustration src="/themes/blossom/robot-arm.png" className="mf-illus-robot" />
          <BackdropIllustration src="/themes/blossom/cute-robot.png" className="mf-illus-blossom-cute" />
          <BackdropIllustration src="/themes/blossom/engineer-book.png" className="mf-illus-blossom-book" />
          <BackdropIllustration src="/themes/blossom/gears.png" className="mf-illus-blossom-gears" />
        </>
      )}
      {theme === "mech_blossom" &&
        Array.from({ length: 8 }).map((_, i) => <span key={i} className="mf-particle" />)}
    </div>
  );
}

export function EngineeringThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<EngineeringTheme>("classic");
  const [allowed, setAllowed] = useState(false);

  const setTheme = useCallback(
    (next: EngineeringTheme) => {
      if (!allowed || !isSelectableTheme(next)) {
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

  return (
    <ThemeContext.Provider value={value}>
      <EngineeringBackdrop theme={theme} />
      <MechaReactionOverlay active={theme === "mecha_mode"} />
      <div className="relative z-30">{children}</div>
    </ThemeContext.Provider>
  );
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
      <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-card/70 p-1">
        {THEME_OPTIONS.map((option) => {
          const active = theme === option.id;
          return (
            <button
              key={option.id}
              type="button"
              title={option.title}
              onClick={() => setTheme(option.id)}
              className={`rounded-lg px-2 py-1.5 text-[11px] font-semibold leading-tight transition ${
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
