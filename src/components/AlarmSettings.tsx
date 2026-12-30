"use client";

import { useRef, useState, type ChangeEvent } from "react";
import {
  BUILT_IN_TONES,
  MAX_CUSTOM_SOUND_BYTES,
  previewAlarmSound,
  removeCustomSound,
  saveCustomSound,
  updateAlarmSettings,
  usePomodoroAlarm,
  validateCustomSoundFile,
} from "@/lib/alarm";
import {
  AlertTriangleIcon,
  BellIcon,
  CheckIcon,
  ChevronRightIcon,
  PlayIcon,
  TrashIcon,
  UploadIcon,
  VolumeIcon,
} from "@/components/Icons";
import { GearLoader } from "@/components/MechSuite";

export default function AlarmSettings() {
  const alarm = usePomodoroAlarm();
  const [open, setOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const selectedToneName =
    alarm.sound === "custom"
      ? alarm.customName || "Custom Sound"
      : BUILT_IN_TONES.find((t) => t.id === alarm.sound)?.name ??
        "Classic Bell";
  const summary = `${
    alarm.enabled ? "On" : "Muted"
  } · ${selectedToneName} · ${Math.round(alarm.volume * 100)}%`;
  const maxMb = Math.round(MAX_CUSTOM_SOUND_BYTES / (1024 * 1024));

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setError("");
    setSuccess("");
    const validation = validateCustomSoundFile(file);
    if (validation) {
      setError(validation);
      return;
    }

    setUploading(true);
    const result = await saveCustomSound(file);
    setUploading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSuccess(`Saved "${result.name}" and selected it as your alarm sound.`);
  }

  async function handleRemoveCustom() {
    setError("");
    setSuccess("");
    await removeCustomSound();
    setSuccess("Custom sound removed. Switched back to Classic Bell.");
  }

  return (
    <section className="card overflow-hidden p-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 p-4 text-left transition hover:bg-white/[0.02] sm:p-5"
      >
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              alarm.enabled
                ? "bg-accent/15 text-accentLight"
                : "bg-white/5 text-mute"
            }`}
          >
            <BellIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-white">
                Alarm Sound
              </h2>
              <span
                className={`rounded-full border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${
                  alarm.enabled
                    ? "border-ok/25 bg-ok/10 text-ok"
                    : "border-white/10 bg-surface text-mute"
                }`}
              >
                {alarm.enabled ? "On" : "Off"}
              </span>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-mute">{summary}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 text-mute">
          <span className="hidden text-[11px] sm:inline">
            {open ? "Close" : "Settings"}
          </span>
          <ChevronRightIcon
            className={`h-4 w-4 transition-transform ${
              open ? "rotate-90" : ""
            }`}
          />
        </div>
      </button>

      {open && (
        <div className="space-y-4 border-t border-white/5 p-4 sm:p-5">
          {/* Enable / disable */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-white/5 bg-surface/50 p-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-100">
                Enable Alarm
              </div>
              <div className="mt-0.5 text-[10px] text-mute">
                Play your sound and vibrate when a timer ends
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={alarm.enabled}
              aria-label="Enable alarm"
              onClick={() =>
                updateAlarmSettings({ enabled: !alarm.enabled })
              }
              className="mf-flip-switch"
            >
              <span className="mf-flip-switch-track" aria-hidden="true">
                <span className="mf-flip-switch-knob" />
              </span>
              <span className="mf-flip-switch-led" aria-hidden="true" />
            </button>
          </div>

          {/* Volume */}
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                <VolumeIcon className="h-3.5 w-3.5 text-mute" />
                Volume
              </span>
              <span className="font-mono text-[11px] text-mute">
                {Math.round(alarm.volume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={Math.round(alarm.volume * 100)}
              onChange={(e) =>
                updateAlarmSettings({ volume: Number(e.target.value) / 100 })
              }
              aria-label="Alarm volume"
              className="w-full cursor-pointer"
              style={{ accentColor: "#8B5CF6" }}
            />
          </div>

          {/* Tone selector */}
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-200">
                Alarm Tone
              </span>
              <button
                type="button"
                onClick={() => previewAlarmSound()}
                disabled={uploading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-accent/30 bg-accent/10 px-2.5 py-1.5 text-[11px] font-semibold text-accentLight transition hover:bg-accent/20 disabled:opacity-50"
              >
                <PlayIcon className="h-3 w-3" />
                Test / Preview
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {BUILT_IN_TONES.map((tone) => {
                const selected = alarm.sound === tone.id;
                return (
                  <button
                    key={tone.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => updateAlarmSettings({ sound: tone.id })}
                    className={`min-w-0 rounded-xl border p-3 text-left transition ${
                      selected
                        ? "border-accent bg-accent/15"
                        : "border-white/10 bg-surface/60 hover:border-white/20"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-white">
                        {tone.name}
                      </span>
                      {selected && (
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-accent text-white">
                          <CheckIcon className="h-2.5 w-2.5" />
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[10px] leading-snug text-mute">
                      {tone.description}
                    </p>
                  </button>
                );
              })}

              {alarm.customAvailable && (
                <button
                  type="button"
                  aria-pressed={alarm.sound === "custom"}
                  onClick={() => updateAlarmSettings({ sound: "custom" })}
                  className={`min-w-0 rounded-xl border p-3 text-left transition ${
                    alarm.sound === "custom"
                      ? "border-accent bg-accent/15"
                      : "border-white/10 bg-surface/60 hover:border-white/20"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-white">
                      Custom Sound
                    </span>
                    {alarm.sound === "custom" && (
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-accent text-white">
                        <CheckIcon className="h-2.5 w-2.5" />
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-[10px] text-mute">
                    {alarm.customName || "Uploaded audio"}
                  </p>
                </button>
              )}
            </div>
          </div>

          {/* Custom upload */}
          <div className="rounded-xl border border-white/10 bg-surface/50 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-100">
                  Custom Sound
                </div>
                <p className="mt-0.5 text-[10px] text-mute">
                  MP3, WAV, OGG or M4A · max {maxMb} MB · saved on this device
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".mp3,.wav,.ogg,.m4a,audio/mpeg,audio/wav,audio/ogg,audio/mp4"
                  className="hidden"
                  onChange={handleFileChange}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  className="btn-secondary px-3 py-1.5 text-xs"
                >
                  {uploading ? (
                    <>
                      <GearLoader size={14} className="mf-gear-loader-sm" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <>
                      <UploadIcon className="h-3.5 w-3.5" />
                      <span>{alarm.customAvailable ? "Replace" : "Upload"}</span>
                    </>
                  )}
                </button>
                {alarm.customAvailable && (
                  <button
                    type="button"
                    onClick={handleRemoveCustom}
                    disabled={uploading}
                    className="rounded-lg p-1.5 text-mute transition hover:bg-bad/10 hover:text-bad disabled:opacity-50"
                    title="Remove custom sound"
                    aria-label="Remove custom sound"
                  >
                    <TrashIcon className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>

            {alarm.customAvailable && (
              <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-accent/20 bg-accent/10 px-2.5 py-1.5 text-[11px]">
                <span className="min-w-0 truncate text-accentLight">
                  {alarm.customName || "Custom sound"}
                </span>
                <button
                  type="button"
                  onClick={() => updateAlarmSettings({ sound: "custom" })}
                  className={`shrink-0 font-semibold ${
                    alarm.sound === "custom"
                      ? "text-accentLight"
                      : "text-mute hover:text-white"
                  }`}
                >
                  {alarm.sound === "custom" ? "Selected" : "Use"}
                </button>
              </div>
            )}

            {error && (
              <p className="mt-2 flex items-start gap-1.5 text-[11px] text-bad">
                <AlertTriangleIcon className="mt-0.5 h-3 w-3 shrink-0" />
                <span>{error}</span>
              </p>
            )}
            {success && (
              <p className="mt-2 text-[11px] text-ok">{success}</p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
