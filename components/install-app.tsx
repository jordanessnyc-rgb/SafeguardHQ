"use client";

import { useEffect, useState } from "react";
import { Share, Smartphone, X } from "lucide-react";
import { Button } from "@/components/ui/button";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
const KEY = "ess-install-dismissed";

/**
 * A one-time card on phones offering to put the CRM on the home screen. Android/Chrome gets an Install
 * button; iPhone has no such button, so it gets the two taps to do it. Hidden once installed or dismissed.
 */
export function InstallApp() {
  const [mode, setMode] = useState<"android" | "ios" | null>(null);
  const [event, setEvent] = useState<InstallEvent | null>(null);

  useEffect(() => {
    const installed = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
    let dismissed = false;
    try {
      dismissed = localStorage.getItem(KEY) === "1";
    } catch {}
    if (installed || dismissed) return;
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setEvent(e as InstallEvent);
      setMode("android");
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    const ua = navigator.userAgent;
    const ios = /iPad|iPhone|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
    const timer = ios ? window.setTimeout(() => setMode((m) => m ?? "ios"), 0) : undefined;
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.clearTimeout(timer);
    };
  }, []);

  if (!mode) return null;
  const close = () => {
    try {
      localStorage.setItem(KEY, "1");
    } catch {}
    setMode(null);
  };

  return (
    <aside aria-label="Install the app" className="mb-4 flex items-start gap-3 rounded-2xl bg-card p-3.5 shadow-card ring-1 ring-primary/20 md:hidden">
      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Smartphone className="size-5" /></span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">Put ESS CRM on your home screen</p>
        {mode === "android" ? (
          <>
            <p className="mt-0.5 text-xs text-muted-foreground">It opens like an app, full screen, with its own icon.</p>
            <Button
              size="sm"
              className="mt-2"
              onClick={async () => {
                await event?.prompt();
                const choice = await event?.userChoice;
                if (choice?.outcome === "accepted") close();
              }}
            >
              Install
            </Button>
          </>
        ) : (
          <p className="mt-0.5 text-xs text-muted-foreground">
            In Safari, tap <Share aria-label="Share" className="inline size-3.5 align-text-bottom" /> Share, then <span className="font-medium text-foreground">Add to Home Screen</span>.
          </p>
        )}
      </div>
      <button type="button" onClick={close} aria-label="Dismiss" className="-m-1 rounded-lg p-1 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
    </aside>
  );
}
