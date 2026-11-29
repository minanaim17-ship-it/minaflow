"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SunIcon, CheckCircleIcon, FlameIcon, SparklesIcon, LogOutIcon } from "@/components/Icons";
import { supabaseBrowser } from "@/lib/supabase/client";

const items = [
  { href: "/", label: "Today", icon: SunIcon },
  { href: "/tasks", label: "Tasks", icon: CheckCircleIcon },
  { href: "/habits", label: "Habits", icon: FlameIcon },
];

export default function Nav() {
  const pathname = usePathname();

  async function handleSignOut() {
    const sb = supabaseBrowser();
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
                  <Icon
                    className={`h-4 w-4 transition-transform group-hover:scale-110 ${
                      active ? "text-accentLight" : "text-mute group-hover:text-slate-300"
                    }`}
                  />
                  <span>{item.label}</span>
                  {active && (
                    <span className="ml-auto h-1.5 w-1.5 rounded-full bg-accent animate-pulse" />
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* User / Sign Out Footer */}
        <div className="border-t border-white/5 pt-4">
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
      <nav className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-white/10 bg-surface/90 px-4 py-2 backdrop-blur-xl pb-[max(0.75rem,env(safe-area-inset-bottom))] md:hidden">
        {items.map((item) => {
          const active = pathname === item.href;
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center gap-1 rounded-xl px-6 py-1.5 text-xs font-medium transition ${
                active ? "text-accentLight" : "text-mute hover:text-slate-200"
              }`}
            >
              <div
                className={`flex h-8 w-12 items-center justify-center rounded-full transition ${
                  active ? "bg-accent/20" : ""
                }`}
              >
                <Icon className={`h-4 w-4 ${active ? "text-accentLight" : "text-mute"}`} />
              </div>
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}
