"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SunIcon, CheckCircleIcon, FlameIcon, SparklesIcon, LogOutIcon, ClockIcon, BarChartIcon, EditIcon, UsersIcon } from "@/components/Icons";
import Avatar from "@/components/Avatar";
import Odometer from "@/components/Odometer";
import { SocialAlertsToggle } from "@/components/SocialNotificationsUI";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useEffect, useState } from "react";
import { loadState, subscribe } from "@/lib/study";
import { openProfileModal, useGamification } from "@/lib/gamification";
import { lockE2EE } from "@/lib/e2ee";

const items = [
  { href: "/",       label: "Today",    icon: SunIcon },
  { href: "/tasks",  label: "Tasks",    icon: CheckCircleIcon },
  { href: "/habits", label: "Habits",   icon: FlameIcon },
  { href: "/study",  label: "Pomodoro", icon: ClockIcon },
  { href: "/report", label: "Report",   icon: BarChartIcon },
  { href: "/leaderboard", label: "Friends", icon: UsersIcon },
];

export default function Nav() {
  const pathname = usePathname();
  const [timerRunning, setTimerRunning] = useState(false);
  const profile = useGamification();

  // Show a pulse indicator on the Pomodoro nav item when timer is active
  useEffect(() => {
    const read = () => {
      try {
        const s = loadState();
        setTimerRunning(s.timer?.status === "running");
      } catch { /* localStorage unavailable */ }
    };
    read();
    return subscribe(read);
  }, []);

  async function handleSignOut() {
    const sb = supabaseBrowser();
    await lockE2EE();
    await sb.auth.signOut();
    window.location.href = "/login";
  }

  return (
    <>
      {/* Desktop Sidebar */}
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col justify-between border-r border-white/5 bg-surface/90 p-5 backdrop-blur-xl md:flex z-30">
        <div className="space-y-6">
          {/* Brand */}
          <Link href="/" className="flex items-center gap-3 px-2 group">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-tr from-accent via-purple-500 to-indigo-400 text-white shadow-glow transition group-hover:scale-105">
              <SparklesIcon className="h-5 w-5" />
            </div>
            <div>
              <div className="font-bold tracking-tight text-white text-lg flex items-center gap-2">
                MinaFlow
                <span className="rounded-md bg-accent/20 px-1.5 py-0.5 text-[10px] font-medium text-accentLight">PRO</span>
              </div>
              <p className="text-[11px] text-mute">Daily Focus & Rhythm</p>
            </div>
          </Link>

          {/* Nav Items */}
          <nav className="space-y-1.5">
            {items.map((item) => {
              const active = pathname === item.href;
              const Icon = item.icon;
              const isPomodoro = item.href === "/study";
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`group flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-all ${
                    active
                      ? "bg-accent/15 text-white border border-accent/30 shadow-sm"
                      : "text-mute hover:bg-white/5 hover:text-slate-100"
                  }`}
                >
                  <div className="relative">
                    <Icon
                      className={`h-4 w-4 transition-transform group-hover:scale-110 ${
                        active ? "text-accentLight" : "text-mute group-hover:text-slate-300"
                      }`}
                    />
                    {/* Timer-running pulse badge */}
                    {isPomodoro && timerRunning && !active && (
                      <span className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-accentLight animate-pulse" />
                    )}
                  </div>
                  <span>{item.label}</span>
                  {active && (
                    <span className="ml-auto h-1.5 w-1.5 rounded-full bg-accent animate-pulse" />
                  )}
                  {isPomodoro && timerRunning && active && (
                    <span className="ml-auto text-[10px] font-medium text-accentLight animate-pulse">●</span>
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Profile + Sign Out */}
        <div className="space-y-2.5 border-t border-white/5 pt-4">
          <SocialAlertsToggle variant="sidebar" />
          <button
            type="button"
            onClick={openProfileModal}
            className="group flex w-full items-center gap-3 rounded-xl border border-white/10 bg-card/80 p-2.5 text-left transition hover:border-accent/30 hover:bg-cardHover"
            aria-label="Edit profile"
          >
            <Avatar src={profile.avatarUrl} name={profile.name} size={36} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-white">{profile.name}</div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-mute">
                <span className="inline-flex items-center gap-1 font-medium text-accentLight">
                  {profile.currencyEmoji} <Odometer value={profile.points} />
                </span>
                <span className="text-white/20">•</span>
                <span className="inline-flex items-center gap-0.5">
                  <FlameIcon className={`h-3 w-3 ${profile.streak > 0 ? "text-warn" : "text-mute"}`} />
                  {profile.streak}d
                </span>
              </div>
            </div>
            <EditIcon className="h-3.5 w-3.5 text-mute transition group-hover:text-accentLight" />
          </button>
          <button
            onClick={handleSignOut}
            className="flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium text-mute transition hover:bg-bad/10 hover:text-bad"
          >
            <LogOutIcon className="h-4 w-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Bottom Navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-white/10 bg-surface/95 backdrop-blur-sm px-2 py-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:hidden">
        {items.map((item) => {
          const active = pathname === item.href;
          const Icon = item.icon;
          const isPomodoro = item.href === "/study";
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-xl px-0.5 py-1.5 text-[10px] font-medium transition ${
                active ? "text-accentLight" : "text-mute hover:text-slate-200"
              }`}
            >
              <div
                className={`relative flex h-9 w-10 items-center justify-center rounded-full transition ${
                  active ? "bg-accent/20" : ""
                }`}
              >
                <Icon className={`h-4.5 w-4.5 ${active ? "text-accentLight" : "text-mute"}`} style={{ width: 18, height: 18 }} />
                {isPomodoro && timerRunning && !active && (
                  <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-accentLight animate-pulse" />
                )}
              </div>
              <span className="max-w-full truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}
