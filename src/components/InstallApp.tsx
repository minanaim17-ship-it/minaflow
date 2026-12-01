"use client";

import { useEffect, useState } from "react";

type BeforeInstall = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

function isStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    ("standalone" in navigator && Boolean((navigator as Navigator & { standalone?: boolean }).standalone))
  );
}

function isIos() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

export default function InstallApp() {
  const [prompt, setPrompt] = useState<BeforeInstall | null>(null);
  const [visible, setVisible] = useState(false);
  const [ios, setIos] = useState(false);

  useEffect(() => {
    if (isStandalone()) return;
    if (localStorage.getItem("minaflow-install-dismiss") === "1") return;
    setIos(isIos());
    setVisible(true);
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPrompt(event as BeforeInstall);
      setVisible(true);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  if (!visible) return null;

  async function install() {
    if (!prompt) return;
    await prompt.prompt();
    const choice = await prompt.userChoice;
    if (choice.outcome === "accepted") setVisible(false);
    setPrompt(null);
  }

  function dismiss() {
    localStorage.setItem("minaflow-install-dismiss", "1");
    setVisible(false);
  }

  return (
    <div className="px-4 pt-[max(0.75rem,env(safe-area-inset-top))] md:px-8 md:pt-6">
      <div className="mx-auto flex max-w-4xl flex-col gap-2 rounded-2xl border border-accent/30 bg-card px-4 py-3 shadow-card sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-semibold text-white">حمّلي MinaFlow على الموبايل</p>
          <p className="text-xs text-mute">
            {ios
              ? "من Safari: مشاركة، ثم «إضافة إلى الشاشة الرئيسية». هتفتح بعد كده كتطبيق من غير متصفح."
              : "التطبيق يتسطّب على الشاشة الرئيسية ويفتح لوحده، مش جوه تاب المتصفح."}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {prompt && (
            <button type="button" onClick={install} className="btn px-3 py-2 text-xs">
              تحميل
            </button>
          )}
          <button type="button" onClick={dismiss} className="btn-secondary px-3 py-2 text-xs">
            لاحقًا
          </button>
        </div>
      </div>
    </div>
  );
}
