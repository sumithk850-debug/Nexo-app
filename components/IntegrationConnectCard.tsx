"use client";

import { useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  Database,
  ExternalLink,
  Github,
  Globe,
  Link2,
  Loader2,
  Power,
  Settings2,
  Triangle,
} from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";
import type { ConnectableIntegration } from "@/lib/intentRouter";
import type { IntegrationConnectRequest } from "@/lib/integrationConnectBlock";

interface IntegrationMeta {
  title: string;
  description: string;
  accentClass: string;
  iconBgClass: string;
  buttonClass: string;
  connectLabel: string;
  enableLabel?: string;
  doneTitle: string;
  doneBody: string;
  oauthPath?: "/api/github/app-install" | "/api/vercel/login" | "/api/supabase/login";
  togglePath?: "/api/integrations/wikipedia" | "/api/browser/extension-toggle";
  setupHref?: string;
}

const INTEGRATION_META: Record<ConnectableIntegration, IntegrationMeta> = {
  github: {
    title: "GitHub",
    description: "Connect your GitHub account so KYVORIX can inspect your repositories, pull requests, and code securely.",
    accentClass: "border-cyan/30 bg-cyan/[0.06] text-cyan",
    iconBgClass: "border-cyan/25 bg-cyan/10 text-cyan",
    buttonClass: "border-cyan/40 bg-cyan/15 text-ink hover:bg-cyan/25",
    connectLabel: "Connect GitHub",
    doneTitle: "GitHub connected",
    doneBody: "Send your message again and KYVORIX will check your repository.",
    oauthPath: "/api/github/app-install",
  },
  vercel: {
    title: "Vercel",
    description: "Connect your Vercel account so KYVORIX can check your projects, deployments, and build logs.",
    accentClass: "border-sky-400/30 bg-sky-400/[0.06] text-sky-300",
    iconBgClass: "border-sky-400/25 bg-sky-400/10 text-sky-300",
    buttonClass: "border-sky-400/40 bg-sky-400/15 text-ink hover:bg-sky-400/25",
    connectLabel: "Connect Vercel",
    doneTitle: "Vercel connected",
    doneBody: "Send your message again and KYVORIX will check your deployments.",
    oauthPath: "/api/vercel/login",
  },
  supabase: {
    title: "Supabase",
    description: "Connect your Supabase account so KYVORIX can inspect your projects, tables, and database safely.",
    accentClass: "border-emerald-400/30 bg-emerald-400/[0.06] text-emerald-300",
    iconBgClass: "border-emerald-400/25 bg-emerald-400/10 text-emerald-300",
    buttonClass: "border-emerald-400/40 bg-emerald-400/15 text-ink hover:bg-emerald-400/25",
    connectLabel: "Connect Supabase",
    doneTitle: "Supabase connected",
    doneBody: "Send your message again and KYVORIX will inspect your database.",
    oauthPath: "/api/supabase/login",
  },
  wikipedia: {
    title: "Wikipedia",
    description: "Turn on Wikipedia so KYVORIX can fetch verified encyclopedia summaries directly inside your chats.",
    accentClass: "border-amber-300/30 bg-amber-300/[0.06] text-amber-200",
    iconBgClass: "border-amber-300/25 bg-amber-300/10 text-amber-200",
    buttonClass: "border-amber-300/40 bg-amber-300/15 text-ink hover:bg-amber-300/25",
    connectLabel: "Enable Wikipedia",
    enableLabel: "Enable Wikipedia",
    doneTitle: "Wikipedia enabled",
    doneBody: "Wikipedia is now active. Send your message again to look this up right away.",
    togglePath: "/api/integrations/wikipedia",
  },
  browser: {
    title: "Browser Extension",
    description: "Enable and pair the KYVORIX Browser Extension so your open desktop tab can be read or inspected from chat.",
    accentClass: "border-cyan/30 bg-cyan/[0.06] text-cyan",
    iconBgClass: "border-cyan/25 bg-cyan/10 text-cyan",
    buttonClass: "border-cyan/40 bg-cyan/15 text-ink hover:bg-cyan/25",
    connectLabel: "Set up Extension",
    enableLabel: "Turn On Extension",
    doneTitle: "Browser Extension turned on",
    doneBody: "The extension is now enabled. Send your message again to use your open browser tab.",
    togglePath: "/api/browser/extension-toggle",
    setupHref: "/browser-automation",
  },
};

