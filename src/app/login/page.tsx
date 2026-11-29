"use client";

import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { SparklesIcon, MailIcon, LockIcon, ArrowRightIcon, AlertTriangleIcon } from "@/components/Icons";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"in" | "up">("in");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    const sb = supabaseBrowser();
    const { error } =
      mode === "in"
        ? await sb.auth.signInWithPassword({ email, password })
        : await sb.auth.signUp({ email, password });
    setBusy(false);
    if (error) return setMsg(error.message);
    if (mode === "up") return setMsg("Account created! Check your email to confirm, then sign in.");
    window.location.href = "/";
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center p-4">
      {/* Ambient background glow */}
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden">
        <div className="h-[380px] w-[380px] rounded-full bg-accent/15 blur-[120px]" />
      </div>

      <div className="relative w-full max-w-md space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-3">
          <div className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-tr from-accent via-purple-500 to-indigo-400 text-white shadow-glow">
            <SparklesIcon className="h-7 w-7" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white">MinaFlow</h1>
            <p className="mt-1 text-sm text-mute">Your intentional daily productivity sanctuary</p>
          </div>
        </div>

        {/* Card Form */}
        <div className="card border border-white/10 bg-card/80 backdrop-blur-xl p-6 sm:p-8 shadow-2xl">
          {/* Segmented Mode Switch */}
          <div className="flex rounded-xl border border-white/10 bg-surface p-1 mb-6">
            <button
              type="button"
              onClick={() => {
                setMode("in");
                setMsg("");
              }}
              className={`flex-1 rounded-lg py-2 text-xs font-semibold transition ${
                mode === "in"
                  ? "bg-accent text-white shadow-sm"
                  : "text-mute hover:text-slate-200"
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("up");
                setMsg("");
              }}
              className={`flex-1 rounded-lg py-2 text-xs font-semibold transition ${
                mode === "up"
                  ? "bg-accent text-white shadow-sm"
                  : "text-mute hover:text-slate-200"
              }`}
            >
              Create Account
            </button>
          </div>

          <form onSubmit={submit} className="space-y-4">
            <div>
              <label className="text-xs font-medium text-mute block mb-1.5">Email Address</label>
              <div className="relative flex items-center">
                <div className="pointer-events-none absolute left-3.5 text-mute">
                  <MailIcon className="h-4 w-4" />
                </div>
                <input
                  className="input pl-10"
                  type="email"
                  required
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-mute block mb-1.5">Password</label>
              <div className="relative flex items-center">
                <div className="pointer-events-none absolute left-3.5 text-mute">
                  <LockIcon className="h-4 w-4" />
                </div>
                <input
                  className="input pl-10"
                  type="password"
                  required
                  minLength={8}
                  placeholder="At least 8 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            </div>

            {msg && (
              <div
                className={`rounded-xl border p-3 text-xs flex items-start gap-2 ${
                  msg.includes("Account created")
                    ? "border-ok/30 bg-ok/10 text-ok"
                    : "border-warn/30 bg-warn/10 text-warn"
                }`}
              >
                <AlertTriangleIcon className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{msg}</span>
              </div>
            )}

            <button
              className="btn w-full shadow-glow py-3 font-semibold mt-2"
              disabled={busy}
            >
              {busy ? (
                <div className="flex items-center gap-2">
                  <div className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  <span>Please wait...</span>
                </div>
              ) : (
                <div className="flex items-center justify-center gap-2">
                  <span>{mode === "in" ? "Sign In to MinaFlow" : "Create Your Account"}</span>
                  <ArrowRightIcon className="h-4 w-4" />
                </div>
              )}
            </button>
          </form>
        </div>

        {/* Footer Note */}
        <p className="text-center text-xs text-mute/60">
          MinaFlow ensures your tasks and time blocks remain completely private to you.
        </p>
      </div>
    </main>
  );
}
