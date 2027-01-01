"use client";

import { useEffect, useRef, useState } from "react";
import {
  BellIcon,
  BellOffIcon,
  PlayIcon,
  TrashIcon,
  UploadIcon,
  VolumeIcon,
} from "@/components/Icons";
import {
  getNudgeSoundInfo,
  previewNudgeSound,
  resetNudgeSound,
  uploadNudgeSound,
  validateNudgeSoundFile,
} from "@/lib/nudge";
import {
  disableNudgePush,
  enableNudgePush,
  getNudgePushStatus,
  type NudgePushStatus,
} from "@/lib/push";
import { setNudgeEnabled, useSocialNotifications } from "@/lib/socialNotifications";
import { usePrivatePairMember } from "@/lib/privatePairClient";

export default function NudgeSettings() {
  const state = useSocialNotifications();
  const pairMember = usePrivatePairMember();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [soundName, setSoundName] = useState<string | null>(null);
  const [loadingSound, setLoadingSound] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushStatus, setPushStatus] = useState<NudgePushStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getNudgeSoundInfo().then((info) => {
      if (!active) return;
      setSoundName(info?.name ?? null);
      setLoadingSound(false);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void getNudgePushStatus().then((status) => {
      if (active) setPushStatus(status);
    });
    return () => {
      active = false;
    };
  }, []);

  async function handlePickSound(file: File | null) {
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (!file) return;
    setError(null);
    setNotice(null);
    const validation = validateNudgeSoundFile(file);
    if (validation) {
      setError(validation);
      return;
    }
    setUploading(true);
    const result = await uploadNudgeSound(file);
    setUploading(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setSoundName(result.name ?? "Custom nudge sound");
    setNotice("Custom nudge sound saved on this device.");
  }

  async function handleTestSound() {
    setError(null);
    setNotice(null);
    setTesting(true);
    try {
      const played = await previewNudgeSound({ allowPrivateDefault: pairMember });
      if (played) {
        setNotice("Test nudge sound played.");
      } else {
        setError("Could not play the test sound in this browser.");
      }
    } catch (testError) {
      console.warn("[Nudge] Test sound failed:", testError);
      setError("Could not play the test sound in this browser.");
    } finally {
      setTesting(false);
    }
  }

  async function handleResetSound() {
    setError(null);
    setNotice(null);
    setResetting(true);
    const err = await resetNudgeSound();
    setResetting(false);
    if (err) {
      setError(err);
      return;
    }
    setSoundName(null);
    setNotice(
      pairMember
        ? "Alternating default nudge sound restored."
        : "Default gentle chime restored."
    );
  }

  async function connectPush() {
    setPushBusy(true);
    try {
      const result = await enableNudgePush();
      setPushStatus(await getNudgePushStatus());
      if (result.status === "active") {
        setNotice("Nudge notifications enabled. Phone push is active on this device.");
      } else if (result.status === "blocked") {
        setError(
          "In-app nudges are on, but notifications are blocked. Allow notifications in browser settings to enable phone push."
        );
      } else if (result.status === "error") {
        setError(
          result.message
            ? `In-app nudges are on, but phone push failed: ${result.message}`
            : "In-app nudges are on, but phone push could not be enabled."
        );
      } else if (result.status === "unconfigured") {
        setNotice(
          "In-app nudges are on. Add NEXT_PUBLIC_VAPID_PUBLIC_KEY in Vercel to enable phone push."
        );
      } else if (result.status === "unsupported") {
        setNotice("In-app nudges are on. This browser does not support Web Push.");
      } else {
        setNotice(
          "In-app nudges are on. Allow notifications when prompted to enable phone push."
        );
      }
    } catch (enableError) {
      console.warn("[Nudge] Enable push failed:", enableError);
      setPushStatus(await getNudgePushStatus());
      setError("In-app nudges are on, but phone push could not be enabled.");
    } finally {
      setPushBusy(false);
    }
  }

  async function handleToggleNudge() {
    if (pushBusy) return;
    setError(null);
    setNotice(null);
    if (enabled) {
      setNudgeEnabled(false);
      setPushBusy(true);
      try {
        const result = await disableNudgePush();
        setPushStatus(await getNudgePushStatus());
        if (result.error) {
          setError(result.error);
        } else {
          setNotice("Nudge notifications turned off on this device.");
        }
      } finally {
        setPushBusy(false);
      }
      return;
    }
    setNudgeEnabled(true);
    await connectPush();
  }

  async function handleEnablePushClick() {
    if (pushBusy) return;
    setError(null);
    setNotice(null);
    await connectPush();
  }

  const enabled = state.nudgeEnabled;
  const ToggleIcon = enabled ? BellIcon : BellOffIcon;
  const pushStatusLabel =
    pushStatus === "active"
      ? "Active on this device"
      : pushStatus === "blocked"
      ? "Blocked in browser settings"
      : pushStatus === "unsupported"
      ? "Not supported by this browser"
      : pushStatus === "unconfigured"
      ? "VAPID public key not configured"
      : pushStatus === "inactive"
      ? enabled
        ? "Not enabled on this device"
        : "Off"
      : "Checking…";
  const pushStatusTone =
    pushStatus === "active"
      ? "text-ok"
      : pushStatus === "blocked"
      ? "text-bad"
      : "text-mute";

  return (
    <div className="mb-5 rounded-xl border border-white/10 bg-surface/50 p-3.5">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accentLight">
          <span className="text-sm leading-none" aria-hidden="true">👋</span>
        </span>
        <div>
          <div className="text-xs font-semibold text-slate-100">Nudge Notifications</div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-mute">
            Study pings from accepted friends. In-app alerts stay on this device; phone push can arrive when the app is closed.
          </p>
        </div>
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={`Nudge Notifications ${enabled ? "ON" : "OFF"}`}
        aria-busy={pushBusy}
        disabled={pushBusy}
        onClick={() => void handleToggleNudge()}
        className={`mt-3 flex w-full items-center justify-between gap-3 rounded-xl border p-2.5 text-left transition active:scale-[0.99] disabled:cursor-wait disabled:opacity-80 ${
          enabled
            ? "border-accent/35 bg-accent/10"
            : "border-white/10 bg-card/70 hover:border-white/20"
        }`}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <span
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
              enabled ? "bg-accent/20 text-accentLight" : "bg-surface text-mute"
            }`}
          >
            <ToggleIcon className="h-4 w-4" />
          </span>
          <span className="min-w-0">
            <span className="block text-xs font-semibold text-slate-100">
              Nudge Notifications {enabled ? "ON" : "OFF"}
            </span>
            <span className="mt-0.5 block text-[10px] leading-relaxed text-mute">
              {enabled
                ? "Incoming nudges show a toast and play your sound. Phone push also rings when the app is closed."
                : "Incoming nudges are silenced and hidden from the unread badge."}
            </span>
          </span>
        </span>
        <span
          aria-hidden="true"
          className={`relative h-5 w-9 shrink-0 rounded-full transition ${
            enabled ? "bg-accent" : "bg-white/15"
          }`}
        >
          <span
            className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${
              enabled ? "left-[1.125rem]" : "left-0.5"
            }`}
          />
        </span>
      </button>

      <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-card/70 px-3 py-2.5">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold text-slate-200">Phone Push</div>
          <div className={`mt-0.5 truncate text-[10px] ${pushStatusTone}`}>
            {pushStatusLabel}
          </div>
        </div>
        {enabled && pushStatus === "inactive" && (
          <button
            type="button"
            onClick={() => void handleEnablePushClick()}
            disabled={pushBusy}
            className="btn-secondary shrink-0 !px-2.5 !py-1 text-[10px] disabled:cursor-wait disabled:opacity-60"
          >
            {pushBusy ? "Enabling…" : "Enable Phone Push"}
          </button>
        )}
      </div>

      <div className="mt-2.5 rounded-xl border border-white/10 bg-card/70 p-3">
        <div className="text-[11px] font-semibold text-slate-200">Nudge Sound</div>
        <p className="mt-0.5 text-[10px] leading-relaxed text-mute">
          MP3, WAV, OGG, or M4A up to 3 MB. Stored in this browser with IndexedDB.
        </p>

        <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-white/5 bg-surface/70 px-2.5 py-2">
          <VolumeIcon className="h-4 w-4 shrink-0 text-accentLight" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[11px] font-medium text-slate-100">
              {loadingSound
                ? "Loading…"
                : soundName ||
                  (pairMember ? "Alternating default sound" : "Default gentle chime")}
            </div>
            <div className="text-[10px] text-mute">
              {soundName
                ? "Custom sound active"
                : pairMember
                ? "Alternates between default nudge sounds"
                : "Built-in Web Audio chime"}
            </div>
          </div>
        </div>

        <div className="mt-2.5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="btn-secondary !px-3 !py-1.5 text-xs"
          >
            <UploadIcon className="h-3.5 w-3.5" />
            {uploading ? "Uploading…" : "Upload Sound"}
          </button>
          <button
            type="button"
            onClick={() => void handleTestSound()}
            disabled={testing}
            className="btn !px-3 !py-1.5 text-xs"
          >
            <PlayIcon className="h-3.5 w-3.5" />
            {testing ? "Playing…" : "Test Sound"}
          </button>
          <button
            type="button"
            onClick={() => void handleResetSound()}
            disabled={resetting || loadingSound || !soundName}
            className="btn-ghost !px-2.5 !py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-50"
          >
            <TrashIcon className="h-3.5 w-3.5" />
            {resetting ? "Resetting…" : "Reset to Default"}
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".mp3,.wav,.ogg,.m4a,audio/mpeg,audio/wav,audio/ogg,audio/mp4,audio/x-m4a"
          className="hidden"
          aria-label="Upload custom nudge sound"
          onChange={(event) => void handlePickSound(event.target.files?.[0] ?? null)}
        />
      </div>

      {error && (
        <div className="mt-2.5 rounded-lg border border-bad/30 bg-bad/10 px-2.5 py-2 text-[11px] leading-relaxed text-bad">
          {error}
        </div>
      )}
      {notice && (
        <div className="mt-2.5 rounded-lg border border-ok/25 bg-ok/10 px-2.5 py-2 text-[11px] leading-relaxed text-ok">
          {notice}
        </div>
      )}
    </div>
  );
}
