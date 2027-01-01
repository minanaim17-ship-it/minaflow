"use client";

import { memo, useEffect, useState } from "react";
import {
  SHARED_COMPLETION_SOUNDS,
  getSharedCompletionSound,
  previewSharedCompletionSound,
  setSharedCompletionSound,
  subscribeSharedCompletionSound,
  type SharedCompletionSoundId,
} from "@/lib/sharedSessionCompletion";

export const SharedCompletionSoundSettings = memo(
  function SharedCompletionSoundSettings() {
    const [sound, setSound] = useState<SharedCompletionSoundId>("default");

    useEffect(() => {
      const sync = () => setSound(getSharedCompletionSound());
      sync();
      return subscribeSharedCompletionSound(sync);
    }, []);

    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-surface/70 px-3.5 py-2.5">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-100">
            Completion sound
          </div>
          <div className="text-[10px] text-mute">
            Plays when a shared session finishes on time
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <label className="sr-only" htmlFor="shared-completion-sound">
            Completion sound
          </label>
          <select
            id="shared-completion-sound"
            value={sound}
            onChange={(event) => {
              const next = event.target.value as SharedCompletionSoundId;
              setSound(next);
              setSharedCompletionSound(next);
              previewSharedCompletionSound(next);
            }}
            className="rounded-xl border border-white/10 bg-card px-2.5 py-1.5 text-[11px] font-semibold text-slate-100 outline-none transition focus:border-accent"
          >
            {SHARED_COMPLETION_SOUNDS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => previewSharedCompletionSound(sound)}
            className="rounded-xl border border-white/10 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 transition hover:border-accent/50 hover:text-white active:scale-95"
          >
            Test
          </button>
        </div>
      </div>
    );
  }
);
