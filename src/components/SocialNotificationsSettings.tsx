"use client";

import { useEffect, useRef, useState } from "react";
import { BellIcon, PlayIcon, TrashIcon, UploadIcon, VolumeIcon } from "@/components/Icons";
import { SocialAlertsToggle } from "@/components/SocialNotificationsUI";
import {
  getBrowserNotificationPermission,
  previewSocialNotificationSound,
  requestBrowserNotificationPermission,
  resetSocialNotificationSound,
  uploadSocialNotificationSound,
  useSocialNotifications,
  validateSocialNotificationSoundFile,
  type BrowserNotificationPermission,
} from "@/lib/socialNotifications";

export default function SocialNotificationsSettings() {
  const state = useSocialNotifications();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [permission, setPermission] = useState<BrowserNotificationPermission>("default");

  useEffect(() => {
    const refresh = () => setPermission(getBrowserNotificationPermission());
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  async function handlePickSound(file: File | null) {
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (!file) return;
    setError(null);
    setWarning(null);
    setNotice(null);
    const validation = validateSocialNotificationSoundFile(file);
    if (validation) {
      setError(validation);
      return;
    }
    setUploading(true);
    const result = await uploadSocialNotificationSound(file);
    setUploading(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    if (result.warning) setWarning(result.warning);
    setNotice(
      result.source === "local"
        ? "Custom social notification sound saved on this device."
        : "Custom social notification sound uploaded and saved."
    );
  }

  async function handleTestSound() {
    setError(null);
    setTesting(true);
    try {
      await previewSocialNotificationSound();
      setNotice("Test sound played. Pomodoro sounds are separate.");
    } catch (testError) {
      console.warn("[SocialNotifications] Test sound failed:", testError);
      setError("Could not play the test sound in this browser.");
    } finally {
      setTesting(false);
    }
  }

  async function handleResetSound() {
    setError(null);
    setWarning(null);
    setNotice(null);
    setResetting(true);
    try {
      const cloudError = await resetSocialNotificationSound();
      setNotice("Default gentle chime restored.");
      if (cloudError) {
        setWarning("Default sound restored on this device, but profile sync failed.");
      }
    } catch (resetError) {
      console.warn("[SocialNotifications] Reset sound failed:", resetError);
      setError("Could not reset the custom sound. Please try again.");
    } finally {
      setResetting(false);
    }
  }

  async function handleEnableBrowser() {
    setError(null);
    const next = await requestBrowserNotificationPermission();
    setPermission(next);
    if (next === "granted") {
      setNotice("Browser notifications enabled for background tabs.");
    } else if (next === "denied") {
      setWarning("Browser notifications were blocked. You can allow them in your browser settings.");
    }
  }

  return (
    <div className="mb-5 rounded-xl border border-white/10 bg-surface/50 p-3.5">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accentLight">
          <BellIcon className="h-3.5 w-3.5" />
        </span>
        <div>
          <div className="text-xs font-semibold text-slate-100">Social Notifications</div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-mute">
            Real-time gifts, reactions, and support comments from friends.
          </p>
        </div>
      </div>

      <div className="mt-3">
        <SocialAlertsToggle variant="settings" />
      </div>

      <div className="mt-3 rounded-xl border border-white/10 bg-card/70 p-3">
        <div className="text-[11px] font-semibold text-slate-200">Social Notification Sound</div>
        <p className="mt-0.5 text-[10px] leading-relaxed text-mute">
          MP3, WAV, OGG, or M4A up to 3 MB. Used only for social alerts — Pomodoro sounds stay
          separate.
        </p>

        <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-white/5 bg-surface/70 px-2.5 py-2">
          <VolumeIcon className="h-4 w-4 shrink-0 text-accentLight" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[11px] font-medium text-slate-100">
              {state.soundUrl ? state.soundName || "Custom sound" : "Default gentle chime"}
            </div>
            <div className="text-[10px] text-mute">
              {state.soundUrl ? "Custom sound active" : "Built-in Web Audio chime"}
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
            {uploading ? "Uploading…" : state.soundUrl ? "Replace Custom Sound" : "Upload Custom Sound"}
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
          {state.soundUrl && (
            <button
              type="button"
              onClick={() => void handleResetSound()}
              disabled={resetting}
              className="btn-ghost !px-2.5 !py-1.5 text-xs"
            >
              <TrashIcon className="h-3.5 w-3.5" />
              {resetting ? "Resetting…" : "Reset to Default Sound"}
            </button>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".mp3,.wav,.ogg,.m4a,audio/mpeg,audio/wav,audio/ogg,audio/mp4,audio/x-m4a"
          className="hidden"
          aria-label="Upload custom social notification sound"
          onChange={(event) => void handlePickSound(event.target.files?.[0] ?? null)}
        />
      </div>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/5 bg-card/60 px-2.5 py-2">
        <div className="min-w-0">
          <div className="text-[11px] font-medium text-slate-200">Browser notifications</div>
          <div className="text-[10px] text-mute">
            Only fires when MinaFlow is open in a background tab.
          </div>
        </div>
        {permission === "granted" ? (
          <span className="shrink-0 rounded-full border border-ok/25 bg-ok/10 px-2 py-0.5 text-[10px] font-semibold text-ok">
            Enabled
          </span>
        ) : permission === "denied" ? (
          <span className="shrink-0 rounded-full border border-bad/25 bg-bad/10 px-2 py-0.5 text-[10px] font-semibold text-bad">
            Blocked in browser
          </span>
        ) : permission === "unsupported" ? (
          <span className="shrink-0 rounded-full border border-white/10 bg-surface px-2 py-0.5 text-[10px] font-medium text-mute">
            Not supported
          </span>
        ) : (
          <button
            type="button"
            onClick={() => void handleEnableBrowser()}
            className="btn-secondary shrink-0 !px-2.5 !py-1.5 text-[11px]"
          >
            Enable
          </button>
        )}
      </div>

      {error && (
        <div className="mt-2.5 rounded-lg border border-bad/30 bg-bad/10 px-2.5 py-2 text-[11px] leading-relaxed text-bad">
          {error}
        </div>
      )}
      {warning && (
        <div className="mt-2.5 rounded-lg border border-warn/30 bg-warn/10 px-2.5 py-2 text-[11px] leading-relaxed text-warn">
          {warning}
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