function IntegrationIcon({ integration }: { integration: ConnectableIntegration }) {
  switch (integration) {
    case "github":
      return <Github className="h-4 w-4" />;
    case "vercel":
      return <Triangle className="h-3.5 w-3.5 fill-current" />;
    case "supabase":
      return <Database className="h-4 w-4" />;
    case "wikipedia":
      return <BookOpen className="h-4 w-4" />;
    case "browser":
      return <Globe className="h-4 w-4" />;
  }
}

export function IntegrationConnectCard({
  request,
  userId,
  onOpenIntegrations,
}: {
  request: IntegrationConnectRequest;
  userId?: string;
  onOpenIntegrations?: () => void;
}) {
  const meta = INTEGRATION_META[request.integration];
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  const isDisabledToggle = request.state === "disabled" && Boolean(meta.togglePath);
  const isWikipediaToggle = request.integration === "wikipedia" && Boolean(meta.togglePath);
  const isBrowserSetupLink = request.integration === "browser" && request.state === "disconnected";

  async function handlePrimaryAction() {
    if (busy) return;
    if (!userId) {
      setError("Please sign in first to connect this integration.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (meta.oauthPath) {
        const response = await authenticatedFetch(meta.oauthPath, { method: "POST" });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || typeof data.authorizationUrl !== "string") {
          setError(typeof data.error === "string" ? data.error : `Could not start ${meta.title} connection.`);
          return;
        }
        window.location.assign(data.authorizationUrl);
        return;
      }

      if (meta.togglePath) {
        const response = await authenticatedFetch(meta.togglePath, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId, enabled: true }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          setError(typeof data.error === "string" ? data.error : `Could not enable ${meta.title}.`);
          return;
        }
        if (request.integration === "browser" && typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("kyvorix:browser-extension-toggle", { detail: { enabled: true } }));
        }
        setDone(true);
      }
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <section
        className="my-2.5 rounded-2xl border border-emerald-400/30 bg-emerald-400/[0.06] px-4 py-3 text-emerald-300"
        aria-live="polite"
      >
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-400/25 bg-emerald-400/10">
            <CheckCircle2 className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1 text-xs leading-5">
            <p className="text-sm font-semibold text-ink">{meta.doneTitle}</p>
            <p className="mt-0.5 text-ink-muted">{meta.doneBody}</p>
          </div>
        </div>
      </section>
    );
  }

  const stateLabel = request.state === "disabled" ? "Turned off" : "Not connected";
  const actionLabel = isDisabledToggle || isWikipediaToggle
    ? (meta.enableLabel ?? meta.connectLabel)
    : meta.connectLabel;

  return (
    <section
      className={`my-2.5 rounded-2xl border px-4 py-3.5 shadow-[0_10px_28px_rgba(0,0,0,0.22)] ${meta.accentClass}`}
      aria-live="polite"
    >
      <div className="flex items-start gap-3">
        <div className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${meta.iconBgClass}`}>
          <IntegrationIcon integration={request.integration} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-ink">Connect {meta.title}</p>
            <span className="inline-flex items-center gap-1 rounded-full border border-current/20 bg-void/40 px-2 py-0.5 text-[10px] font-medium text-ink-muted">
              <span className="h-1.5 w-1.5 rounded-full bg-current opacity-80" />
              {stateLabel}
            </span>
          </div>
          <p className="mt-1 text-xs leading-5 text-ink-muted">
            {request.reason || meta.description}
          </p>
          {error && (
            <p className="mt-2 text-xs text-rose-300" role="alert">
              {error}
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {isBrowserSetupLink && meta.setupHref ? (
              <a
                href={meta.setupHref}
                className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition sm:min-h-0 sm:py-1.5 ${meta.buttonClass}`}
              >
                <Link2 className="h-3.5 w-3.5" />
                {actionLabel}
                <ExternalLink className="h-3 w-3 opacity-80" />
              </a>
            ) : (
              <button
                type="button"
                onClick={() => void handlePrimaryAction()}
                disabled={busy}
                className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition disabled:opacity-50 sm:min-h-0 sm:py-1.5 ${meta.buttonClass}`}
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : isDisabledToggle || isWikipediaToggle ? (
                  <Power className="h-3.5 w-3.5" />
                ) : (
                  <Link2 className="h-3.5 w-3.5" />
                )}
                {actionLabel}
              </button>
            )}
            {onOpenIntegrations && (
              <button
                type="button"
                onClick={onOpenIntegrations}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-edge bg-void/40 px-3 text-xs font-medium text-ink-muted transition hover:border-cyan/30 hover:text-ink sm:min-h-0 sm:py-1.5"
              >
                <Settings2 className="h-3.5 w-3.5" />
                Open Integrations
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
