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
  getPetSoundInfo,
  previewPetSound,
  readPetSoundEnabled,
  resetPetSound,
  uploadPetSound,
  validatePetSoundFile,
  writePetSoundEnabled,
} from "@/lib/petSound";

export default function PetSoundSettings({ allowDefault }: { allowDefault: boolean }) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [soundName, setSoundName] = useState<string | null>(null);
  const [loadingSound, setLoadingSound] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setEnabled(readPetSoundEnabled());
    let active = true;
    void getPetSoundInfo().then((info) => {
      if (!active) return;
      setSoundName(info?.name ?? null);
      setLoadingSound(false);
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
    const validation = validatePetSoundFile(file);
    if (validation) {
      setError(validation);
      return;
    }
    setUploading(true);
    const result = await uploadPetSound(file);
    setUploading(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setSoundName(result.name ?? "Custom pet sound");
    setNotice("Custom pet click sound saved on this device.");
  }

  async function handleTestSound() {
    setError(null);
    setNotice(null);
    setTesting(true);
    try {
      const played = await previewPetSound({ allowDefault });
      if (played) {
        setNotice("Test pet sound played.");
      } else {
        setError("Could not play the test sound in this browser.");
      }
    } catch (testError) {
      console.warn("[PetSound] Test sound failed:", testError);
      setError("Could not play the test sound in this browser.");
    } finally {
      setTesting(false);
    }
  }

  async function handleResetSound() {
    setError(null);
    setNotice(null);
    setResetting(true);
    const err = await resetPetSound();
    setResetting(false);
    if (err) {
      setError(err);
      return;
    }
    setSoundName(null);
    setNotice(
      allowDefault
        ? "Default pet sound restored."
        : "Custom sound cleared. Your pet stays silent until you upload a sound."
    );
  }

  function toggleEnabled() {
    const next = !enabled;
    setEnabled(next);
    writePetSoundEnabled(next);
  }

  const ToggleIcon = enabled ? BellIcon : BellOffIcon;
  const canTest = Boolean(soundName) || allowDefault;
  const activeLabel = loadingSound
    ? "Loading…"
    : soundName || (allowDefault ? "Default pet sound" : "No sound (silent)");
  const activeSubLabel = soundName
    ? "Custom sound active"
    : allowDefault
    ? "Bundled default sound for this account"
    : "Upload a sound to enable pet clicks";

  return (
    <div className="mt-3 rounded-xl border border-white/10 bg-card/70 p-3">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accentLight">
          <VolumeIcon className="h-3.5 w-3.5" />
        </span>
        <div>
          <div className="text-xs font-semibold text-slate-100">Companion Sound</div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-mute">
            Play a sound whenever you tap your pet. Stored on this device only.
          </p>
        </div>
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={`Pet click sound ${enabled ? "ON" : "OFF"}`}
        onClick={toggleEnabled}
        className={`mt-3 flex w-full items-center justify-between gap-3 rounded-xl border p-2.5 text-left transition active:scale-[0.99] ${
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
              Pet Click Sound {enabled ? "ON" : "OFF"}
            </span>
            <span className="mt-0.5 block text-[10px] leading-relaxed text-mute">
              {enabled
                ? "Tap the pet to hear your selected sound."
                : "Pet clicks stay silent until you unmute."}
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

      <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-white/5 bg-surface/70 px-2.5 py-2">
        <VolumeIcon className="h-4 w-4 shrink-0 text-accentLight" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[11px] font-medium text-slate-100">{activeLabel}</div>
          <div className="text-[10px] text-mute">{activeSubLabel}</div>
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
          disabled={testing || !canTest}
          title={canTest ? "Play the active pet sound" : "Upload a sound to test it"}
          className="btn !px-3 !py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-50"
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
        aria-label="Upload custom pet sound"
        onChange={(event) => void handlePickSound(event.target.files?.[0] ?? null)}
      />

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
