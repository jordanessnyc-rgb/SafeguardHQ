"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell, BellOff, BellRing, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { pushDeviceState, removePushDevice, savePushDevice, sendTestPush, type PushPrefs } from "@/app/(app)/push-actions";
import { cn } from "@/lib/utils";

const PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";
const DEFAULTS: PushPrefs = { texts: true, emails: false, mentions: true };
const KEY = "ess-push-dismissed";

function keyBytes(base64: string) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

type State = "loading" | "unsupported" | "needs-install" | "not-set-up" | "blocked" | "off" | "on";

/** This device's push state and the three things you can do with it: turn on, change, turn off. */
function usePush() {
  const [state, setState] = useState<State>("loading");
  const [prefs, setPrefs] = useState<PushPrefs>(DEFAULTS);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
      const installed = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
      const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
      // An iPhone only offers push to a site that is on the home screen.
      if (!supported) return live && setState(ios && !installed ? "needs-install" : "unsupported");
      if (!PUBLIC_KEY) return live && setState("not-set-up");
      if (Notification.permission === "denied") return live && setState("blocked");
      try {
        const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
        const sub = await reg.pushManager.getSubscription();
        const known = sub ? await pushDeviceState(sub.endpoint) : null;
        if (!live) return;
        if (known) setPrefs(known);
        setState(sub && known ? "on" : "off");
      } catch {
        if (live) setState("unsupported");
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const save = useCallback(async (next: PushPrefs) => {
    setBusy(true);
    try {
      if ((await Notification.requestPermission()) !== "granted") {
        setState(Notification.permission === "denied" ? "blocked" : "off");
        return false;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(PUBLIC_KEY) }));
      const res = await savePushDevice(sub.toJSON(), next, navigator.userAgent);
      if (!res.ok) {
        toast.error(res.error ?? "Couldn't turn notifications on.");
        return false;
      }
      setPrefs(next);
      setState("on");
      return true;
    } catch {
      toast.error("Couldn't turn notifications on for this device.");
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const turnOff = useCallback(async () => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await removePushDevice(sub.endpoint);
        await sub.unsubscribe();
      }
      setState("off");
    } finally {
      setBusy(false);
    }
  }, []);

  return { state, prefs, setPrefs, busy, save, turnOff };
}

const ROWS: { key: keyof PushPrefs; label: string; hint: string }[] = [
  { key: "texts", label: "Texts and missed calls", hint: "A new text or a call nobody picked up." },
  { key: "mentions", label: "Mentions and assignments", hint: "Someone @mentions you or assigns you a conversation." },
  { key: "emails", label: "Emails", hint: "Every new email. This can be a lot." },
];

const WHY: Partial<Record<State, string>> = {
  unsupported: "This browser can't show notifications from the CRM.",
  "needs-install": "On an iPhone, put ESS CRM on your home screen first (Share, then Add to Home Screen) and open it from there.",
  "not-set-up": "Notifications haven't been switched on for the CRM yet. Your developer needs to add the notification keys (see the runbook).",
  blocked: "Notifications are blocked for the CRM on this device. Allow them in your phone or browser settings, then come back.",
};

/** The bell in the menu: opens "Notifications on this device". */
export function PushButton({ className }: { className?: string }) {
  const p = usePush();
  const on = p.state === "on";
  const Icon = on ? BellRing : p.state === "blocked" ? BellOff : Bell;
  return (
    <Dialog>
      <DialogTrigger aria-label="Notifications on this device" title="Notifications" className={cn("relative flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground", className)}>
        <Icon className={cn("size-4", on && "text-primary")} />
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Notifications on this device</DialogTitle>
          <DialogDescription>Each phone or computer is switched on separately. AIRnyc messages only ever say that something arrived.</DialogDescription>
        </DialogHeader>
        {p.state === "loading" ? (
          <p className="text-sm text-muted-foreground">Checking…</p>
        ) : WHY[p.state] ? (
          <p className="rounded-xl bg-muted p-3 text-sm">{WHY[p.state]}</p>
        ) : (
          <div className="space-y-3">
            <ul className="divide-y rounded-2xl ring-1 ring-black/[0.06] dark:ring-white/10">
              {ROWS.map((r) => (
                <li key={r.key}>
                  <label className="flex cursor-pointer items-start gap-3 p-3">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4 accent-primary"
                      checked={p.prefs[r.key]}
                      disabled={p.busy}
                      onChange={(e) => {
                        const next = { ...p.prefs, [r.key]: e.currentTarget.checked };
                        // While off, ticking a box only changes what "Turn on" will ask for.
                        if (on) void p.save(next);
                        else p.setPrefs(next);
                      }}
                    />
                    <span className="text-sm">
                      <span className="block font-medium">{r.label}</span>
                      <span className="block text-xs text-muted-foreground">{r.hint}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              {on ? (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={p.busy}
                    onClick={async () => {
                      const r = await sendTestPush();
                      if (r.ok) toast.success("Test sent. It should appear in a moment.");
                      else toast.error("The test couldn't be sent.");
                    }}
                  >
                    Send a test
                  </Button>
                  <Button size="sm" variant="ghost" disabled={p.busy} onClick={() => void p.turnOff().then(() => toast.success("Notifications are off for this device."))}>
                    Turn off
                  </Button>
                </>
              ) : (
                <Button size="sm" disabled={p.busy} onClick={() => void p.save(p.prefs).then((ok) => ok && toast.success("Notifications are on for this device."))}>
                  <Bell /> Turn on notifications
                </Button>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** A one-time card on phones, once the app is on the home screen, offering to turn notifications on. */
export function PushPrompt() {
  const p = usePush();
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    const installed = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
    let dismissed = false;
    try {
      dismissed = localStorage.getItem(KEY) === "1";
    } catch {}
    const t = window.setTimeout(() => setHidden(!installed || dismissed), 0);
    return () => window.clearTimeout(t);
  }, []);
  if (hidden || p.state !== "off") return null;
  const close = () => {
    try {
      localStorage.setItem(KEY, "1");
    } catch {}
    setHidden(true);
  };
  return (
    <aside aria-label="Turn on notifications" className="mb-4 flex items-start gap-3 rounded-2xl bg-card p-3.5 shadow-card ring-1 ring-primary/20 md:hidden">
      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Bell className="size-5" /></span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">Get notified about new texts</p>
        <p className="mt-0.5 text-xs text-muted-foreground">Texts, missed calls and mentions, straight to this phone.</p>
        <Button size="sm" className="mt-2" disabled={p.busy} onClick={() => void p.save(DEFAULTS).then((ok) => ok && (toast.success("Notifications are on for this phone."), close()))}>
          Turn on
        </Button>
      </div>
      <button type="button" onClick={close} aria-label="Dismiss" className="-m-1 rounded-lg p-1 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
    </aside>
  );
}
