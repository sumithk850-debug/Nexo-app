"use client";

import { useState, useEffect, useCallback } from "react";
import { X, Brain, ScreenShare, MessageSquareText, Languages, Cpu, Trash2, Save, Check, Github, LogIn, Globe, Code2, Terminal, Palette, SlidersHorizontal } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { linkGithubIdentity } from "@/lib/auth";
import { authenticatedFetch } from "@/lib/authFetch";
import { NEXO_MODELS, type NexoModelId } from "@/lib/models";
import { RepoSelector } from "./RepoSelector";
import { EnvironmentRunnerSetup } from "./EnvironmentRunnerSetup";
import { PushNotificationToggle } from "./PushNotificationToggle";
import { applyTheme, getStoredAccent, getStoredTheme, type AccentColor, type Theme } from "@/lib/theme";

interface UserSettings {
  custom_persona: string;
  memory_content: string;
  screen_share_enabled: boolean;
  search_grounding_enabled: boolean;
  code_review_enabled: boolean;
  environment_access_enabled: boolean;
  response_length: "short" | "balanced" | "detailed";
  language_preference: "auto" | "sinhala" | "english";
  default_model: string;
}

const DEFAULT_SETTINGS: UserSettings = {
  custom_persona: "",
  memory_content: "",
  screen_share_enabled: false,
  search_grounding_enabled: true,
  code_review_enabled: false,
  environment_access_enabled: false,
  response_length: "balanced",
  language_preference: "auto",
  default_model: "nexio-1.1",
};

