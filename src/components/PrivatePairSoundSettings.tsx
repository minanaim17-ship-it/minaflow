"use client";

import { useEffect, useRef, useState } from "react";
import { PlayIcon, TrashIcon, UploadIcon, VolumeIcon } from "@/components/Icons";
import {
  getSlotSoundInfo,
  previewSlotSound,
  resetSlotSound,
  uploadSlotSound,
  validateNudgeSoundFile,
  type FriendSoundSlot,
} from "@/lib/nudge";
import { usePrivatePairMember } from "@/lib/privatePairClient";

function SoundSlotCard({
  slot,
  title,
  description,
  defaultLabel,
  defaultHint,
  resetNotice,
}: {
  slot: FriendSoundSlot;
  title: string;
  description: string;
  defaultLabel: string;
  defaultHint: string;
  resetNotice: string;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [soundName, setSoundName] = useState<string | null>(null);
  const [loadingSound, setLoadingSound] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getSlotSoundInfo(slot).then((info) => {
      if (!active) return;
      setSoundName(info?.name ?? null);
      setLoadingSound(false);
    });
    return () => {
      active = false;
    };
  }, [slot]);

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
    const result = await uploadSlotSound(slot, file);
    setUploading(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setSoundName(result.name ?? null);
    setNotice(`${title} saved on this device.`);
  }

  async function handleTestSound() {
    setError(null);
    setNotice(null);
    setTesting(true);
    try {
      const played = await previewSlotSound(slot, { allowPrivateDefault: true });
      if (played) {
        setNotice(`${title} test played.`);
      } else {
        setError("Could not play the test sound in this browser.");
      }
    } catch (testError) {
      console.warn(`[PrivatePair] ${slot} test failed:`, testError);
      setError("Could not play the test sound in this browser.");
    } finally {
      setTesting(false);
    }
  }

  async function handleResetSound() {
    setError(null);
    setNotice(null);
    setResetting(true);
    const err = await resetSlotSound(slot);
    setResetting(false);
    if (err) {
      setError(err);
      return;
    }
    setSoundName(null);
    setNotice(resetNotice);
  }

  return (
    <div className="rounded-xl border border-white/10 bg-card/70 p-3">
      <div className="text-[11px] font-semibold text-slate-200">{title}</div>
      <p className="mt-0.5 text-[10px] leading-relaxed text-mute">{description}</p>

      <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-white/5 bg-surface/70 px-2.5 py-2">
        <VolumeIcon className="h-4 w-4 shrink-0 text-accentLight" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[11px] font-medium text-slate-100">
            {loadingSound ? "Loading…" : soundName || defaultLabel}
          </div>
          <div className="text-[10px] text-mute">
            {soundName ? "Custom sound active" : defaultHint}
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
        aria-label={`Upload custom ${title.toLowerCase()}`}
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

export default function PrivatePairSoundSettings() {
  const pairMember = usePrivatePairMember();
  if (!pairMember) return null;

  return (
    <div className="mb-5 rounded-xl border border-white/10 bg-surface/50 p-3.5">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accentLight">
          <span className="text-sm leading-none" aria-hidden="true">✨</span>
        </span>
        <div>
          <div className="text-xs font-semibold text-slate-100">Private Pair Sounds</div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-mute">
            Custom sounds for Nudge, Scream, Coffee Break, Celebrate, and Request Coins actions between the approved pair. Stored in this browser with IndexedDB.
          </p>
        </div>
      </div>

      <div className="mt-3 grid gap-2.5">
        <SoundSlotCard
          slot="scream"
          title="Scream Sound"
          description="MP3, WAV, OGG, or M4A up to 3 MB. Plays when your approved friend screams at you."
          defaultLabel="Private default sound"
          defaultHint="Private pair default audio"
          resetNotice="Private default scream sound restored."
        />
        <SoundSlotCard
          slot="coffee"
          title="Coffee Break Sound"
          description="MP3, WAV, OGG, or M4A up to 3 MB. Overrides the default coffee break sound."
          defaultLabel="Private default sound"
          defaultHint="Private pair default coffee audio"
          resetNotice="Private default coffee break sound restored."
        />
        <SoundSlotCard
          slot="celebrate"
          title="Celebrate Sound"
          description="MP3, WAV, OGG, or M4A up to 3 MB. Overrides the random default celebration sounds."
          defaultLabel="Random private default sounds"
          defaultHint="Random default celebration audio"
          resetNotice="Random default celebration sounds restored."
        />
        <SoundSlotCard
          slot="coins"
          title="Request Coins Sound"
          description="MP3, WAV, OGG, or M4A up to 3 MB. Overrides the default Request Coins sound."
          defaultLabel="Default request coins sound"
          defaultHint="Private pair default coins audio"
          resetNotice="Default request coins sound restored."
        />
      </div>
    </div>
  );
}
