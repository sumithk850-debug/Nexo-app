"use client";

import { useEffect, useState } from "react";
import { Bell, BellOff } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";

/** Turns phone notifications on or off for finished runs. Android Chrome is the supported target. */

type PushState = "checking" | "unsupported" | "off" | "on" | "denied" | "busy" | "error";

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = base64.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

export function PushNotificationToggle() {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";
  const [state, setState] = useState<PushState>("checking");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!publicKey || typeof window === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        if (!cancelled) setState("unsupported");
        return;
      }
      if (Notification.permission === "denied") {
        if (!cancelled) setState("denied");
        return;
      }
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      const existing = await reg?.pushManager.getSubscription();
      if (!cancelled) setState(existing && Notification.permission === "granted" ? "on" : "off");
    })().catch(() => {
      if (!cancelled) setState("unsupported");
    });
    return () => { cancelled = true; };
  }, [publicKey]);

  async function enable() {
    setState("busy");
    setMessage("");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }
      const reg = (await navigator.serviceWorker.getRegistration("/sw.js")) ?? (await navigator.serviceWorker.register("/sw.js"));
      await navigator.serviceWorker.ready;
      const subscription = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      }));
      const response = await authenticatedFetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: subscription.toJSON() }),
      });
      if (!response.ok) throw new Error("Could not save the notification setting.");
      setState("on");
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : "Could not turn notifications on.");
    }
  }

  async function disable() {
    setState("busy");
    setMessage("");
    try {
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      const subscription = await reg?.pushManager.getSubscription();
      if (subscription) {
        await authenticatedFetch("/api/push/subscribe", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }
      setState("off");
    } catch {
      setState("error");
      setMessage("Could not turn notifications off. Try again.");
    }
  }

  if (state === "unsupported" || state === "checking") return null;

  const on = state === "on";
  return (
    <section className="rounded-xl border border-cyan/25 bg-cyan/5 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2">
          {on ? <Bell className="mt-0.5 h-4 w-4 shrink-0 text-cyan" /> : <BellOff className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" />}
          <div className="min-w-0">
            <h3 className="font-display text-sm font-semibold text-ink">Phone notifications</h3>
            <p className="mt-0.5 text-xs text-ink-muted">
              {state === "denied"
                ? "Notifications are blocked in this browser. Allow them in Chrome site settings to use this."
                : "Get a notification when a background run finishes. The notification only says that a run finished. Approvals still happen in chat."}
            </p>
            {message && <p role="alert" className="mt-1 text-xs text-red-400">{message}</p>}
          </div>
        </div>
        {state !== "denied" && (
          <button
            type="button"
            onClick={on ? disable : enable}
            disabled={state === "busy"}
            className="shrink-0 rounded-lg border border-cyan/35 px-3 py-1.5 text-xs font-semibold text-cyan transition hover:bg-cyan/10 disabled:opacity-50"
          >
            {state === "busy" ? "Working…" : on ? "Turn off" : "Turn on"}
          </button>
        )}
      </div>
    </section>
  );
}