export function SettingsPanel({
  open,
  onClose,
  sessionId,
  userId,
  onClearHistory,
  onSettingsChange,
}: {
  open: boolean;
  onClose: () => void;
  sessionId: string;
  userId?: string;
  onClearHistory: () => void;
  onSettingsChange?: (settings: UserSettings) => void;
}) {
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [memoryDraft, setMemoryDraft] = useState("");
  const [personaDraft, setPersonaDraft] = useState("");
  const [saved, setSaved] = useState(false);
  const [memorySaving, setMemorySaving] = useState(false);
  const [memorySaveState, setMemorySaveState] = useState<"idle" | "saved" | "error">("idle");
  const [confirmClear, setConfirmClear] = useState(false);
  const [loading, setLoading] = useState(true);
  const [githubUsername, setGithubUsername] = useState<string | null>(null);
  const [githubLoading, setGithubLoading] = useState(true);
  const [identityLinking, setIdentityLinking] = useState(false);
  const [identityLinkMessage, setIdentityLinkMessage] = useState("");
  const [environmentAccessSaving, setEnvironmentAccessSaving] = useState(false);
  const [environmentAccessError, setEnvironmentAccessError] = useState("");
  const [activeCategory, setActiveCategory] = useState<"general" | "ai" | "appearance" | "accounts" | "privacy" | "data">("general");
  const [theme, setTheme] = useState<Theme>("dark");
  const [accent, setAccent] = useState<AccentColor>("cyan");
  const [appearanceSaving, setAppearanceSaving] = useState(false);
  const [appearanceMessage, setAppearanceMessage] = useState("");

  const loadGithubConnection = useCallback(async () => {
    if (!userId) return;
    setGithubLoading(true);
    try {
      const res = await authenticatedFetch(`/api/github/status?userId=${userId}`);
      const data = await res.json();
      setGithubUsername(data.connected ? data.githubUsername : null);
    } catch {
      setGithubUsername(null);
    } finally {
      setGithubLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!open) return;

    // Long-term settings belong to the authenticated user, not to the browser
    // session. This lets the same saved memory follow the user across devices.
    if (userId) {
      void loadSettings(userId);
      void loadGithubConnection();
    } else {
      setSettings(DEFAULT_SETTINGS);
      setMemoryDraft("");
      setPersonaDraft("");
      setLoading(false);
    }
  }, [open, userId, loadGithubConnection]);

  async function loadSettings(settingsUserId: string) {
    setLoading(true);
    const { data, error } = await supabase
      .from("user_settings")
      .select("*")
      .eq("user_id", settingsUserId)
      .maybeSingle();

    if (error) {
      console.error("[settings] Could not load user settings:", error.message);
    }

    const { data: authData } = await supabase.auth.getUser();
    const metadata = authData.user?.user_metadata ?? {};
    const savedTheme = ["system", "light", "dark", "nebula", "emerald", "matrix", "amethyst", "slate"].includes(metadata.theme_preference) ? metadata.theme_preference as Theme : getStoredTheme();
    const savedAccent = ["cyan", "blue", "purple", "green", "gold", "pink"].includes(metadata.accent_color) ? metadata.accent_color as AccentColor : getStoredAccent();
    setTheme(savedTheme);
    setAccent(savedAccent);
    applyTheme(savedTheme, savedAccent);

    if (data) {
      const loaded = {
        memory_content: data.memory_content ?? "",
        screen_share_enabled: data.screen_share_enabled ?? false,
        search_grounding_enabled: data.search_grounding_enabled ?? true,
        code_review_enabled: data.code_review_enabled ?? false,
        environment_access_enabled: data.environment_access_enabled === true,
        response_length: data.response_length ?? "balanced",
        language_preference: data.language_preference ?? "auto",
        default_model: data.default_model ?? "nexio-1.1",
        custom_persona: data.custom_persona ?? "",
      };
      setSettings(loaded);
      setMemoryDraft(loaded.memory_content);
      setPersonaDraft(loaded.custom_persona);
    }
    setLoading(false);
  }

  async function handleLinkGithubSignIn() {
    setIdentityLinking(true);
    setIdentityLinkMessage("");
    try {
      const { error } = await linkGithubIdentity();
      if (error) setIdentityLinkMessage(error.message || "Could not link GitHub sign-in.");
    } catch {
      setIdentityLinkMessage("Could not link GitHub sign-in. Please try again.");
    } finally {
      setIdentityLinking(false);
    }
  }

  function handleConnectGithub() {
    if (!userId) {
      alert("Please wait a moment and try again — your account is still loading.");
      return;
    }
    void authenticatedFetch("/api/github/login", { method: "POST" })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok || typeof data.authorizationUrl !== "string") {
          throw new Error(data.error ?? "Could not start the secure GitHub connection flow.");
        }
        window.location.assign(data.authorizationUrl);
      })
      .catch((error) => console.error("[settings] GitHub OAuth start failed:", error));
  }

  async function handleDisconnectGithub() {
    if (!userId) return;
    await authenticatedFetch(`/api/github/status?userId=${userId}`, { method: "DELETE" });
    setGithubUsername(null);
  }

  async function saveSettings(
    next: UserSettings,
    optimistic = true
  ): Promise<{ success: boolean; error?: string }> {
    // Toggles and preference buttons must respond immediately to a touch. Their
    // local state is applied first while the database write continues in the
    // background; a failed write never makes the control feel unresponsive.
    const applyLocalSettings = () => {
      setSettings(next);
      onSettingsChange?.(next);
    };

    if (optimistic) applyLocalSettings();

    if (!userId) {
      const error = "Sign in is required before saving long-term memory.";
      console.warn("[settings]", error);
      return { success: false, error };
    }

    const values = { ...next, updated_at: new Date().toISOString() };

    // First update the user's existing row. If this is the first saved memory,
    // insert a new row instead. This does not depend on a user_id unique-index
    // conflict target and works with the user_id table already in production.
    const { data: updated, error: updateError } = await supabase
      .from("user_settings")
      .update(values)
      .eq("user_id", userId)
      .select("user_id")
      .maybeSingle();

    if (updateError) {
      console.error("[settings] Could not update user settings:", updateError.message);
      return { success: false, error: updateError.message };
    }

    if (!updated) {
      const { error: insertError } = await supabase
        .from("user_settings")
        .insert({ user_id: userId, ...values });

      if (insertError) {
        console.error("[settings] Could not create user settings:", insertError.message);
        return { success: false, error: insertError.message };
      }
    }

    if (!optimistic) applyLocalSettings();
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
    return { success: true };
  }

  
  async function handleSavePersona() {
    setMemorySaving(true);
    await saveSettings({ ...settings, custom_persona: personaDraft }, false);
    setMemorySaving(false);
  }

  async function handleSaveMemory() {
    setMemorySaving(true);
    setMemorySaveState("idle");
    try {
      const result = await saveSettings({ ...settings, memory_content: memoryDraft }, false);
      setMemorySaveState(result.success ? "saved" : "error");
    } finally {
      setMemorySaving(false);
    }
  }

  async function handleToggleEnvironmentAccess() {
    if (environmentAccessSaving || !userId) return;
    setEnvironmentAccessSaving(true);
    setEnvironmentAccessError("");
    const enabled = !settings.environment_access_enabled;
    try {
      const response = await authenticatedFetch("/api/settings/environment-access", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.enabled !== enabled) {
        throw new Error(typeof result.error === "string" ? result.error : "Could not verify the saved permission.");
      }
      const updated = { ...settings, environment_access_enabled: enabled };
      setSettings(updated);
      onSettingsChange?.(updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (error) {
      setEnvironmentAccessError(error instanceof Error
        ? error.message
        : "Could not save Environment Access. Command execution remains disabled until the setting is saved.");
      await loadSettings(userId);
    } finally {
      setEnvironmentAccessSaving(false);
    }
  }

  function handleAppearancePreview(nextTheme: Theme, nextAccent: AccentColor) {
    setTheme(nextTheme); setAccent(nextAccent); setAppearanceMessage("");
    applyTheme(nextTheme, nextAccent);
  }

  async function handleSaveAppearance() {
    if (!userId || appearanceSaving) return;
    setAppearanceSaving(true);
    setAppearanceMessage("");
    try {
      const { error } = await supabase.auth.updateUser({ data: { theme_preference: theme, accent_color: accent } });
      if (error) throw error;
      setAppearanceMessage("Appearance saved to your account.");
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (error) {
      console.error("[settings] Could not sync appearance preferences:", error);
      setAppearanceMessage("Could not sync this appearance preference to your account. The preview remains active on this device.");
    } finally {
      setAppearanceSaving(false);
    }
  }

  function handleClearHistory() {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    onClearHistory();
    setConfirmClear(false);
  }

  if (!open) return null;

  const memoryDirty = memoryDraft !== settings.memory_content;

  const personaDirty = personaDraft !== settings.custom_persona;


  return (
    <div
      className="fixed inset-0 z-[100] flex justify-end bg-ink/40 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="h-full w-full max-w-3xl overflow-y-auto border-l border-edge bg-panel shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 flex items-center justify-between border-b border-edge bg-panel px-5 py-4">
          <h2 className="font-display text-lg font-bold text-ink">Settings</h2>
          <button onClick={onClose} className="text-ink-faint hover:text-ink" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav aria-label="Settings categories" className="sticky top-[57px] z-10 grid grid-cols-2 gap-2 border-b border-edge bg-panel/95 px-4 py-3 backdrop-blur sm:grid-cols-3">
          {([
            ["general", "General", "Language and response style"],
            ["ai", "AI Preferences", "Models and intelligent tools"],
            ["appearance", "Appearance", "Theme and accent colours"],
            ["accounts", "Connected Accounts", "GitHub and environment access"],
            ["privacy", "Privacy & Security", "Permissions and privacy"],
            ["data", "Data & History", "Memory and chat history"],
          ] as const).map(([id, label, description]) => (
            <button key={id} type="button" onClick={() => setActiveCategory(id)} aria-pressed={activeCategory === id}
              className={`rounded-xl border px-3 py-2 text-left transition ${activeCategory === id ? "border-cyan/50 bg-cyan/10 text-cyan shadow-[0_0_20px_rgba(0,229,255,0.07)]" : "border-edge bg-void/30 text-ink-muted hover:border-cyan/30 hover:text-ink"}`}>
              <span className="block text-xs font-semibold">{label}</span>
              <span className="mt-0.5 hidden text-[10px] opacity-70 sm:block">{description}</span>
            </button>
          ))}
        </nav>

        {loading ? (
          <div className="p-5 text-sm text-ink-muted">Loading…</div>
        ) : (
          <div className="space-y-6 p-5">
            {/* GitHub identity sign-in is separate from repository access. */}
            <section hidden={activeCategory !== "accounts"}>
              <div className="flex items-center gap-2 text-ink">
                <Github className="h-4 w-4 text-cyan" />
                <h3 className="font-display text-sm font-semibold">GitHub Sign-in</h3>
              </div>
              <p className="mt-1 text-xs text-ink-muted">Link GitHub to this signed-in KYVORIX account so you can use it to sign in next time. This is separate from repository permissions.</p>
              <button onClick={handleLinkGithubSignIn} disabled={!userId || identityLinking} className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-edge bg-void py-2.5 text-sm font-medium text-ink transition hover:border-cyan/40 disabled:opacity-50">
                <Github className="h-4 w-4" /> {identityLinking ? "Opening GitHub…" : "Link GitHub sign-in"}
              </button>
              {identityLinkMessage && <p role="status" className="mt-2 text-xs text-ink-muted">{identityLinkMessage}</p>}
            </section>

            {/* GitHub Repository Connection */}
            <section hidden={activeCategory !== "accounts"}>
              <div className="flex items-center gap-2 text-ink">
                <Github className="h-4 w-4 text-cyan" />
                <h3 className="font-display text-sm font-semibold">GitHub</h3>
              </div>
              <p className="mt-1 text-xs text-ink-muted">
                Connect your GitHub account so KYVORIX Craft V3 can read your repositories and propose code changes for your approval.
              </p>

              {!userId ? (
                <p className="mt-2 text-xs text-ink-faint">Sign in to your KYVORIX account first to connect GitHub.</p>
              ) : githubLoading ? (
                <p className="mt-2 text-xs text-ink-faint">Checking connection…</p>
              ) : githubUsername ? (
                <>
                  <div className="mt-2 flex items-center justify-between rounded-lg border border-edge bg-void px-3 py-2.5">
                    <span className="text-sm text-ink">
                      Connected as <span className="font-semibold">@{githubUsername}</span>
                    </span>
                    <button
                      onClick={handleDisconnectGithub}
                      className="text-xs font-medium text-red-500 hover:underline"
                    >
                      Disconnect
                    </button>
                  </div>
                  {userId && <><RepoSelector userId={userId} /><EnvironmentRunnerSetup /></>}
                </>
              ) : (
                <button
                  onClick={handleConnectGithub}
                  className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-edge bg-void py-2.5 text-sm font-medium text-ink transition hover:border-cyan/40"
                >
                  <LogIn className="h-4 w-4" />
                  Connect GitHub
                </button>
              )}
            </section>

            {/* Long-term Memory */}
            <section hidden={activeCategory !== "data"} className="border-t border-edge pt-5">
              <div className="flex items-center gap-2 text-ink">
                <Brain className="h-4 w-4 text-cyan" />
                <h3 className="font-display text-sm font-semibold">Long-term Memory</h3>
              </div>
              <p className="mt-1 text-xs text-ink-muted">
                Add anything you want KYVORIX to always remember about you — your name, preferences, or context. Tap Save to store it permanently.
              </p>
              <textarea
                value={memoryDraft}
                onChange={(e) => {
                  setMemoryDraft(e.target.value);
                  setMemorySaveState("idle");
                }}
                placeholder="e.g. My name is Hasith, I'm a developer from Sri Lanka…"
                rows={3}
                className="mt-2 w-full resize-none rounded-lg border border-edge bg-void px-3 py-2 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-cyan/50"
              />
              <button
                onClick={handleSaveMemory}
                disabled={!memoryDirty || memorySaving}
                className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-cyan py-2 text-sm font-semibold text-white transition hover:bg-cyan-dim disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Save className="h-4 w-4" />
                {memorySaving
                  ? "Saving…"
                  : memorySaveState === "error"
                  ? "Save failed — retry"
                  : memorySaveState === "saved" || !memoryDirty
                  ? "Saved"
                  : "Save memory"}
              </button>
            </section>

            <div hidden={activeCategory !== "accounts"}><PushNotificationToggle /></div>

            {/* Command execution is denied by default and must also be checked server-side. */}
            <section hidden={activeCategory !== "accounts"} className="rounded-xl border border-cyan/25 bg-cyan/5 p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-2">
                  <Terminal className="mt-0.5 h-4 w-4 flex-shrink-0 text-cyan" />
                  <div>
                    <h3 className="font-display text-sm font-semibold text-ink">Environment Access</h3>
                    <p className="mt-1 text-xs leading-5 text-ink-muted">
                      Allow KYVORIX to run approved development tasks in an isolated GitHub Actions runner. This does not authorize GitHub pushes, Main merges, or production deployments.
                    </p>
                    <p className="mt-1 text-[11px] text-ink-faint">Maximum runtime per task: 4 hours. Default: OFF.</p>
                  </div>
                </div>
                <button
                  onClick={handleToggleEnvironmentAccess}
                  disabled={!userId || environmentAccessSaving}
                  className={`relative mt-0.5 h-6 w-11 flex-shrink-0 rounded-full transition disabled:cursor-not-allowed disabled:opacity-50 ${
                    settings.environment_access_enabled ? "bg-cyan" : "bg-edge"
                  }`}
                  aria-label="Toggle Environment Access"
                  aria-pressed={settings.environment_access_enabled}
                >
                  <span
                    className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${
                      settings.environment_access_enabled ? "left-5" : "left-0.5"
                    }`}
                  />
                </button>
              </div>
              {environmentAccessSaving && <p className="mt-2 text-xs text-ink-muted">Saving permission…</p>}
              {environmentAccessError && <p role="alert" className="mt-2 text-xs text-red-500">{environmentAccessError}</p>}
            </section>

            {/* Web Search Grounding */}
            <section hidden={activeCategory !== "ai"} className="flex items-center justify-between">
              <div className="flex items-start gap-2">
                <Globe className="mt-0.5 h-4 w-4 flex-shrink-0 text-cyan" />
                <div>
                  <h3 className="font-display text-sm font-semibold text-ink">Web Search Grounding</h3>
                  <p className="text-xs text-ink-muted">Allow KYVORIX to search the web for fresh, up-to-date information when answering your questions.</p>
                </div>
              </div>
              <button
                onClick={() => saveSettings({ ...settings, search_grounding_enabled: !settings.search_grounding_enabled })}
                className={`relative h-6 w-11 flex-shrink-0 rounded-full transition ${
                  settings.search_grounding_enabled ? "bg-cyan" : "bg-edge"
                }`}
                aria-label="Toggle web search grounding"
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${
                    settings.search_grounding_enabled ? "left-5" : "left-0.5"
                  }`}
                />
              </button>
            </section>

            {/* Code Review Mode */}
            <section hidden={activeCategory !== "ai"} className="flex items-center justify-between">
              <div className="flex items-start gap-2">
                <Code2 className="mt-0.5 h-4 w-4 flex-shrink-0 text-cyan" />
                <div>
                  <h3 className="font-display text-sm font-semibold text-ink">Code Review Mode</h3>
                  <p className="text-xs text-ink-muted">When enabled, Craft V3 will provide deep code analysis — reviewing quality, bugs, and suggesting improvements for any code you share.</p>
                </div>
              </div>
              <button
                onClick={() => saveSettings({ ...settings, code_review_enabled: !settings.code_review_enabled })}
                className={`relative h-6 w-11 flex-shrink-0 rounded-full transition ${
                  settings.code_review_enabled ? "bg-cyan" : "bg-edge"
                }`}
                aria-label="Toggle code review mode"
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${
                    settings.code_review_enabled ? "left-5" : "left-0.5"
                  }`}
                />
              </button>
            </section>

            {/* Screen Share */}
            <section hidden={activeCategory !== "privacy"} className="flex items-center justify-between">
              <div className="flex items-start gap-2">
                <ScreenShare className="mt-0.5 h-4 w-4 flex-shrink-0 text-cyan" />
                <div>
                  <h3 className="font-display text-sm font-semibold text-ink">Share screen with KYVORIX</h3>
                  <p className="text-xs text-ink-muted">Allow KYVORIX to request screen access during chats.</p>
                </div>
              </div>
              <button
                onClick={() => saveSettings({ ...settings, screen_share_enabled: !settings.screen_share_enabled })}
                className={`relative h-6 w-11 flex-shrink-0 rounded-full transition ${
                  settings.screen_share_enabled ? "bg-cyan" : "bg-edge"
                }`}
                aria-label="Toggle screen share permission"
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${
                    settings.screen_share_enabled ? "left-5" : "left-0.5"
                  }`}
                />
              </button>
            </section>

            {/* Response Length */}
            <section hidden={activeCategory !== "general"}>
              <div className="flex items-center gap-2 text-ink">
                <MessageSquareText className="h-4 w-4 text-cyan" />
                <h3 className="font-display text-sm font-semibold">Response Length</h3>
              </div>
              <div className="mt-2 flex gap-2">
                {(["short", "balanced", "detailed"] as const).map((opt) => (
                  <button
                    key={opt}
                    onClick={() => saveSettings({ ...settings, response_length: opt })}
                    className={`flex-1 rounded-lg border px-3 py-2 text-xs font-medium capitalize transition ${
                      settings.response_length === opt
                        ? "border-cyan bg-cyan/10 text-cyan"
                        : "border-edge text-ink-muted hover:border-cyan/30"
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            </section>

            {/* Language Preference */}
            <section hidden={activeCategory !== "general"}>
              <div className="flex items-center gap-2 text-ink">
                <Languages className="h-4 w-4 text-cyan" />
                <h3 className="font-display text-sm font-semibold">Language</h3>
              </div>
              <div className="mt-2 flex gap-2">
                {(["auto", "sinhala", "english"] as const).map((opt) => (
                  <button
                    key={opt}
                    onClick={() => saveSettings({ ...settings, language_preference: opt })}
                    className={`flex-1 rounded-lg border px-3 py-2 text-xs font-medium capitalize transition ${
                      settings.language_preference === opt
                        ? "border-cyan bg-cyan/10 text-cyan"
                        : "border-edge text-ink-muted hover:border-cyan/30"
                    }`}
                  >
                    {opt === "auto" ? "Auto" : opt}
                  </button>
                ))}
              </div>
            </section>

            {/* Default Model */}
            <section hidden={activeCategory !== "ai"}>
              <div className="flex items-center gap-2 text-ink">
                <Cpu className="h-4 w-4 text-cyan" />
                <h3 className="font-display text-sm font-semibold">Default Model</h3>
              </div>
              <select
                value={settings.default_model}
                onChange={(e) => saveSettings({ ...settings, default_model: e.target.value })}
                className="mt-2 w-full rounded-lg border border-edge bg-void px-3 py-2 text-sm text-ink focus:outline-none focus:border-cyan/50"
              >
                {NEXO_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </section>

            {activeCategory === "appearance" && (
              <section className="space-y-5">
                <div className="flex items-center gap-3">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-cyan/25 bg-cyan/10 text-cyan"><Palette className="h-5 w-5" /></span>
                  <div><h3 className="font-display text-base font-bold text-ink">Appearance</h3><p className="text-xs text-ink-muted">Shape your KYVORIX workspace with a theme and a signature accent.</p></div>
                </div>
                <div>
                  <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-ink"><SlidersHorizontal className="h-4 w-4 text-cyan" />Workspace theme</div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {([
                      ["system", "System", "Match your device"],
                      ["dark", "Dark", "Deep space"],
                      ["light", "Light", "Clear and bright"],
                      ["nebula", "Nebula", "Cosmic violet"],
                      ["emerald", "Emerald", "Fresh green"],
                      ["matrix", "Matrix", "Classic terminal"],
                      ["amethyst", "Amethyst", "Rich purple"],
                      ["slate", "Slate", "Cool blue-grey"],
                    ] as const).map(([value, label, hint]) => (
                      <button key={value} type="button" onClick={() => handleAppearancePreview(value, accent)} aria-pressed={theme === value}
                        className={`rounded-xl border p-3 text-left transition ${theme === value ? "border-cyan bg-cyan/10 shadow-[0_0_18px_rgba(0,229,255,0.08)]" : "border-edge bg-void/30 hover:border-cyan/30"}`}>
                        <span className="block text-xs font-semibold text-ink">{label}</span><span className="mt-1 block text-[10px] text-ink-muted">{hint}</span>
                        <span className={`mt-3 block h-1.5 rounded-full ${value === "light" ? "bg-slate-300" : value === "nebula" || value === "amethyst" ? "bg-violet-500" : value === "emerald" ? "bg-emerald-500" : value === "matrix" ? "bg-green-500" : value === "slate" ? "bg-sky-500" : "bg-cyan"}`} />
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="mb-3 text-sm font-semibold text-ink">Accent colour</div>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {([
                      ["cyan", "Cyan", "#00e5ff"],
                      ["blue", "Blue", "#3b82f6"],
                      ["purple", "Purple", "#a855f7"],
                      ["green", "Green", "#10b981"],
                      ["gold", "Gold", "#eab308"],
                      ["pink", "Pink", "#ec4899"],
                    ] as const).map(([value, label, swatch]) => (
                      <button key={value} type="button" onClick={() => handleAppearancePreview(theme, value)} aria-label={`${label} accent`} aria-pressed={accent === value}
                        className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-medium transition ${accent === value ? "border-cyan bg-cyan/10 text-ink" : "border-edge text-ink-muted hover:border-cyan/30"}`}>
                        <span className="h-4 w-4 rounded-full ring-2 ring-white/10" style={{ backgroundColor: swatch }} />{label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="rounded-2xl border border-edge bg-void/40 p-4">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-faint">Live preview</p>
                  <div className="mt-3 flex items-center justify-between gap-3">
                    <div><p className="text-sm font-bold text-ink">KYVORIX AI</p><p className="text-xs text-ink-muted">Your workspace, your signal.</p></div>
                    <span className="rounded-lg bg-cyan px-3 py-2 text-xs font-bold text-white">Accent preview</span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button type="button" onClick={() => handleAppearancePreview("dark", "cyan")} className="rounded-lg border border-edge px-3 py-2 text-xs font-semibold text-ink-muted hover:border-cyan/40">Reset defaults</button>
                  <button type="button" onClick={handleSaveAppearance} disabled={!userId || appearanceSaving} className="rounded-lg bg-cyan px-4 py-2.5 text-xs font-bold text-white shadow-[0_6px_22px_rgba(0,229,255,0.16)] transition hover:bg-cyan-dim disabled:opacity-50">{appearanceSaving ? "Saving…" : "Save appearance"}</button>
                </div>
                {appearanceMessage && <p role="status" className="text-xs text-ink-muted">{appearanceMessage}</p>}
              </section>
            )}

            {/* Clear History */}
            <section hidden={activeCategory !== "data"} className="border-t border-edge pt-5">
              <button
                onClick={handleClearHistory}
                className={`flex w-full items-center justify-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium transition ${
                  confirmClear
                    ? "border-red-500 bg-red-500/10 text-red-500"
                    : "border-edge text-ink-muted hover:border-red-500/40 hover:text-red-500"
                }`}
              >
                <Trash2 className="h-4 w-4" />
                {confirmClear ? "Tap again to confirm" : "Clear all chat history"}
              </button>
            </section>

            {saved && (
              <div className="flex items-center justify-center gap-1.5 text-xs text-cyan">
                <Check className="h-3.5 w-3.5" />
                Saved
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
