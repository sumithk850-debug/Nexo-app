"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { TASK_MAX_SEGMENTS } from "@/lib/taskContinuation";
import type { QuotaLockOverride } from "@/lib/useQuotaStatus";
import { ChatSidebar } from "@/components/ChatSidebar";
import { ChatInput } from "@/components/ChatInput";
import { MessageBubble } from "@/components/MessageBubble";
import { TypingIndicator } from "@/components/TypingIndicator";
import { Signal } from "@/components/Signal";
import { NexoSplash } from "@/components/NexoSplash";
import { AnnouncementBanner } from "@/components/AnnouncementBanner";
import { AnnouncementModal } from "@/components/AnnouncementModal";
import { AuthModal } from "@/components/AuthModal";
import { SettingsPanel } from "@/components/SettingsPanel";
import { ProfilePanel } from "@/components/ProfilePanel";
import { SearchModal } from "@/components/SearchModal";
import { NexoCoder } from "@/components/NexoCoder";
import { LiveStatusBar } from "@/components/LiveStatusBar";
import { AgentTimeline } from "@/components/AgentTimeline";
import { AgentStatusLine } from "@/components/AgentStatusLine";
import { classifyApprovalReply } from "@/lib/commandApproval";
import type { ActionEvent } from "@/lib/actionEngine";
import { RealityDrawer } from "@/components/RealityDrawer";
import { ConnectionRecoveryBanner } from "@/components/ConnectionRecoveryBanner";
import RateLimitationPanel from "@/components/RateLimitationPanel";
import { SessionResumeCard } from "@/components/SessionResumeCard";
import { IntegrationsPanel } from "@/components/IntegrationsPanel";
import { DevelopmentIntelligencePanel } from "@/components/DevelopmentIntelligencePanel";
import { CoderModelSelector } from "@/components/CoderModelSelector";
import { CraftV5LaunchScreen, type CraftV5TrialView } from "@/components/CraftV5LaunchScreen";
import { NexoLivePanel } from "@/components/NexoLivePanel";
import { MissionControlHeader } from "@/components/MissionControlHeader";
import { DeepResearchPanel, type DeepResearchRequest, type DeepResearchStage } from "@/components/DeepResearchPanel";
import { ProjectArchitectPanel } from "@/components/ProjectArchitectPanel";
import { CoderSidePanel } from "@/components/CoderSidePanel";
import { ProjectFilesWorkspace } from "@/components/ProjectFilesWorkspace";
import Link from "next/link";
import { BrowserConnectionCard, type BrowserConnectionState } from "@/components/BrowserConnectionCard";
import { formatDomFixPrompt, sanitizeDomFixCapture } from "@/lib/browserDomFix";
import type { CoderModelId } from "@/lib/coderModels";
import { SecretDetectedModal } from "@/components/SecretDetectedModal";
import { containsSecretToken, detectSecretTokens, revokeReminder, type EphemeralTokenKind } from "@/lib/ephemeralTokens";
import { clearHeldEphemeralTokens, heldEphemeralTokenHeaders, holdEphemeralToken, releaseHeldEphemeralTokens } from "@/lib/ephemeralTokenStore";
import { parseCraftResponse, parseCraftSegments, type FileAction } from "@/lib/craftParser";
import { canAutomaticallyContinue, canRecoverInterruptedResponse, consumeResponseContinuationMarker, isRecoverableResponseStatus, isRecoverableStreamError } from "@/lib/responseContinuation";
import {
  CHECKPOINT_RESUME_COOLDOWN_MS,
  CHECKPOINT_RESUME_MARKER_PREFIX,
  MAX_CHECKPOINT_RESUME_CYCLES,
  consumeCheckpointResumeMarkers,
  consumeStreamingCheckpointResumeMarkers,
  type CheckpointResumeSignal,
} from "@/lib/checkpointSupervisor";
import { getPublicModel, type NexoModelId } from "@/lib/models";
import type { ChatMessage, WebResearchCardState } from "@/lib/types";
import type { SupabaseTask } from "@/lib/supabaseTaskParser";
import { createSupabaseReadBlock, type SupabaseReadCardData } from "@/lib/supabaseReadParser";
import { parseSupabaseReadToolIntents, stripSupabaseReadToolBlocks, type SupabaseReadToolIntent } from "@/lib/supabaseToolParser";
import { createVercelReadBlock, type VercelReadCardData } from "@/lib/vercelReadParser";
import { parseVercelReadToolIntents, stripVercelReadToolBlocks, type VercelReadToolIntent } from "@/lib/vercelToolParser";
import { getSessionId } from "@/lib/session";
import { stripWikipediaChatMarkers } from "@/lib/wikipediaChatParser";
import { createGitHubActionBlock, parseGitHubActionActivitiesHeader } from "@/lib/githubActionParser";
import { createTokenRequestBlock, parseTokenRequestsHeader } from "@/lib/tokenRequestBlock";
import { CONNECT_REQUEST_HEADER, createConnectRequestBlock, parseConnectRequestsHeader } from "@/lib/integrationConnectBlock";
import { supabase, type DbChat } from "@/lib/supabase";
import { authenticatedFetch } from "@/lib/authFetch";
import { getCurrentUser, onAuthStateChange, signOut, type AuthUser } from "@/lib/auth";
import { MAX_ATTACHMENTS_PER_MESSAGE, prepareAttachmentsForVision } from "@/lib/attachmentProcessing";
import { routeIntentOnClient } from "@/lib/intentClient";
import { FIX_PREVIEW_EVENT } from "@/lib/appPreview";
import { BROWSER_PICK_EVENT, latestBrowserJobId, recentCommandJobIds } from "@/lib/browserActions";
import { ProjectsPanel } from "@/components/ProjectsPanel";
import { EXPORT_PROJECT_EVENT, projectFolder } from "@/lib/studioProject";
import { beginTurn, clearOpenTurn, readOpenTurnChatId, type TurnHandle } from "@/lib/turnClient";
import { DEFAULT_INTENT_DECISION, type ConnectableIntegration, type IntentActionKind } from "@/lib/intentRouter";
import type { ArtifactDescriptor } from "@/lib/artifactTypes";
import { getActiveModelDisplayName, getModelDisplayName } from "@/lib/modelDisplay";
import { consumeToolCallStreamMarkers, getToolDisplayLabel, latestActionEvents, trimActionEvents, sanitizeActionEvents } from "@/lib/toolCallDisplay";
import {
  applyProgressSnapshot,
  consumeProgressMarkers,
  consumeSummaryMarkers,
  consumeThoughtMarkers,
  setProgressHeadline,
  setProgressThoughtSummary,
  detectProgressLanguage,
  parseProgressSnapshot,
  progressLabel,
  progressStatusForPhase,
  startProgress,
  upsertProgressStep,
  withoutLocalSendStep,
  type MessageProgress,
  type ProgressLanguage,
  type ProgressSnapshot,
  type ProgressStep,
  type QuotaPauseInfo,
} from "@/lib/progressSteps";
import { LIVE_PROGRESS_REQUEST_HEADER, resolveLiveProgressResponse } from "@/lib/liveProgress";
import { stripRawToolCallText } from "@/lib/toolTextGuard";
import { ArrowDown, Settings, Code2, Sparkles, Zap, Plus, Search, Layers, Briefcase, Database, Layout, Menu, BarChart3, Brain, FileText, Loader2, PenTool, MoreHorizontal, X } from "lucide-react";

function getUnlockedTiers(plan?: string): string[] {
  const normalized = (plan ?? "").toLowerCase();
  return ["pro", "ultra"].includes(normalized) ? ["Free", "Pro", "Ultra"] : ["Free"];
}

// Coder sub-model persistence key — keeps the selected Coder engine (Lite) stable
// across page reloads inside Kyvorix Coder Agent mode.
const CODER_MODEL_STORAGE_KEY = "kyvorix.coderModel";

// Drafts are intentionally stored only in this browser and scoped to KYVORIX's
// existing session ID. Attachments are never persisted because File objects
// may contain private data and cannot be restored reliably after a reload.
const DRAFT_STORAGE_PREFIX = "kyvorix.chatDrafts:";
const NEW_CHAT_DRAFT_ID = "__new__";
const MAX_DRAFT_LENGTH = 100_000;

type DraftStore = Record<string, string>;

function getDraftStorageKey(sessionId: string): string {
  return `${DRAFT_STORAGE_PREFIX}${sessionId}`;
}

function readDraftStore(sessionId: string): DraftStore {
  if (typeof window === "undefined" || !sessionId) return {};
  try {
    const raw = window.localStorage.getItem(getDraftStorageKey(sessionId));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        ([key, value]) => typeof key === "string" && typeof value === "string" && value.length <= MAX_DRAFT_LENGTH
      )
    );
  } catch {
    // localStorage can be unavailable or contain malformed data; drafts are
    // best-effort and must never block the chat UI.
    return {};
  }
}

function writeDraftStore(sessionId: string, drafts: DraftStore): void {
  if (typeof window === "undefined" || !sessionId) return;
  try {
    if (Object.keys(drafts).length === 0) {
      window.localStorage.removeItem(getDraftStorageKey(sessionId));
    } else {
      window.localStorage.setItem(getDraftStorageKey(sessionId), JSON.stringify(drafts));
    }
  } catch {
    // Quota/private-mode failures must not affect sending messages.
  }
}

function removeDraft(sessionId: string, draftId: string): void {
  const drafts = readDraftStore(sessionId);
  if (!(draftId in drafts)) return;
  delete drafts[draftId];
  writeDraftStore(sessionId, drafts);
}

function containsGithubToken(value: string): boolean {
  return containsSecretToken(value);
}

interface PendingApproval {
  messageId: string;
  actions: FileAction[];
  commitMessage: string;
  proposalId?: string;
  branchName?: string;
  status: "pending" | "approving" | "approved" | "rejected" | "error";
}

type AttachmentPreparation = {
  names: string[];
  state: "preparing" | "error";
  message?: string;
};

function readVerifiedPaths(response: Response): string[] {
  const raw = response.headers.get("X-Kyvorix-Verified-Reads");
  if (!raw) return [];
  try {
    const paths = JSON.parse(decodeURIComponent(raw));
    return Array.isArray(paths)
      ? paths.filter((path): path is string => typeof path === "string" && path.length > 0)
      : [];
  } catch {
    return [];
  }
}

/** True when the reply holds real prose, not just file-status lines, cards' blocks and markers. */
function hasVisibleAnswer(content: string): boolean {
  const prose = stripRawToolCallText(stripWikipediaChatMarkers(content))
    .replace(/```(?:github-live-action|task-summary|kyvorix-token-request|supabase-read|vercel-read)[\s\S]*?```/gi, "")
    .replace(/^\[(?:READING|CREATING|EDITING|DELETING) FILE\][^\n]*$/gim, "")
    .replace(/^Repository read not verified for[^\n]*$/gim, "")
    .replace(/<[^>]+>/g, "")
    .trim();
  return prose.length > 0;
}

function normalizeRepositoryReadClaims(content: string, verifiedPaths: string[]): string {
  const verified = new Set(verifiedPaths);
  const withoutUnverifiedMarkers = content.replace(
    /^\[READING FILE\]\s*([^\n]+)$/gim,
    (marker, rawPath: string) => {
      const path = rawPath.trim();
      return verified.has(path)
        ? marker
        : `Repository read not verified for \`${path}\`. No file findings are shown for it.`;
    }
  );

  // A model-generated summary is allowed to describe changes, but its read
  // inventory must be grounded in files the server actually fetched this turn.
  return withoutUnverifiedMarkers.replace(/```task-summary\n([\s\S]*?)```/gi, (_block, details: string) => {
    const normalizedDetails = details
      .split("\n")
      .map((line) => line.trimStart().toLowerCase().startsWith("files read:")
        ? `files read: ${verifiedPaths.join(", ")}`
        : line
      )
      .join("\n");
    return `\`\`\`task-summary\n${normalizedDetails}\n\`\`\``;
  });
}

function liveReadCard(card: Omit<SupabaseReadCardData, "id">) {
  return createSupabaseReadBlock(card);
}

export default function ChatPage() {
  const [sessionId, setSessionId] = useState<string>("");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [splashVisible, setSplashVisible] = useState(true);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [profileSetupOpen, setProfileSetupOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [deepResearchOpen, setDeepResearchOpen] = useState(false);
  const [projectArchitectOpen, setProjectArchitectOpen] = useState(false);
  const [deepResearchRunning, setDeepResearchRunning] = useState(false);
  const [deepResearchSubAgentStatus, setDeepResearchSubAgentStatus] = useState<string | null>(null);
  const [parallelAgentsEnabled, setParallelAgentsEnabled] = useState(false);
  // Set per turn from the model router: the model judged this request large enough for parallel workers.
  const routedParallelRef = useRef(false);
  // The router's decision for one reply, keyed by its message id so it can never leak into another turn.
  const routedTurnRef = useRef<{ assistantId: string; tools: boolean; domains: string[]; needsIntegrations?: ConnectableIntegration[]; actionKind?: IntentActionKind; goal?: string } | null>(null);
  const routingLockRef = useRef(false);
  const [isRouting, setIsRouting] = useState(false);
  const [nexoLiveOpen, setNexoLiveOpen] = useState(false);
  const [activePersona, setActivePersona] = useState("general");
  const [selectedModel, setSelectedModel] = useState<NexoModelId>("nexio-1.1");
  const [chats, setChats] = useState<DbChat[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [reopenChatId, setReopenChatId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const [attachmentPreparation, setAttachmentPreparation] = useState<AttachmentPreparation | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamElapsedSeconds, setStreamElapsedSeconds] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [mobileToolsMenuOpen, setMobileToolsMenuOpen] = useState(false);
  const [isCoderMode, setIsCoderMode] = useState(false);
  const [coderModel, setCoderModel] = useState<CoderModelId>(() => {
    if (typeof window === "undefined") return "craft-v3-lite";
    const stored = window.localStorage.getItem(CODER_MODEL_STORAGE_KEY);
    if (stored === "craft-v3-lite" || stored === "craft-v5" || stored === "craft-v3" || stored === "craft-v4") {
      return stored;
    }
    return "craft-v3-lite";
  });
  const [craftV5Trial, setCraftV5Trial] = useState<CraftV5TrialView | null>(null);
  const [craftV5TokenWindow, setCraftV5TokenWindow] = useState<{ remainingCredits: number; resetAt: string | null }>({ remainingCredits: 120, resetAt: null });
  const [quotaLockOverride, setQuotaLockOverride] = useState<QuotaLockOverride | null>(null);
  const [coderSwitchNotice, setCoderSwitchNotice] = useState<{ resetAt: string } | null>(null);
  const handleCoderQuotaExhausted = useCallback((resetAt: string) => {
    setIsCoderMode(false);
    setSelectedModel((prev) => (prev === "craft-v3" || prev === "galex-4.0" ? "nexio-1.1" : prev));
    setCraftV5TokenWindow({ remainingCredits: 0, resetAt });
    setCoderSwitchNotice({ resetAt });
    setQuotaLockOverride({ pool: "coder", resetAt });
  }, []);
  const [craftV5LaunchOpen, setCraftV5LaunchOpen] = useState(false);
  const [lastExtractedCode, setLastExtractedCode] = useState<{code: string, lang: string, file: string} | null>(null);
  const [pendingApproval, setPendingApproval] = useState<PendingApproval | null>(null);
  const proposalPreparationRef = useRef<string | null>(null);
  const cancelledProposalPreparationRef = useRef(new Set<string>());
  const repositoryPushLockRef = useRef(false);
  const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
  const [usagePanelOpen, setUsagePanelOpen] = useState(false);
  const [integrationsOpen, setIntegrationsOpen] = useState(false);
  const [developmentIntelligenceOpen, setDevelopmentIntelligenceOpen] = useState(false);
  const [githubIntegrationEnabled, setGithubIntegrationEnabled] = useState(true);
  const [browserExtensionEnabled, setBrowserExtensionEnabled] = useState(true);
  const browserExtensionEnabledRef = useRef(true);
  useEffect(() => {
    browserExtensionEnabledRef.current = browserExtensionEnabled;
  }, [browserExtensionEnabled]);
  useEffect(() => {
    if (!user?.id) {
      setBrowserExtensionEnabled(true);
      return;
    }
    let cancelled = false;
    void authenticatedFetch(`/api/browser/extension-toggle?userId=${encodeURIComponent(user.id)}`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!cancelled && response.ok && typeof data.enabled === "boolean") {
          setBrowserExtensionEnabled(data.enabled);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user?.id]);
  useEffect(() => {
    const onToggle = (event: Event) => {
      const enabled = (event as CustomEvent<{ enabled?: unknown }>).detail?.enabled;
      if (typeof enabled === "boolean") setBrowserExtensionEnabled(enabled);
    };
    window.addEventListener("kyvorix:browser-extension-toggle", onToggle);
    return () => window.removeEventListener("kyvorix:browser-extension-toggle", onToggle);
  }, []);
  // A pasted GitHub/Vercel token. It lives only in memory; it is never saved, logged or put into the chat text.
  const [pendingSecret, setPendingSecret] = useState<{ kind: EphemeralTokenKind; token: string } | null>(null);
  const [secretModalOpen, setSecretModalOpen] = useState(false);
  const [secretSaveError, setSecretSaveError] = useState<string | null>(null);
  // A held token must never outlive the signed-in session.
  useEffect(() => {
    if (!user) clearHeldEphemeralTokens();
  }, [user]);
  const [browserCardVisible, setBrowserCardVisible] = useState(false);
  const [browserConnectionState, setBrowserConnectionState] = useState<BrowserConnectionState>("unknown");
  const [browserActiveTab, setBrowserActiveTab] = useState<{ title?: string; url?: string } | null>(null);
  const [browserError, setBrowserError] = useState<string | null>(null);
  const [browserReadResult, setBrowserReadResult] = useState<{ title?: string; url?: string; headings?: string[]; text?: string } | null>(null);
  const [domFixNotice, setDomFixNotice] = useState<string | null>(null);
  const selectedRepoRef = useRef<string | null>(null);
  const [webResearchProgress, setWebResearchProgress] = useState<{ stage: string; message: string; url?: string; completedPages?: number; totalPages?: number } | null>(null);
  const browserRequestRef = useRef<string | null>(null);

  // Typing speed tracking starts at the first provider text chunk, not at
  // request start. A short rolling window makes the badge responsive while
  // avoiding the long provider queue/wait time in the speed calculation.
  const [typingSpeed, setTypingSpeed] = useState(0);
  const firstTokenAtRef = useRef<number | null>(null);
  const speedSamplesRef = useRef<Array<{ at: number; chars: number }>>([]);
  const streamAbortControllerRef = useRef<AbortController | null>(null);
  const activeDurableMessageIdRef = useRef<string | null>(null);
  const activeChatIdRef = useRef<string | null>(null);
  useEffect(() => {
    activeChatIdRef.current = activeChatId;
  }, [activeChatId]);
  useEffect(() => {
    selectedRepoRef.current = selectedRepo;
  }, [selectedRepo]);
  const activeAssistantIdRef = useRef<string | null>(null);
  const streamStartedAtRef = useRef<number | null>(null);
  const streamingLockRef = useRef(false);
  const liveHistorySaveLockRef = useRef(false);
  const attachmentPreparationLockRef = useRef(false);
  const draftHydrationKeyRef = useRef("");
  const skipNextDraftSaveRef = useRef(false);
  const draftScope = user?.id ? `user:${user.id}` : sessionId ? `session:${sessionId}` : "";
  const draftId = activeChatId ?? NEW_CHAT_DRAFT_ID;
  const draftHydrationKey = draftScope ? `${draftScope}:${draftId}` : "";

  // Restore only the draft belonging to the current account/session and chat.
  // The guard prevents the first autosave pass after a chat switch from saving
  // the previous chat's input into the newly selected chat.
  useEffect(() => {
    if (!draftScope || !draftHydrationKey) return;
    skipNextDraftSaveRef.current = true;
    const savedDraft = readDraftStore(draftScope)[draftId] ?? "";
    setInput(savedDraft);
    draftHydrationKeyRef.current = draftHydrationKey;
  }, [draftScope, draftId, draftHydrationKey]);

  // localStorage is deliberately used as a best-effort offline cache. It is
  // synchronous and small here, so every edit is saved without a debounce
  // window that could lose the last keystrokes during a sudden reload.
  useEffect(() => {
    if (!draftScope || !draftHydrationKey) return;
    if (skipNextDraftSaveRef.current) {
      skipNextDraftSaveRef.current = false;
      return;
    }
    if (draftHydrationKeyRef.current !== draftHydrationKey) return;

    if (containsGithubToken(input) || input.length > MAX_DRAFT_LENGTH) {
      removeDraft(draftScope, draftId);
      return;
    }

    const drafts = readDraftStore(draftScope);
    if (input.length === 0) {
      delete drafts[draftId];
    } else {
      drafts[draftId] = input;
    }
    writeDraftStore(draftScope, drafts);
  }, [input, draftScope, draftId, draftHydrationKey]);

  useEffect(() => {
    const timer = window.setTimeout(() => setSplashVisible(false), 2600);
    return () => window.clearTimeout(timer);
  }, []);

  // Global search shortcut: Ctrl+K on Windows/Linux, Command+K on macOS.
  // Keep this independent of focus so users can search without leaving the composer.
  useEffect(() => {
    const handleGlobalShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || !(event.metaKey || event.ctrlKey)) return;
      if (event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      setSearchModalOpen(true);
    };

    window.addEventListener("keydown", handleGlobalShortcut);
    return () => window.removeEventListener("keydown", handleGlobalShortcut);
  }, []);

  useEffect(() => {
    if (!isStreaming || streamStartedAtRef.current === null) {
      setStreamElapsedSeconds(0);
      return;
    }
    const updateElapsed = () => {
      const startedAt = streamStartedAtRef.current;
      setStreamElapsedSeconds(startedAt ? Math.max(1, Math.floor((Date.now() - startedAt) / 1000)) : 0);
    };
    updateElapsed();
    const timer = setInterval(updateElapsed, 1000);
    return () => clearInterval(timer);
  }, [isStreaming]);

  function recordStreamText(text: string) {
    if (!text) return;
    const now = Date.now();
    if (firstTokenAtRef.current === null) firstTokenAtRef.current = now;

    speedSamplesRef.current.push({ at: now, chars: text.length });
    const windowStart = now - 2_000;
    speedSamplesRef.current = speedSamplesRef.current.filter((sample) => sample.at >= windowStart);
    const charsInWindow = speedSamplesRef.current.reduce((total, sample) => total + sample.chars, 0);
    const firstSampleAt = speedSamplesRef.current[0]?.at ?? now;
    const elapsed = Math.max((now - firstSampleAt) / 1_000, 0.25);
    setTypingSpeed(charsInWindow / elapsed);
  }

  function resetTypingSpeed() {
    firstTokenAtRef.current = null;
    speedSamplesRef.current = [];
    setTypingSpeed(0);
  }

  // Browser-side stages that run before /api/chat (web research, tool
  // preparation) report into the same reply "Summary" as the server's own steps.
  // They use the "pre:" id prefix; the send flows set this flag so the first
  // /api/chat request keeps those steps instead of starting a blank summary.
  const progressSeededRef = useRef<string | null>(null);
  // The latest Summary per reply, readable synchronously so the finished reply
  // can be saved together with it (React state would lag behind by a render).
  const progressByMessageRef = useRef<Map<string, MessageProgress | undefined>>(new Map());
  const latestMessagesRef = useRef<ChatMessage[]>([]);
  const quotaFallbackTokensRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    latestMessagesRef.current = messages;
  }, [messages]);

  function updateProgress(
    assistantId: string,
    update: (previous: MessageProgress | undefined) => MessageProgress | undefined
  ) {
    const map = progressByMessageRef.current;
    const previous = map.has(assistantId)
      ? map.get(assistantId)
      : latestMessagesRef.current.find((m) => m.id === assistantId)?.progress;
    const next = update(previous);
    map.set(assistantId, next);
    setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, progress: next } : m)));
  }

  function upsertPreStep(assistantId: string, lang: ProgressLanguage, step: ProgressStep) {
    updateProgress(assistantId, (previous) => upsertProgressStep(previous, lang, step));
  }

  // Saved progress always carries the tool events, so a checkpoint can never erase the timeline.
  function progressForSave(assistantId: string): MessageProgress | undefined {
    const progress = progressByMessageRef.current.get(assistantId);
    const events = latestMessagesRef.current.find((m) => m.id === assistantId)?.actionEvents;
    if (!events?.length) return progress;
    return { ...(progress ?? { lang: "en" as const, steps: [] }), toolEvents: trimActionEvents(events, 12) } as MessageProgress;
  }

  function setResearchCard(assistantId: string | undefined, card: WebResearchCardState) {
    if (!assistantId) return;
    setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, webResearch: card } : m)));
  }

  function startStreamingTurn(assistantId: string) {
    const controller = new AbortController();
    resetTypingSpeed();
    streamAbortControllerRef.current = controller;
    activeAssistantIdRef.current = assistantId;
    streamStartedAtRef.current = Date.now();
    streamingLockRef.current = true;
    sendLockRef.current = false;
    setIsStreaming(true);
    return controller;
  }

  function finishStreamingTurn(assistantId: string) {
    if (activeAssistantIdRef.current !== assistantId) return;
    streamAbortControllerRef.current = null;
    activeAssistantIdRef.current = null;
    activeDurableMessageIdRef.current = null;
    streamStartedAtRef.current = null;
    streamingLockRef.current = false;
    resetTypingSpeed();
    setIsStreaming(false);
  }

  function handleStopGenerating() {
    const activeAssistantId = activeAssistantIdRef.current;
    streamAbortControllerRef.current?.abort();
    const activeChat = activeChatId;
    if (activeChat && activeAssistantId) {
      const targetMsg = latestMessagesRef.current.find((m) => m.id === activeAssistantId);
      const durableId = targetMsg?.persisted ? targetMsg.id : activeDurableMessageIdRef.current;
      if (durableId) {
        const baseProgress = progressForSave(activeAssistantId);
        void updateSavedMessage(
          activeChat,
          durableId,
          targetMsg?.content ?? "",
          targetMsg?.modelId,
          { ...(baseProgress ?? { lang: "en" as const, steps: [] }), backgroundStatus: "stopped" }
        );
      }
    }
  }

  async function handleSupabaseApprove(task: SupabaseTask): Promise<{ ok: boolean; message?: string }> {
    const currentUserId = user?.id;
    const projectId = task.projectId || (typeof window !== "undefined" ? window.localStorage.getItem("kyvorix:supabaseProjectId") : null);
    if (!currentUserId) return { ok: false, message: "Sign in before running a Supabase task." };
    if (!projectId || ["unknown", "null", "n/a"].includes(projectId.toLowerCase())) {
      return { ok: false, message: "Connect Supabase and select a verified project first." };
    }

    try {
      const response = await authenticatedFetch(`/api/supabase/action?userId=${encodeURIComponent(currentUserId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sql", payload: { projectId, sql: task.sql } }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return { ok: false, message: data.error ?? "Supabase task failed." };
      return { ok: true, message: `Verified Supabase result: ${JSON.stringify(data.result ?? data).slice(0, 1800)}` };
    } catch {
      return { ok: false, message: "Could not reach Supabase. Check the connection and try again." };
    }
  }

  function supabaseToolCard(intent: SupabaseReadToolIntent, state: SupabaseReadCardData["state"], message: string, data?: Record<string, unknown>) {
    const kind = intent.tool === "list_projects"
      ? "projects"
      : intent.tool === "describe_table"
        ? "columns"
        : "schema";
    const titleByTool: Record<SupabaseReadToolIntent["tool"], string> = {
      list_projects: "Reading connected Supabase projects",
      list_tables: "Reading Supabase tables",
      describe_table: `Reading ${intent.table ?? "table"} details`,
      read_rows: `Reading ${intent.table ?? "table"} rows`,
    };
    const successTitleByTool: Record<SupabaseReadToolIntent["tool"], string> = {
      list_projects: "Verified Supabase projects",
      list_tables: "Verified Supabase table result",
      describe_table: "Verified table detail result",
      read_rows: "Verified Supabase row result",
    };
    const tables = Array.isArray(data?.tables)
      ? (data.tables as Array<{ name?: string }>).map((table) => table.name).filter((name): name is string => typeof name === "string")
      : undefined;
    const columns = Array.isArray(data?.columns)
      ? data.columns as Array<{ name: string; type: string | null; nullable: boolean }>
      : undefined;
    const projects = Array.isArray(data?.projects)
      ? (data.projects as Array<{ id?: string; name?: string; region?: string | null }>)
        .filter((project): project is { id: string; name: string; region?: string | null } => typeof project.id === "string" && typeof project.name === "string")
        .slice(0, 25)
        .map((project) => ({ id: project.id, name: project.name, region: project.region ?? null }))
      : undefined;
    const policyCount = typeof data?.policyCount === "number" ? data.policyCount : undefined;

    return liveReadCard({
      state,
      kind,
      projectId: intent.projectId,
      title: state === "success" ? successTitleByTool[intent.tool] : titleByTool[intent.tool],
      message,
      tableNames: tables,
      columns,
      projects,
      policyCount,
    });
  }

  async function executeSupabaseReadTool(intent: SupabaseReadToolIntent): Promise<{ card: string; promptContext: string; ok: boolean }> {
    const currentUserId = user?.id;
    if (!currentUserId) {
      return {
        card: supabaseToolCard(intent, "needs_project", "Sign in and connect Supabase before Kyvorix can run a verified read."),
        promptContext: "The Supabase tool did not run because there is no signed-in user connection.",
        ok: false,
      };
    }

    try {
      const response = await authenticatedFetch(`/api/supabase/tool?userId=${encodeURIComponent(currentUserId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(intent),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const needsConnection = response.status === 403 || response.status === 404;
        return {
          card: supabaseToolCard(intent, needsConnection ? "needs_project" : "error", data.error ?? "The live Supabase read did not return a result."),
          promptContext: `Supabase tool ${intent.tool} failed: ${data.error ?? "unknown error"}. Do not claim the request is waiting or complete.`,
          ok: false,
        };
      }

      const summary = intent.tool === "list_projects"
        ? `${Array.isArray(data.projects) ? data.projects.length : 0} connected project(s) returned.`
        : intent.tool === "list_tables"
          ? `${Array.isArray(data.tables) ? data.tables.length : 0} public table(s) returned.`
          : intent.tool === "describe_table"
            ? `${Array.isArray(data.columns) ? data.columns.length : 0} column(s) returned for ${intent.table}.`
            : `${Array.isArray(data.rows) ? data.rows.length : 0} redacted row(s) returned from ${intent.table}.`;
      const safeResult = JSON.stringify(data).slice(0, 8000);
      return {
        card: supabaseToolCard(intent, "success", summary, data),
        promptContext: `VERIFIED SUPABASE TOOL RESULT for ${intent.tool}: ${safeResult}. This tool has completed. Explain only this result; do not claim that a call is still running or waiting.`,
        ok: true,
      };
    } catch {
      return {
        card: supabaseToolCard(intent, "error", "Kyvorix could not reach the Supabase tool endpoint. No result is being claimed."),
        promptContext: `Supabase tool ${intent.tool} could not reach the server. Do not claim that the call is waiting or complete.`,
        ok: false,
      };
    }
  }

  function safeVercelToolData(data: Record<string, unknown>) {
    const projects = Array.isArray(data.projects)
      ? data.projects.flatMap((value) => {
        if (!value || typeof value !== "object" || Array.isArray(value)) return [];
        const project = value as Record<string, unknown>;
        if (typeof project.id !== "string" || typeof project.name !== "string") return [];
        const scope = project.scope && typeof project.scope === "object" && !Array.isArray(project.scope)
          ? project.scope as Record<string, unknown>
          : null;
        return [{
          id: project.id,
          name: project.name,
          framework: typeof project.framework === "string" ? project.framework : null,
          productionUrl: typeof project.productionUrl === "string" ? project.productionUrl : null,
          scopeLabel: typeof scope?.label === "string" ? scope.label : null,
        }];
      })
      : undefined;
    const deployments = Array.isArray(data.deployments)
      ? data.deployments.flatMap((value) => {
        if (!value || typeof value !== "object" || Array.isArray(value)) return [];
        const deployment = value as Record<string, unknown>;
        if (typeof deployment.id !== "string") return [];
        return [{
          id: deployment.id,
          url: typeof deployment.url === "string" ? deployment.url : null,
          readyState: typeof deployment.readyState === "string" ? deployment.readyState : null,
          createdAt: typeof deployment.createdAt === "number" ? deployment.createdAt : null,
          isProduction: deployment.isProduction === true,
        }];
      })
      : undefined;
    return { projects, deployments };
  }

  function vercelToolCard(intent: VercelReadToolIntent, state: VercelReadCardData["state"], message: string, data?: Record<string, unknown>) {
    const safeData = data
      ? safeVercelToolData(data)
      : { projects: undefined, deployments: undefined };
    const kind = intent.tool === "list_projects" ? "projects" : "deployments";
    const loadingTitle = intent.tool === "list_projects" ? "Reading connected Vercel projects" : "Reading recent Vercel deployments";
    const successTitle = intent.tool === "list_projects" ? "Verified Vercel project result" : "Verified Vercel deployment result";
    return createVercelReadBlock({
      state,
      kind,
      title: state === "success" ? successTitle : loadingTitle,
      message,
      projectId: intent.tool === "list_deployments" ? intent.projectId : undefined,
      projects: safeData.projects,
      deployments: safeData.deployments,
    });
  }

  async function executeVercelReadTool(intent: VercelReadToolIntent): Promise<{ card: string; promptContext: string; ok: boolean }> {
    const currentUserId = user?.id;
    if (!currentUserId) {
      return {
        card: vercelToolCard(intent, "needs_connection", "Sign in and connect Vercel before Kyvorix can run a verified read."),
        promptContext: "The Vercel tool did not run because there is no signed-in user connection.",
        ok: false,
      };
    }

    try {
      const response = await authenticatedFetch(`/api/vercel/tool?userId=${encodeURIComponent(currentUserId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(intent),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const needsConnection = response.status === 403 || response.status === 404;
        return {
          card: vercelToolCard(intent, needsConnection ? "needs_connection" : "error", data.error ?? "The live Vercel read did not return a result."),
          promptContext: `Vercel tool ${intent.tool} failed: ${data.error ?? "unknown error"}. Do not claim the request is waiting or complete.`,
          ok: false,
        };
      }

      const safeData = safeVercelToolData(data);
      const summary = intent.tool === "list_projects"
        ? `${safeData.projects?.length ?? 0} project(s) returned.`
        : `${safeData.deployments?.length ?? 0} deployment(s) returned for the selected project.`;
      return {
        card: vercelToolCard(intent, "success", summary, safeData),
        promptContext: `VERIFIED VERCEL TOOL RESULT for ${intent.tool}: ${JSON.stringify(safeData).slice(0, 8000)}. This tool has completed. Explain only this result; do not claim that a call is still running or waiting.`,
        ok: true,
      };
    } catch {
      return {
        card: vercelToolCard(intent, "error", "Kyvorix could not reach the Vercel tool endpoint. No result is being claimed."),
        promptContext: `Vercel tool ${intent.tool} could not reach the server. Do not claim that the call is waiting or complete.`,
        ok: false,
      };
    }
  }

  // Task activity belongs to the current assistant turn only. This prevents a
  // completed read marker from becoming "Reading" again when a later turn starts.
  const lastAssistantMsg = [...messages].reverse().find((m) => m.role === "assistant");
  const activityActions: FileAction[] = (() => {
    if (!lastAssistantMsg?.content) return [];
    const segments = parseCraftSegments(lastAssistantMsg.content);
    return segments
      .filter((s): s is Extract<typeof s, { kind: "action" }> => s.kind === "action")
      .map((s) => s.action);
  })();

  // A live Google Search (Gemini built-in grounding) shows as the most recent
  // activity in the status bar — the search marker is server-injected whenever
  // the Gemini stream emits a googleSearchCall part.
  const activitySearching: ReturnType<typeof parseCraftSegments>[number] | null = (() => {
    if (!lastAssistantMsg?.content) return null;
    const segments = parseCraftSegments(lastAssistantMsg.content);
    const searches = segments.filter((s) => s.kind === "searching") as Extract<typeof segments[number], { kind: "searching" }>[];
    return searches.length > 0 ? searches[searches.length - 1] : null;
  })();
  const activityEvents = lastAssistantMsg?.actionEvents ?? [];
  const lastMsgHasLiveActivity = Boolean(
    lastAssistantMsg && (
      activityEvents.length > 0 ||
      (lastAssistantMsg.progress?.steps?.length ?? 0) > 0 ||
      Boolean(lastAssistantMsg.progress?.headline)
    )
  );
  const timelineEvents = activityEvents;
  // The model's one-sentence summary of the task in progress (or the latest finished one).
  const currentTaskSummary = [...messages].reverse().find((m) => m.role === "assistant")?.progress?.headline ?? null;
  const activeModelLabel = isCoderMode
    ? getModelDisplayName(coderModel, true)
    : getActiveModelDisplayName({ selectedModel, coderModel, isCoderMode });

  const scrollRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = useRef(true);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  async function loadSavedDefaultModel(settingsUserId: string) {
    const { data, error } = await supabase
      .from("user_settings")
      .select("default_model")
      .eq("user_id", settingsUserId)
      .maybeSingle();

    if (error) {
      console.error("[settings] Could not load default model:", error.message);
      return;
    }

    const savedModel = data?.default_model;
    if (typeof savedModel === "string") {
      const publicMode = getPublicModel(savedModel as NexoModelId);
      if (publicMode) setSelectedModel(publicMode.id);
    }
  }

  useEffect(() => {
    const savedGithubToggle = window.localStorage.getItem("nexo_github_integration_enabled");
    if (savedGithubToggle !== null) setGithubIntegrationEnabled(savedGithubToggle === "true");

    const sid = getSessionId();
    setSessionId(sid);
    if (sid) loadChats(sid);

    const maybePromptGithubProfile = (currentUser: AuthUser | null) => {
      // OAuth session restoration can finish before or after getCurrentUser().
      // Keep the marker until a real authenticated user is available.
      if (!currentUser) return;
      if (window.sessionStorage.getItem("kyvorix.github.profile.pending") !== "true") return;
      window.sessionStorage.removeItem("kyvorix.github.profile.pending");
      if (!currentUser.profilePrompted && (!currentUser.fullName || !currentUser.birthday)) {
        setProfileSetupOpen(true);
      }
    };

    getCurrentUser().then((u) => {
      maybePromptGithubProfile(u);
      setUser(u);
      setAuthLoading(false);
      if (u) {
        loadSelectedRepo(u.id);
        void loadCraftV5Trial(u.id);
        void loadSavedDefaultModel(u.id);
      }
    });
    const subscription = onAuthStateChange((u) => {
      maybePromptGithubProfile(u);
      setUser(u);
      setAuthLoading(false);
      if (u) {
        loadSelectedRepo(u.id);
        void loadCraftV5Trial(u.id);
        void loadSavedDefaultModel(u.id);
      } else {
        setSelectedRepo(null);
        setCraftV5Trial(null);
      }
    });
    return () => subscription.unsubscribe();
    // The auth subscription is intentionally installed once for the page
    // lifetime; the loader functions use the current auth/session state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const handleBrowserMessage = (event: MessageEvent) => {
      if (event.source !== window || !event.data || event.data.source !== "kyvorix-browser-extension") return;
      const data = event.data as { type?: string; requestId?: string; action?: string; ok?: boolean; title?: string; url?: string; headings?: string[]; text?: string; message?: string; capture?: unknown };
      if (data.type === "KYVORIX_BROWSER_DISCONNECTED") {
        setBrowserConnectionState("not-connected");
        setBrowserActiveTab(null);
        setBrowserError(data.message ?? "The selected website tab is no longer connected.");
        return;
      }
      if (!browserExtensionEnabledRef.current) return;
      if (data.type === "KYVORIX_DOM_FIX_CAPTURED" && data.capture) {
        browserRequestRef.current = null;
        const clean = sanitizeDomFixCapture(data.capture);
        if (clean) {
          setBrowserCardVisible(true);
          setDomFixNotice(`Captured <${clean.tagName}>${clean.componentHints[0] ? ` (${clean.componentHints[0]})` : ""} — matching repository files...`);
          void (async () => {
            try {
              const res = await authenticatedFetch("/api/browser/dom-fix", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ capture: clean, repoFullName: selectedRepoRef.current }),
              });
              const payload = await res.json().catch(() => null);
              const promptText = typeof payload?.formattedPrompt === "string"
                ? payload.formattedPrompt
                : formatDomFixPrompt(clean);
              setInput(promptText);
              const matchedCount = Array.isArray(payload?.candidateFiles) ? payload.candidateFiles.length : 0;
              setDomFixNotice(
                matchedCount > 0
                  ? `DOM-to-Code context ready (${matchedCount} candidate repo files matched). Review & press Send.`
                  : "DOM element diagnostics loaded into the prompt. Press Send to inspect & fix."
              );
            } catch {
              setInput(formatDomFixPrompt(clean));
              setDomFixNotice("DOM element diagnostics loaded into the prompt. Press Send to inspect & fix.");
            }
          })();
        }
        return;
      }
      if (data.type === "KYVORIX_BROWSER_READY" || data.type === "KYVORIX_BROWSER_CONNECTED") {
        setBrowserConnectionState("connected");
        setBrowserError(null);
        setBrowserActiveTab({ title: data.title, url: data.url });
        if (user?.id) void authenticatedFetch("/api/browser/connection", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: user.id, deviceLabel: "Local Chrome/Edge", extensionId: "local-browser-extension" }),
        });
        return;
      }
      if (!data.requestId || data.requestId !== browserRequestRef.current) return;
      browserRequestRef.current = null;
      if (!data.ok) {
        setBrowserError(data.message ?? "The local browser action did not complete.");
        setBrowserConnectionState("error");
        return;
      }
      setBrowserConnectionState("connected");
      setBrowserActiveTab({ title: data.title, url: data.url });
      if (data.text || data.headings) setBrowserReadResult({ title: data.title, url: data.url, headings: data.headings, text: data.text });
    };
    window.addEventListener("message", handleBrowserMessage);
    return () => window.removeEventListener("message", handleBrowserMessage);
  }, [user?.id]);

  function handleTranscriptScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom <= 88;
    shouldAutoScrollRef.current = nearBottom;
    setShowJumpToLatest(!nearBottom && messages.length > 0 && el.scrollHeight > el.clientHeight + 120);
  }

  function jumpToLatest() {
    shouldAutoScrollRef.current = true;
    setShowJumpToLatest(false);
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }

  useEffect(() => {
    if (messages.length === 0) {
      shouldAutoScrollRef.current = true;
      setShowJumpToLatest(false);
      return;
    }
    if (!shouldAutoScrollRef.current) return;
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: isStreaming ? "instant" : "smooth",
    });
  }, [messages, isStreaming]);

  // Parse repository changes from every model, then prepare an immutable server-side proposal.
  // Permission is requested and accepted only through ordinary chat messages.
  useEffect(() => {
    const lastAssistantMsg = [...messages].reverse().find((message) => message.role === "assistant");
    if (!lastAssistantMsg) return;
    const codeBlockRegex = /```(\w+)?(?:\:([^\n`]+))?\n([\s\S]*?)```/g;
    const diffBlockRegex = /```diff\:([^\n`]+)\n([\s\S]*?)```/g;
    const diffMatches = [...lastAssistantMsg.content.matchAll(diffBlockRegex)];
    const codeMatches = [...lastAssistantMsg.content.matchAll(codeBlockRegex)];
    if (diffMatches.length > 0) {
      const lastDiff = diffMatches[diffMatches.length - 1];
      setLastExtractedCode({ lang: "diff", file: lastDiff[1] || "changes", code: lastDiff[2].trim() });
    } else if (codeMatches.length > 0) {
      const lastMatch = codeMatches[codeMatches.length - 1];
      setLastExtractedCode({ lang: lastMatch[1] || "typescript", file: lastMatch[2] || "component.tsx", code: lastMatch[3].trim() });
    }
    if (!lastAssistantMsg.content || isStreaming) return;
    const parsed = parseCraftResponse(lastAssistantMsg.content);
    if (!parsed.hasProposal || proposalPreparationRef.current === lastAssistantMsg.id) return;
    proposalPreparationRef.current = lastAssistantMsg.id;
    const hasStructuredReview = /###\s*AI Diff Review[\s\S]*?Correctness:[\s\S]*?Security:[\s\S]*?Regression:[\s\S]*?Tests:/i.test(lastAssistantMsg.content);
    if (!hasStructuredReview) {
      setPendingApproval({ messageId: lastAssistantMsg.id, actions: parsed.fileActions, commitMessage: parsed.commitMessage || "", status: "error" });
      const report = "### Pre-push review stopped\n\nThe AI did not provide the required Correctness, Security, Regression, and Tests review. No GitHub proposal was created and nothing was pushed. Ask KYVORIX to inspect the complete diff and provide its review first.";
      const noticeId = crypto.randomUUID();
      setMessages((previous) => [...previous, { id: noticeId, role: "assistant", content: report }]);
      void ensureChat().then((chatId) => chatId ? saveMessage(chatId, "assistant", report) : undefined);
      return;
    }
    if (!user || !githubIntegrationEnabled || !selectedRepo) {
      setPendingApproval({ messageId: lastAssistantMsg.id, actions: parsed.fileActions, commitMessage: parsed.commitMessage || "", status: "error" });
      return;
    }
    void prepareRepositoryProposal(lastAssistantMsg.id, parsed.fileActions, parsed.commitMessage || "");
  // The helper is declared in this component and reads the current verified connection state.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, isStreaming, user?.id, githubIntegrationEnabled, selectedRepo]);

  async function loadChats(sid: string) {
    try {
      const res = await fetch("/api/chats", { headers: { "x-session-id": sid } });
      const data = await res.json();
      if (data.chats) {
        setChats(data.chats);
        // Come back to the chat that was still being answered when the page was closed.
        const openChatId = readOpenTurnChatId();
        if (openChatId && !streamingLockRef.current && data.chats.some((c: { id: string }) => c.id === openChatId)) {
          clearOpenTurn();
          setActiveChatId(openChatId);
          setReopenChatId(openChatId);
        }
      }
    } catch {
      // history is a nice-to-have, not critical path
    }
  }

  useEffect(() => {
    if (!reopenChatId || !sessionId) return;
    setReopenChatId(null);
    void loadMessages(reopenChatId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reopenChatId, sessionId]);

  async function loadSelectedRepo(userId: string) {
    try {
      const res = await authenticatedFetch(`/api/github/repos?userId=${userId}`);
      const data = await res.json();
      setSelectedRepo(data.selectedRepo ?? null);
    } catch {
      setSelectedRepo(null);
    }
  }

  async function loadCraftV5Trial(userId: string) {
    try {
      const response = await authenticatedFetch(`/api/craft-v5/trial?userId=${encodeURIComponent(userId)}`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return;
      setCraftV5Trial(data.trial ?? null);
      if (data.creditsWindow) setCraftV5TokenWindow(data.creditsWindow);
      if (coderModel === "craft-v5" && !data.trial) {
        setCoderModel("craft-v3-lite");
        window.localStorage.setItem(CODER_MODEL_STORAGE_KEY, "craft-v3-lite");
      }
    } catch {
      // The regular coder remains usable if the optional V5 status is unavailable.
    }
  }

  async function startCraftV5Trial() {
    if (!user) return;
    try {
      const response = await authenticatedFetch("/api/craft-v5/trial", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.trial) return;
      setCraftV5Trial(data.trial);
      if (data.creditsWindow) setCraftV5TokenWindow(data.creditsWindow);
      setCraftV5LaunchOpen(false);
      setCoderModel("craft-v5");
      window.localStorage.setItem(CODER_MODEL_STORAGE_KEY, "craft-v5");
      setIsCoderMode(true);
    } catch {
      // Keep the current screen when activation cannot be confirmed.
    }
  }

  async function pollBackgroundReply(
    chatId: string,
    targetDurableId: string,
    uiMessageId: string,
    modelId?: string,
    signal?: AbortSignal
  ): Promise<boolean> {
    if (!chatId || !targetDurableId || !sessionId) return false;
    activeDurableMessageIdRef.current = targetDurableId;
    const deadlineAt = Date.now() + 55 * 60 * 1000;
    while (Date.now() < deadlineAt) {
      if (signal?.aborted) return true;
      if (activeChatIdRef.current && activeChatIdRef.current !== chatId) return true;
      try {
        const res = await fetch(`/api/chats/${chatId}/messages`, {
          headers: { "x-session-id": sessionId },
          cache: "no-store",
          signal,
        });
        if (res.ok) {
          const data = await res.json().catch(() => null);
          const rows = Array.isArray(data?.messages) ? data.messages : [];
          const row = rows.find((item: any) => item && item.id === targetDurableId);
          if (row) {
            const storedProgress = parseProgressSnapshot(row.progress);
            const bgStatus = storedProgress?.backgroundStatus;
            const nextContent = typeof row.content === "string" ? row.content : "";
            if (storedProgress) {
              updateProgress(uiMessageId, () => ({
                lang: storedProgress.lang,
                steps: storedProgress.steps,
                ...(storedProgress.headline ? { headline: storedProgress.headline } : {}),
                ...(storedProgress.thoughtSummary ? { thoughtSummary: storedProgress.thoughtSummary } : {}),
                ...(bgStatus ? { backgroundStatus: bgStatus } : {}),
              }));
            }
            setMessages((prev) =>
              prev.map((m) =>
                m.id === uiMessageId
                  ? {
                      ...m,
                      content: nextContent,
                      ...(storedProgress?.toolEvents?.length ? { actionEvents: storedProgress.toolEvents } : {}),
                      ...(bgStatus === "failed" ? { generationState: "failed" as const } : bgStatus === "stopped" ? { generationState: "stopped" as const } : bgStatus === "quota_paused" ? { generationState: "quota_paused" as const, ...(storedProgress?.quotaPause ? { quotaPause: storedProgress.quotaPause } : {}) } : {}),
                      persisted: true,
                    }
                  : m
              )
            );
            if (bgStatus && bgStatus !== "running") {
              return true;
            }
            if (!bgStatus && nextContent.trim().length > 0) {
              return true;
            }
          }
        }
      } catch {
        if (signal?.aborted) return true;
      }
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
    void modelId;
    return false;
  }

  async function loadMessages(chatId: string) {
    setMessagesLoading(true);
    setMessages([]);
    setPendingApproval(null);
    try {
      const res = await fetch(`/api/chats/${chatId}/messages`, { headers: { "x-session-id": sessionId }, cache: "no-store" });
      const data = await res.json();
      if (data.messages) {
        const mapped: ChatMessage[] = data.messages.map((m: any) => {
          const modelId = typeof m.model_id === "string" ? m.model_id : undefined;
          const isCoderMessage = modelId === "craft-v3-lite" || modelId === "craft-v5" || modelId === "craft-v3" || modelId === "craft-v4";
          // Re-validate the stored Summary; a malformed one is simply not shown.
          const storedProgress = m.role === "assistant" ? parseProgressSnapshot(m.progress) : null;
          return {
            id: m.id,
            role: m.role,
            content: m.content,
            modelId: modelId as NexoModelId | undefined,
            ...(isCoderMessage && modelId ? { modelLabel: getModelDisplayName(modelId, true) } : {}),
            ...(storedProgress?.toolEvents?.length ? { actionEvents: storedProgress.toolEvents } : {}),
            ...(storedProgress && (storedProgress.steps.length > 0 || storedProgress.headline || storedProgress.thoughtSummary || storedProgress.backgroundStatus)
              ? {
                  progress: {
                    lang: storedProgress.lang,
                    steps: storedProgress.steps,
                    ...(storedProgress.headline ? { headline: storedProgress.headline } : {}),
                    ...(storedProgress.thoughtSummary ? { thoughtSummary: storedProgress.thoughtSummary } : {}),
                    ...(storedProgress.backgroundStatus ? { backgroundStatus: storedProgress.backgroundStatus } : {}),
                    ...(storedProgress.quotaPause ? { quotaPause: storedProgress.quotaPause } : {}),
                  },
                }
              : {}),
            ...(storedProgress?.backgroundStatus === "quota_paused"
              ? {
                  generationState: "quota_paused" as const,
                  ...(storedProgress.quotaPause ? { quotaPause: storedProgress.quotaPause } : {}),
                }
              : {}),
            persisted: true,
          };
        });
        setMessages(mapped);
        const lastAssistant = [...mapped].reverse().find((m) => m.role === "assistant");
        if (lastAssistant?.progress?.backgroundStatus === "running" && !streamingLockRef.current) {
          const pollController = startStreamingTurn(lastAssistant.id);
          void pollBackgroundReply(chatId, lastAssistant.id, lastAssistant.id, lastAssistant.modelId, pollController.signal)
            .finally(() => finishStreamingTurn(lastAssistant.id));
        }
      }
    } catch {
      setMessages([]);
    } finally {
      setMessagesLoading(false);
    }
  }

  async function ensureChat(): Promise<string | null> {
    if (activeChatId) return activeChatId;
    if (!sessionId) return null;

    try {
      const res = await fetch("/api/chats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          title: "New chat",
          modelId: selectedModel,
        }),
      });
      const data = await res.json();
      if (data.chat) {
        setActiveChatId(data.chat.id);
        setChats((prev) => [data.chat, ...prev]);
        return data.chat.id;
      }
    } catch {
      // fall through
    }
    return null;
  }

  async function saveMessage(chatId: string, role: "user" | "assistant", content: string, modelId?: string, progress?: MessageProgress): Promise<string | undefined> {
    try {
      const response = await fetch(`/api/chats/${chatId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, content, modelId, sessionId, ...(progress && (progress.steps.length > 0 || progress.headline || progress.thoughtSummary || (progress as { toolEvents?: unknown[] }).toolEvents?.length) ? { progress } : {}) }),
      });
      const payload = await response.json().catch(() => null);
      return response.ok && typeof payload?.message?.id === "string" ? payload.message.id : undefined;
    } catch {
      // Chat persistence is best-effort; response generation must continue if it is unavailable.
      return undefined;
    }
  }

  async function updateSavedMessage(chatId: string, messageId: string, content: string, modelId?: string, progress?: MessageProgress): Promise<void> {
    try {
      await fetch(`/api/chats/${chatId}/messages`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messageId, content, modelId, sessionId,
          ...(progress && (progress.steps.length > 0 || progress.headline || (progress as { toolEvents?: unknown[] }).toolEvents?.length) ? { progress } : {}),
        }),
      });
    } catch {
      // A failed checkpoint must never interrupt the live answer.
    }
  }

  async function handleNexoLiveTurnComplete(assistantText: string) {
    if (!assistantText.trim() || liveHistorySaveLockRef.current) return;
    liveHistorySaveLockRef.current = true;
    try {
      const chatId = await ensureChat();
      if (!chatId) return;
      await saveMessage(chatId, "user", "[Voice message]");
      await saveMessage(chatId, "assistant", assistantText.trim(), "nexio-1.1");
      await loadMessages(chatId);
    } finally {
      liveHistorySaveLockRef.current = false;
    }
  }

  function handleAttach(files: File[]) {
    setAttachedFiles((current) => [...current, ...files].slice(0, MAX_ATTACHMENTS_PER_MESSAGE));
  }

  function handleRemoveAttachment(index: number) {
    setAttachedFiles((current) => current.filter((_, fileIndex) => fileIndex !== index));
  }

  async function handleAuthSuccess() {
    const currentUser = await getCurrentUser();
    setUser(currentUser);
    if (currentUser) loadSelectedRepo(currentUser.id);
  }

  async function handleSignOut() {
    await signOut();
    setUser(null);
  }

  async function handleClearHistory() {
    setChats([]);
    setActiveChatId(null);
    setMessages([]);
    setPendingApproval(null);
    try {
      for (const chat of chats) {
        await fetch(`/api/chats?id=${encodeURIComponent(chat.id)}`, { method: "DELETE", headers: { "x-session-id": sessionId } });
      }
    } catch {
      // best-effort cleanup
    }
    setSettingsOpen(false);
  }

  function handleSecretDetected(secret: string) {
    const detected = detectSecretTokens(secret)[0];
    if (!detected) return;
    setPendingSecret(detected);
    setSecretSaveError(null);
    setSecretModalOpen(true);
  }

  function cancelDetectedSecret() {
    setPendingSecret(null);
    setSecretSaveError(null);
    setSecretModalOpen(false);
  }

  function confirmDetectedSecret() {
    if (!user || !pendingSecret) return;
    holdEphemeralToken(pendingSecret.kind, pendingSecret.token);
    setPendingSecret(null);
    setSecretModalOpen(false);
  }

  async function prepareRepositoryProposal(messageId: string, actions: FileAction[], commitMessage: string, aiReviewed = true) {
    cancelledProposalPreparationRef.current.delete(messageId);
    if (pendingApproval?.proposalId && pendingApproval.status === "pending") {
      await authenticatedFetch("/api/github/proposals", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user?.id, proposalId: pendingApproval.proposalId }),
      }).catch(() => null);
    }
    if (!user || !githubIntegrationEnabled || !selectedRepo) {
      setPendingApproval({ messageId, actions, commitMessage, status: "error" });
      return;
    }
    const branchName = `kyvorix/${new Date().toISOString().slice(0, 10)}-${crypto.randomUUID().slice(0, 8)}`;
    setPendingApproval({ messageId, actions, commitMessage, branchName, status: "pending" });
    try {
      const filesToCommit: { filePath: string; content: string; type: "editing" | "creating" | "deleting"; rawDiff?: string; rawEditBlock?: string }[] = [];
      const seen = new Set<string>();
      for (const action of actions.filter((item) => item.type !== "reading")) {
        if (!action.filePath || seen.has(action.filePath)) throw new Error(`Duplicate or invalid file path: ${action.filePath || "(empty)"}`);
        seen.add(action.filePath);
        if (action.type === "deleting") {
          filesToCommit.push({ filePath: action.filePath, content: "", type: "deleting" });
          continue;
        }
        if (action.editRaw) {
          // Send targeted SEARCH/REPLACE edit blocks directly; the server fetches
          // the latest blob, applies anchors strictly, and validates the full file.
          filesToCommit.push({ filePath: action.filePath, content: "", rawEditBlock: action.editRaw, type: "editing" });
          continue;
        }
        if (action.diffRaw) {
          // Keep patches intact and reconstruct them server-side against the
          // exact repository base snapshot inside the shared validation engine.
          filesToCommit.push({ filePath: action.filePath, content: "", rawDiff: action.diffRaw, type: "editing" });
          continue;
        }
        if (action.diffHunk) {
          throw new Error(`The patch for ${action.filePath} is incomplete: a complete unified diff is required. The push was stopped.`);
        }
        const content = action.newContent ?? "";
        if (!content.trim()) throw new Error(`No complete file content was provided for ${action.filePath}. Empty files are not pushed.`);
        filesToCommit.push({ filePath: action.filePath, content, type: action.type === "creating" ? "creating" : "editing" });
      }
      if (cancelledProposalPreparationRef.current.has(messageId)) return;
      if (!filesToCommit.length) throw new Error("The proposal contains no actual file changes.");
      const response = await authenticatedFetch("/api/github/proposals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: user.id,
          files: filesToCommit,
          commitMessage: commitMessage || "Update via KYVORIX",
          mode: "pr",
          branchName,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data.proposalId !== "string") {
        throw new Error(data.error ?? "The server could not prepare the verified GitHub proposal.");
      }
      if (cancelledProposalPreparationRef.current.has(messageId)) {
        await authenticatedFetch("/api/github/proposals", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: user.id, proposalId: data.proposalId }),
        }).catch(() => null);
        return;
      }
      setPendingApproval({ messageId, actions, commitMessage, proposalId: data.proposalId, branchName, status: "pending" });
      const report = [
        "### Pre-push review",
        `- Repository: ${selectedRepo}`,
        `- Files prepared: ${filesToCommit.length}`,
        `- Target: ${branchName} (isolated feature branch; main remains unchanged)`,
        aiReviewed ? "- AI review: the required Correctness, Security, Regression, and Tests review was present." : "- AI review: none. These are the app files exactly as you previewed them.",
        "- Diff validation: targeted SEARCH/REPLACE edits, unified patches, and new-file bodies use the same server-side reconstruction, SHA freshness, syntax, integrity, and round-trip validation pipeline against the verified repository snapshot.",
        "- Server validation: repository access, write permission, file paths, and base commit snapshot verified.",
        "- Automated tests: not run against this unpushed snapshot; GitHub checks will run after the branch is pushed.",
        "",
        "**Ready to push?** Reply **“Yes, push”** in this chat. No GitHub changes have been made yet.",
      ].join("\n");
      const noticeId = crypto.randomUUID();
      setMessages((previous) => [...previous, { id: noticeId, role: "assistant", content: report }]);
      const chatId = await ensureChat();
      if (chatId) await saveMessage(chatId, "assistant", report);
    } catch (error) {
      if (cancelledProposalPreparationRef.current.has(messageId)) return;
      const message = error instanceof Error ? error.message : "The GitHub proposal could not be verified.";
      setPendingApproval({ messageId, actions, commitMessage, branchName, status: "error" });
      const report = `### Pre-push review stopped\n\n${message}\n\n**Nothing was pushed.** Fix the issue and ask KYVORIX to prepare the change again.`;
      const noticeId = crypto.randomUUID();
      setMessages((previous) => [...previous, { id: noticeId, role: "assistant", content: report }]);
      const chatId = await ensureChat();
      if (chatId) await saveMessage(chatId, "assistant", report);
    }
  }

  /** Turns a previewed app into the same approval-gated pull request as any other repository change. */
  async function exportProject(project: { name: string; files: Array<{ path: string; content: string }> }) {
    if (!user || !githubIntegrationEnabled || !selectedRepo) {
      setMessages((previous) => [...previous, { id: crypto.randomUUID(), role: "assistant", content: "To export this app, connect GitHub in Integrations and select one repository, then try again. Nothing was pushed." }]);
      return;
    }
    const folder = projectFolder(project.name);
    const actions: FileAction[] = [];
    for (const file of project.files) {
      const filePath = `${folder}/${file.path}`;
      const found = await authenticatedFetch(`/api/github/file?userId=${encodeURIComponent(user.id)}&path=${encodeURIComponent(filePath)}`, { cache: "no-store" }).catch(() => null);
      // An empty file cannot be pushed, so it is left out.
      if (file.content.trim()) actions.push({ type: found?.ok ? "editing" : "creating", filePath, newContent: file.content });
    }
    await prepareRepositoryProposal(crypto.randomUUID(), actions, `Add ${project.name} app from KYVORIX AI Studio`, false);
  }
  const exportProjectRef = useRef(exportProject);
  exportProjectRef.current = exportProject;
  useEffect(() => {
    const onExport = (event: Event) => void exportProjectRef.current((event as CustomEvent).detail);
    window.addEventListener(EXPORT_PROJECT_EVENT, onExport);
    return () => window.removeEventListener(EXPORT_PROJECT_EVENT, onExport);
  }, []);

  async function handleChatApproval(userText: string, decision: "approve" | "refuse") {
    const pending = pendingApproval;
    if (!pending || !user || repositoryPushLockRef.current) return;
    repositoryPushLockRef.current = true;
    try {
      const chatId = await ensureChat();
      const userMessage: ChatMessage = { id: crypto.randomUUID(), role: "user", content: userText };
      const assistantId = crypto.randomUUID();
      const initial = decision === "approve"
        ? "Chat permission received. Rechecking the saved change and pushing the verified feature branch…"
        : "Okay. The pending repository change is being cancelled. Nothing will be pushed.";
      setMessages((previous) => [...previous, userMessage, { id: assistantId, role: "assistant", content: initial }]);
      setInput("");
      if (chatId) {
        await saveMessage(chatId, "user", userText);
      }
      const savedAssistantId = chatId ? await saveMessage(chatId, "assistant", initial) : undefined;
      if (decision === "refuse") {
        cancelledProposalPreparationRef.current.add(pending.messageId);
        if (pending.proposalId) {
          await authenticatedFetch("/api/github/proposals", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: user.id, proposalId: pending.proposalId }),
          }).catch(() => null);
        }
        setPendingApproval({ ...pending, status: "rejected" });
        const message = "Change cancelled. No files were pushed and no pull request was created.";
        setMessages((previous) => previous.map((item) => item.id === assistantId ? { ...item, content: message } : item));
        if (chatId && savedAssistantId) await updateSavedMessage(chatId, savedAssistantId, message);
        return;
      }
      if (!pending.proposalId || !pending.branchName || pending.status !== "pending") {
        const message = "The change is not ready to push yet. No repository action was performed.";
        setMessages((previous) => previous.map((item) => item.id === assistantId ? { ...item, content: message } : item));
        if (chatId && savedAssistantId) await updateSavedMessage(chatId, savedAssistantId, message);
        return;
      }
      setPendingApproval({ ...pending, status: "approving" });
      try {
        const response = await authenticatedFetch("/api/github/commit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: user.id, proposalId: pending.proposalId, approvalMessage: userText }),
        });
        const data = await response.json().catch(() => ({}));
        const verified = response.ok && data.success === true && typeof data.commitUrl === "string";
        if (!verified) throw new Error(data.error ?? "GitHub did not confirm the push.");
        setPendingApproval({ ...pending, status: "approved" });
        const report = [
          "### Push completed",
          `- Repository: ${selectedRepo ?? "Selected GitHub repository"}`,
          `- Branch: ${data.branch ?? pending.branchName}`,
          `- Commit: ${data.commitSha ?? "verified"}`,
          `- Pull request: ${typeof data.prHtmlUrl === "string" ? data.prHtmlUrl : "Branch pushed; GitHub did not return a PR link."}`,
          `- Commit URL: ${data.commitUrl}`,
          "",
          "GitHub confirmed the push. The pull request has not been merged.",
        ].join("\n");
        setMessages((previous) => previous.map((item) => item.id === assistantId ? { ...item, content: report } : item));
        if (chatId && savedAssistantId) await updateSavedMessage(chatId, savedAssistantId, report);
      } catch (error) {
        const message = error instanceof Error ? error.message : "GitHub could not confirm the push.";
        setPendingApproval({ ...pending, status: "error" });
        const report = `### Push not completed\n\n${message}\n\nNo successful push was confirmed. Review the repository state before retrying.`;
        setMessages((previous) => previous.map((item) => item.id === assistantId ? { ...item, content: report } : item));
        if (chatId && savedAssistantId) await updateSavedMessage(chatId, savedAssistantId, report);
      }
    } finally {
      repositoryPushLockRef.current = false;
    }
  }

  async function streamResponse(
    chatId: string | null,
    conversationSoFar: ChatMessage[],
    assistantId: string,
    override?: { modelId: NexoModelId; isCoder: boolean; coderModel?: string },
    uploadedImages?: { base64Image: string }[],
    providedController?: AbortController,
    initialContent = "",
    liveToolDepth = 0,
    responseContinuationDepth = 0,
    webResearchToken?: string,
    nativeToolToken?: string,
    responseRecoveryDepth = 0,
    persistedMessageId?: string,
    answerNow = false,
    checkpointResume?: CheckpointResumeSignal
  ) {
    const effectiveModel = override
      ? override.modelId
      : isCoderMode
      ? "craft-v3"
      : selectedModel;
    // Only explicit Coder Agent mode may activate a Coder sub-model.
    // Regular Craft V3 selection must never inherit the stored Lite profile.
    const effectiveCoder = Boolean(override ? override.isCoder : isCoderMode);
    // Keep the selected Coder sub-model in history while the public modelId
    // remains the profile used for the server routing request.
    const effectiveCoderModel = override?.coderModel ?? coderModel;
    const persistedModelId = effectiveCoder ? (effectiveCoderModel || "craft-v3") : effectiveModel;
    const controller = providedController ?? streamAbortControllerRef.current ?? startStreamingTurn(assistantId);
    let accumulated = initialContent;

    // Live "Summary" steps for this reply. Each request of a reply (the first
    // one and any automatic continuation) owns the steps under its own prefix.
    const progressPrefix = `r${liveToolDepth}.${responseContinuationDepth}.retry${responseRecoveryDepth}:`;
    const keepPreSteps = progressSeededRef.current === assistantId;
    if (keepPreSteps) progressSeededRef.current = null;
    const progressLanguage = detectProgressLanguage(
      [...conversationSoFar]
        .reverse()
        .find((m) => m.role === "user" && !/^(continue|partial)-/.test(m.id))?.content ?? ""
    );
    const applyProgress = (snapshot: ProgressSnapshot) => {
      // The first snapshot of a live response is empty; keep the local
      // "sending" step until the server reports something real.
      if (snapshot.steps.length === 0) return;
      updateProgress(assistantId, (previous) => applyProgressSnapshot(previous, snapshot, progressPrefix));
      // Tool events and narration travel with the snapshot, so the chat timeline fills in live.
      if (snapshot.toolEvents?.length) {
        const live = snapshot.toolEvents;
        setMessages((prev) => prev.map((m) => m.id === assistantId ? { ...m, actionEvents: latestActionEvents([...(m.actionEvents ?? []), ...live]) } : m));
      }
    };
    updateProgress(assistantId, (previous) =>
      startProgress(
        previous,
        progressPrefix,
        progressLanguage,
        Date.now(),
        liveToolDepth === 0 && responseContinuationDepth === 0 && !keepPreSteps
      )
    );

    let durableMessageId = persistedMessageId;
    if (chatId && !durableMessageId) {
      durableMessageId = await saveMessage(chatId, "assistant", accumulated || "", persistedModelId, {
        lang: progressLanguage,
        steps: [],
        backgroundStatus: "running",
      });
    }
    if (durableMessageId) {
      activeDurableMessageIdRef.current = durableMessageId;
    }
    let lastCheckpointAt = Date.now();
    let responseBodyCompleted = false;

    const persistAssistantContent = async (
      content: string,
      backgroundStatus?: "running" | "completed" | "failed" | "stopped" | "quota_paused",
      quotaPause?: QuotaPauseInfo
    ) => {
      if (!chatId || !content) return;
      const baseProgress = progressByMessageRef.current.get(assistantId);
      const toolEvents = latestMessagesRef.current.find((m) => m.id === assistantId)?.actionEvents;
      const mergedBase: MessageProgress = {
        ...(baseProgress ?? { lang: progressLanguage, steps: [] }),
        ...(backgroundStatus ? { backgroundStatus } : {}),
        ...(quotaPause ? { quotaPause } : {}),
      };
      const progress = toolEvents?.length
        ? ({ ...mergedBase, toolEvents: trimActionEvents(toolEvents, 12) } as MessageProgress)
        : mergedBase;
      if (durableMessageId) {
        await updateSavedMessage(chatId, durableMessageId, content, persistedModelId, progress);
      } else {
        durableMessageId = await saveMessage(chatId, "assistant", content, persistedModelId, progress);
      }
    };

    const recoverInterruptedResponse = async (): Promise<boolean> => {
      if (
        !canRecoverInterruptedResponse(responseRecoveryDepth) ||
        controller.signal.aborted ||
        liveToolDepth > 0 ||
        Boolean(webResearchToken) ||
        Boolean(nativeToolToken)
      ) return false;

      const partial = stripRawToolCallText(stripWikipediaChatMarkers(accumulated)).trim();
      const recoveryContext: ChatMessage[] = partial
        ? [
            ...conversationSoFar,
            { id: `partial-recovery-${assistantId}-${responseRecoveryDepth}`, role: "assistant", content: partial },
            {
              id: `continue-recovery-${assistantId}-${responseRecoveryDepth}`,
              role: "user",
              content: "Your previous response was interrupted by a temporary connection or server timeout. Continue exactly from the last completed sentence. Do not repeat earlier content, and complete the original request.",
            },
          ]
        : conversationSoFar;

      await persistAssistantContent(accumulated);
      await new Promise((resolve) => setTimeout(resolve, 400 * (responseRecoveryDepth + 1)));
      await streamResponse(
        chatId,
        recoveryContext,
        assistantId,
        override,
        uploadedImages,
        controller,
        accumulated,
        liveToolDepth,
        responseContinuationDepth,
        undefined,
        undefined,
        responseRecoveryDepth + 1,
        durableMessageId
      );
      return true;
    };

    try {
      // authenticatedFetch attaches the signed-in user's Supabase access token
      // as an Authorization header; the server reads it from there.
      const liveResponse = await authenticatedFetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", [LIVE_PROGRESS_REQUEST_HEADER]: "1", ...heldEphemeralTokenHeaders() },
        signal: controller.signal,
        body: JSON.stringify({
          modelId: effectiveModel,
          progressLanguage,
          sessionId,
          // The user's real auth id, used server-side to look up their GitHub
          // connection (selected repo + access token) for Craft V3 requests.
          // Without this, /api/chat has no way to know which repo is active.
          userId: user?.id,
          // The signed-in display name comes from the account profile and is
          // included only in this first-party request for prompt context.
          userName: user?.fullName,
          githubEnabled: githubIntegrationEnabled,
          isCoderMode: effectiveCoder,
          // Coder sub-model selection: only honored server-side while in
          // Kyvorix Coder mode; the Lite engine's deeper prompt is applied there.
          coderModel: effectiveCoder ? effectiveCoderModel : undefined,
          // Read-only Supabase tools need the user-selected project. The backend
          // still verifies it against this user's connected account before use.
          supabaseProjectId: typeof window !== "undefined" ? window.localStorage.getItem("kyvorix:supabaseProjectId") : null,
          uploadedImages,
          isAutomaticContinuation: responseContinuationDepth > 0 || responseRecoveryDepth > 0,
          messages: conversationSoFar.map((m) => ({ role: m.role, content: m.content })),
          // The browser run shown in this chat, so the model can be told what it found.
          browserJobId: latestBrowserJobId(latestMessagesRef.current),
          commandJobIds: recentCommandJobIds(latestMessagesRef.current),
          persona: activePersona,
          webResearchToken,
          nativeToolToken,
          ...(chatId ? { chatId } : {}),
          ...(durableMessageId ? { durableMessageId } : {}),
          // The first request of a stored turn is refused if the server already answered it.
          turnFirstSend: Boolean(persistedMessageId) && !initialContent && responseContinuationDepth === 0 && !checkpointResume,
          persistedModelId,
          ...(accumulated ? { accumulatedPrefix: accumulated } : {}),
          ...(parallelAgentsEnabled || routedParallelRef.current ? { parallelAgentsEnabled: true } : {}),
          ...(routedTurnRef.current?.assistantId === assistantId
            ? {
                toolsNeeded: routedTurnRef.current.tools,
                intentDomains: routedTurnRef.current.domains,
                needsIntegrations: routedTurnRef.current.needsIntegrations ?? [],
                ...(routedTurnRef.current.actionKind ? { intentActionKind: routedTurnRef.current.actionKind } : {}),
                ...(routedTurnRef.current.goal ? { intentGoal: routedTurnRef.current.goal } : {}),
              }
            : {}),
          ...(answerNow ? { answerNow: true } : {}),
          ...(checkpointResume ? { checkpointResume } : {}),
        }),
      });
      // Turns the live-progress stream back into the original Response (same
      // status, headers and body), reporting progress while the server works.
      const res = await resolveLiveProgressResponse(liveResponse, { onProgress: applyProgress });

      if (!res.ok) {
        // The request was refused or failed; drop the "sending" placeholder so
        // the error message is not labelled as a half-finished task.
        updateProgress(assistantId, (previous) => withoutLocalSendStep(previous));
        const errData = await res.json().catch(() => null);

        if (res.status === 409 && errData?.error === "turn_taken_over" && chatId && durableMessageId) {
          await pollBackgroundReply(chatId, durableMessageId, assistantId, persistedModelId, controller.signal);
          return;
        }

        if (isRecoverableResponseStatus(res.status) && await recoverInterruptedResponse()) {
          return;
        }

        if (res.status === 429) {
          const fallbackResetAt = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + 1)).toISOString();
          const hasAuthoritativeResetAt = typeof errData?.resetAt === "string" || typeof errData?.checkpoint?.resetAt === "string";
          const freeQuotaPending = !effectiveCoder && errData?.error === "daily_ai_token_limit_reached"
            && !hasAuthoritativeResetAt && errData?.checkpoint?.mode !== "max";
          const resetAt = typeof errData?.resetAt === "string"
            ? errData.resetAt
            : typeof errData?.checkpoint?.resetAt === "string"
              ? errData.checkpoint.resetAt
              : freeQuotaPending ? new Date(Date.now() + 15_000).toISOString() : fallbackResetAt;
          const resumeAt = new Date(resetAt).toLocaleString();
          const checkpointObj = errData?.checkpoint && typeof errData.checkpoint === "object"
            ? errData.checkpoint as Record<string, unknown>
            : null;
          const hasPartial = Boolean(accumulated.trim() || checkpointObj?.hasPartialOutput);
          const checkpointId = typeof checkpointObj?.checkpointId === "string" ? checkpointObj.checkpointId : undefined;
          const checkpointCycle = typeof checkpointObj?.cycle === "number" ? checkpointObj.cycle : undefined;
          const checkpointHash = typeof checkpointObj?.progressHash === "string" ? checkpointObj.progressHash : undefined;
          const fallbackTok = typeof checkpointObj?.fallbackToken === "string" ? checkpointObj.fallbackToken : undefined;
          if (fallbackTok) {
            quotaFallbackTokensRef.current.set(assistantId, fallbackTok);
          }
          const quotaPauseInfo: QuotaPauseInfo = {
            resetAt,
            mode: effectiveCoder
              ? "coder"
              : typeof checkpointObj?.mode === "string" && ["coder", "low", "medium", "max", "rate"].includes(checkpointObj.mode)
                ? (checkpointObj.mode as QuotaPauseInfo["mode"])
                : "medium",
            hasPartialOutput: hasPartial,
            ...(checkpointId ? { checkpointId } : {}),
            ...(checkpointCycle !== undefined ? { cycle: checkpointCycle } : {}),
            ...(checkpointHash ? { progressHash: checkpointHash } : {}),
          };

          if (freeQuotaPending) {
            const retryNotice = "⏳ **Free Credits are temporarily reserved**\n\nAnother active request is currently holding the remaining Free Credits. Please retry shortly. The five-hour cooldown starts only if completed usage fully exhausts the 500-Credit allowance.";
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, content: retryNotice, generationState: "quota_paused" as const, quotaPause: quotaPauseInfo }
                  : m
              )
            );
            await persistAssistantContent(retryNotice, "quota_paused", quotaPauseInfo);
            setIsStreaming(false);
            return;
          }

          // Keep the active Craft task in place when its token allowance ends.
          // It must never be silently retried with another model because that
          // would break the user's coding workflow and lose model continuity.
          if (effectiveCoder && errData?.error === "coder_token_limit_reached") {
            const resetAt = typeof errData?.resetAt === "string" ? errData.resetAt : fallbackResetAt;
            const remainingCredits = typeof errData?.remainingCredits === "number" ? errData.remainingCredits : 0;
            setCraftV5TokenWindow({ remainingCredits, resetAt });
            handleCoderQuotaExhausted(resetAt);
            const noticeBody = `## KYVORIX Coder daily limit reached\n\n${errData?.message ?? "ඔබගේ Coder සහ Craft V5 සඳහා ඇති හවුල් දෛනික Credits 120 සීමාව අවසන් වී ඇත."}\n\n**Checkpoint saved** · නැවත ලබාගත හැකි වේලාව: **${resumeAt}**`;
            const pausedMessage = accumulated.trim()
              ? `${accumulated.trim()}\n\n---\n\n${noticeBody}`
              : noticeBody;

            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, modelId: persistedModelId as NexoModelId, content: pausedMessage, generationState: "quota_paused" as const, quotaPause: quotaPauseInfo }
                  : m
              )
            );
            await persistAssistantContent(pausedMessage, "quota_paused", quotaPauseInfo);
            setIsStreaming(false);
            return;
          }

          setQuotaLockOverride({
            pool: quotaPauseInfo.mode === "max" ? "max" : "free",
            resetAt,
          });
          const rawLimitMessage = errData?.message ?? "You've reached today's AI limit. A checkpoint has been saved — press Continue once it resets.";
          const limitNotice = `⏸️ **Checkpoint saved — daily limit reached**\n\n${rawLimitMessage}\n\n**Resets at:** ${resumeAt}`;
          const limitMessage = accumulated.trim()
            ? `${accumulated.trim()}\n\n---\n\n${limitNotice}`
            : limitNotice;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, content: limitMessage, generationState: "quota_paused" as const, quotaPause: quotaPauseInfo }
                : m
            )
          );
          await persistAssistantContent(limitMessage, "quota_paused", quotaPauseInfo);
          setIsStreaming(false);
          return;
        }

        // Upstream provider error (502, 500, etc.) — show friendly message
        const friendlyMsg = errData?.message ?? "Something went wrong reaching KYVORIX. Please try again.";
        const finalContent = accumulated.trim()
          ? `${accumulated.trim()}\n\n---\n\n⚠️ The response was interrupted before completion. Your partial answer has been saved.\n\n${friendlyMsg}`
          : friendlyMsg;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, content: finalContent, generationState: "failed" } : m
          )
        );
        await persistAssistantContent(finalContent);
        setIsStreaming(false);
        return;
      }

      if (!res.body) throw new Error("No response stream");

      const actionEvents = (() => {
        try {
          const raw = res.headers.get("X-Kyvorix-Action-Events");
          if (!raw) return [];
          return sanitizeActionEvents(JSON.parse(decodeURIComponent(raw)), 48);
        } catch {
          return [];
        }
      })();
      // The header is the final authoritative snapshot. Live `call-tool`
      // events arrive through the response stream below and are applied first.

      const githubActivities = parseGitHubActionActivitiesHeader(res.headers.get("X-Kyvorix-GitHub-Activities"));
      if (githubActivities.length > 0) {
        const activityBlocks = githubActivities.map(createGitHubActionBlock).join("\n\n");
        accumulated = `${activityBlocks}\n\n${accumulated}`.trim();
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: accumulated } : m))
        );
      }

      const connectRequests = parseConnectRequestsHeader(res.headers.get(CONNECT_REQUEST_HEADER));
      if (connectRequests.length > 0) {
        const connectBlocks = connectRequests.map(createConnectRequestBlock).join("\n\n");
        accumulated = `${connectBlocks}\n\n${accumulated}`.trim();
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: accumulated } : m))
        );
      }
      const tokenRequests = parseTokenRequestsHeader(res.headers.get("X-Kyvorix-Token-Requests"));
      if (tokenRequests.length > 0) {
        const tokenBlocks = tokenRequests.map(createTokenRequestBlock).join("\n\n");
        accumulated = `${tokenBlocks}\n\n${accumulated}`.trim();
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: accumulated } : m))
        );
      }

      const verifiedReadPaths = readVerifiedPaths(res);
      if (verifiedReadPaths.length > 0) {
        accumulated = `${verifiedReadPaths.map((path) => `[READING FILE] ${path}`).join("\n")}\n\n`;
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: accumulated } : m))
        );
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let actionMarkerBuffer = "";
      const markerNonce = res.headers.get("X-Kyvorix-Marker-Nonce");
      let progressMarkerBuffer = "";
      let summaryMarkerBuffer = "";
      let thoughtMarkerBuffer = "";
      let checkpointMarkerBuffer = "";
      let checkpointResumeSignal: CheckpointResumeSignal | null = null;
      let needsAutomaticContinuation = false;
      let lastCheckpointLength = accumulated.length;

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          responseBodyCompleted = true;
          break;
        }
        const streamedText = decoder.decode(value, { stream: true });
        const progressMarker = consumeProgressMarkers(progressMarkerBuffer + streamedText);
        progressMarkerBuffer = progressMarker.pending;
        progressMarker.snapshots.forEach(applyProgress);
        // The model's one-sentence task summary is shown in the Summary, never in the reply.
        const summaryMarker = consumeSummaryMarkers(summaryMarkerBuffer + progressMarker.content);
        summaryMarkerBuffer = summaryMarker.pending;
        summaryMarker.headlines.forEach((headline) =>
          updateProgress(assistantId, (previous) => setProgressHeadline(previous, progressLanguage, headline))
        );
        const thoughtMarker = consumeThoughtMarkers(thoughtMarkerBuffer + summaryMarker.content);
        thoughtMarkerBuffer = thoughtMarker.pending;
        thoughtMarker.thoughts.forEach((thought) =>
          updateProgress(assistantId, (previous) => setProgressThoughtSummary(previous, progressLanguage, thought))
        );
        const toolMarker = consumeToolCallStreamMarkers(actionMarkerBuffer + thoughtMarker.content, markerNonce);
        actionMarkerBuffer = toolMarker.pending;
        if (toolMarker.events.length > 0) {
          setMessages((prev) => prev.map((m) => m.id === assistantId ? { ...m, actionEvents: [...(m.actionEvents ?? []), ...toolMarker.events] } : m));
        }
        const checkpointMarker = consumeStreamingCheckpointResumeMarkers(checkpointMarkerBuffer + toolMarker.content);
        checkpointMarkerBuffer = checkpointMarker.pending;
        if (checkpointMarker.resume) checkpointResumeSignal = checkpointMarker.resume;
        const marker = consumeResponseContinuationMarker(checkpointMarker.content);
        needsAutomaticContinuation ||= marker.shouldContinue;
        accumulated += marker.content;
        recordStreamText(marker.content);
        // A tool call is shown as a card; its raw syntax must never appear in the reply.
        const displayContent = stripRawToolCallText(
          stripWikipediaChatMarkers(normalizeRepositoryReadClaims(accumulated, verifiedReadPaths)),
          { streaming: true }
        );
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: displayContent } : m))
        );

        // Persist only after the first real text arrives, avoiding empty assistant rows.
        if (chatId && !durableMessageId && accumulated.trim()) {
          durableMessageId = await saveMessage(
            chatId,
            "assistant",
            accumulated,
            persistedModelId,
            progressForSave(assistantId)
          );
          lastCheckpointAt = Date.now();
          lastCheckpointLength = accumulated.length;
        }

        if (
          chatId &&
          durableMessageId &&
          accumulated.length > lastCheckpointLength &&
          Date.now() - lastCheckpointAt >= 10_000
        ) {
          await updateSavedMessage(
            chatId,
            durableMessageId,
            accumulated,
            persistedModelId,
            progressForSave(assistantId)
          );
          lastCheckpointAt = Date.now();
          lastCheckpointLength = accumulated.length;
        }
      }

      // Text held back only because it might have been the start of a marker
      // (for example a trailing "<") belongs to the reply once the stream ends.
      if (summaryMarkerBuffer && !summaryMarkerBuffer.startsWith("<kyvorix-summary>")) {
        accumulated += summaryMarkerBuffer;
        summaryMarkerBuffer = "";
      }
      if (thoughtMarkerBuffer && !thoughtMarkerBuffer.startsWith("<kyvorix-thought>")) {
        accumulated += thoughtMarkerBuffer;
        thoughtMarkerBuffer = "";
      }
      if (progressMarkerBuffer && !progressMarkerBuffer.startsWith("<kyvorix-progress>")) {
        accumulated += progressMarkerBuffer;
        progressMarkerBuffer = "";
        const flushedContent = stripRawToolCallText(
          stripWikipediaChatMarkers(normalizeRepositoryReadClaims(accumulated, verifiedReadPaths)),
          { streaming: true }
        );
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: flushedContent } : m))
        );
      }

      if (checkpointMarkerBuffer && !checkpointMarkerBuffer.startsWith(CHECKPOINT_RESUME_MARKER_PREFIX)) {
        accumulated += checkpointMarkerBuffer;
        checkpointMarkerBuffer = "";
      }
      const completedCheckpoint = consumeCheckpointResumeMarkers(accumulated + checkpointMarkerBuffer);
      checkpointMarkerBuffer = "";
      if (completedCheckpoint.resume) checkpointResumeSignal = completedCheckpoint.resume;
      const completedMarker = consumeResponseContinuationMarker(completedCheckpoint.content);
      needsAutomaticContinuation ||= completedMarker.shouldContinue;
      accumulated = completedMarker.content;
      accumulated = stripRawToolCallText(normalizeRepositoryReadClaims(accumulated, verifiedReadPaths));
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantId && m.content !== accumulated ? { ...m, content: accumulated } : m))
      );
      if (actionEvents.length > 0) {
        // Merge by action id: the header may hold fewer events than the live stream already delivered.
        setMessages((prev) => prev.map((m) => m.id === assistantId ? { ...m, actionEvents: latestActionEvents([...(m.actionEvents ?? []), ...actionEvents]) } : m));
      }

      if (
        checkpointResumeSignal &&
        checkpointResumeSignal.cycle < MAX_CHECKPOINT_RESUME_CYCLES &&
        !controller.signal.aborted
      ) {
        if (chatId && accumulated.trim()) {
          await persistAssistantContent(accumulated).catch(() => {});
        }
        await new Promise<void>((resolve) => {
          if (controller.signal.aborted) return resolve();
          const onAbort = () => {
            clearTimeout(timer);
            resolve();
          };
          const timer = setTimeout(() => {
            controller.signal.removeEventListener("abort", onAbort);
            resolve();
          }, CHECKPOINT_RESUME_COOLDOWN_MS);
          controller.signal.addEventListener("abort", onAbort, { once: true });
        });
        if (!controller.signal.aborted) {
          return streamResponse(
            chatId,
            conversationSoFar,
            assistantId,
            override,
            uploadedImages,
            controller,
            accumulated,
            liveToolDepth,
            responseContinuationDepth + 1,
            undefined,
            undefined,
            responseRecoveryDepth,
            durableMessageId,
            false,
            checkpointResumeSignal
          );
        }
      }
      if (
        needsAutomaticContinuation &&
        canAutomaticallyContinue(responseContinuationDepth) &&
        !controller.signal.aborted
      ) {
        const continuationContext: ChatMessage[] = [
          ...conversationSoFar,
          { id: `partial-${assistantId}-${responseContinuationDepth}`, role: "assistant", content: stripWikipediaChatMarkers(accumulated) },
          {
            id: `continue-${assistantId}-${responseContinuationDepth}`,
            role: "user",
            content: "Continue exactly from where your previous response stopped. Return only the remaining response, without repeating any earlier text, status marker, or task summary.",
          },
        ];
        return streamResponse(
          chatId,
          continuationContext,
          assistantId,
          override,
          uploadedImages,
          controller,
          accumulated,
          liveToolDepth,
          responseContinuationDepth + 1,
          undefined,
          undefined,
          responseRecoveryDepth,
          durableMessageId
        );
      }

      // The model finished but wrote no answer (typically all of its budget went into hidden reasoning after a big
      // tool result). Ask once more with reasoning cut down, using the same verified tool results, instead of
      // leaving the card done and the reply empty.
      if (
        !controller.signal.aborted &&
        !needsAutomaticContinuation &&
        responseRecoveryDepth < 2 &&
        !hasVisibleAnswer(accumulated)
      ) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        await streamResponse(
          chatId,
          conversationSoFar,
          assistantId,
          override,
          uploadedImages,
          controller,
          accumulated,
          liveToolDepth,
          responseContinuationDepth,
          webResearchToken,
          nativeToolToken,
          responseRecoveryDepth + 1,
          durableMessageId,
          true
        );
        return;
      }

      // A provider can occasionally end immediately after emitting a verified
      // file-status marker. Never fabricate a partial report or unrelated file
      // findings: preserve the verified marker and let the retry control re-run
      // the exact user request if no actual analysis was returned.
      const parsedTask = parseCraftResponse(accumulated);
      const readActions = parsedTask.fileActions.filter((action) => action.type === "reading");
      if (verifiedReadPaths.length > 0 && readActions.length > 0 && !parsedTask.summary) {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: accumulated, generationState: "failed" } : m))
        );
      }

      const supabaseToolIntent = liveToolDepth === 0
        ? parseSupabaseReadToolIntents(accumulated)[0]
        : undefined;
      if (supabaseToolIntent) {
        const toolRequestText = stripSupabaseReadToolBlocks(accumulated).trim();
        const loadingCard = supabaseToolCard(
          supabaseToolIntent,
          "loading",
          "Kyvorix is validating the connection and running this read-only Supabase tool now."
        );
        setMessages((prev) => prev.map((message) => (
          message.id === assistantId ? { ...message, content: loadingCard } : message
        )));

        const verifiedTool = await executeSupabaseReadTool(supabaseToolIntent);
        const continuedConversation: ChatMessage[] = [
          ...conversationSoFar,
          { id: `supabase-tool-request-${crypto.randomUUID()}`, role: "assistant", content: toolRequestText || "Kyvorix requested a verified Supabase read tool." },
          { id: `supabase-tool-result-${crypto.randomUUID()}`, role: "user", content: `[Verified Supabase read executed by Kyvorix]\n${verifiedTool.promptContext}` },
        ];
        return streamResponse(
          chatId,
          continuedConversation,
          assistantId,
          override,
          uploadedImages,
          controller,
          verifiedTool.card,
          liveToolDepth + 1,
          responseContinuationDepth,
          undefined,
          undefined,
          responseRecoveryDepth,
          durableMessageId
        );
      }

      const vercelToolIntent = liveToolDepth === 0
        ? parseVercelReadToolIntents(accumulated)[0]
        : undefined;
      if (vercelToolIntent) {
        const toolRequestText = stripVercelReadToolBlocks(accumulated).trim();
        const loadingCard = vercelToolCard(
          vercelToolIntent,
          "loading",
          "Kyvorix is validating the connection and running this read-only Vercel tool now."
        );
        setMessages((prev) => prev.map((message) => (
          message.id === assistantId ? { ...message, content: loadingCard } : message
        )));

        const verifiedTool = await executeVercelReadTool(vercelToolIntent);
        const continuedConversation: ChatMessage[] = [
          ...conversationSoFar,
          { id: `vercel-tool-request-${crypto.randomUUID()}`, role: "assistant", content: toolRequestText || "Kyvorix requested a verified Vercel read tool." },
          { id: `vercel-tool-result-${crypto.randomUUID()}`, role: "user", content: `[Verified Vercel read executed by Kyvorix]\n${verifiedTool.promptContext}` },
        ];
        return streamResponse(
          chatId,
          continuedConversation,
          assistantId,
          override,
          uploadedImages,
          controller,
          verifiedTool.card,
          liveToolDepth + 1,
          responseContinuationDepth,
          undefined,
          undefined,
          responseRecoveryDepth,
          durableMessageId
        );
      }

      // The turn is finished: forget any pasted token and remind the user to revoke it.
      const usedTokenKinds = releaseHeldEphemeralTokens();
      if (usedTokenKinds.length > 0) {
        accumulated = `${accumulated.trim()}${revokeReminder(usedTokenKinds, progressLanguage === "si" ? "si" : "en")}`;
        setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, content: accumulated } : m)));
      }

      if (chatId && accumulated) {
        await persistAssistantContent(accumulated, "completed");
      }
    } catch (error) {
      // A normally completed body must not be replayed or mislabeled because
      // a later local presentation/persistence step failed.
      if (responseBodyCompleted) {
        const completedContent = stripRawToolCallText(stripWikipediaChatMarkers(accumulated));
        setMessages((prev) => prev.map((m) => (
          m.id === assistantId ? { ...m, content: completedContent } : m
        )));
        await persistAssistantContent(completedContent, "completed");
        return;
      }

      if (controller.signal.aborted) {
        setMessages((prev) => prev.map((m) => (
          m.id === assistantId ? { ...m, generationState: "stopped" } : m
        )));
        if (chatId && durableMessageId) {
          const baseProgress = progressForSave(assistantId);
          await updateSavedMessage(chatId, durableMessageId, accumulated, persistedModelId, {
            ...(baseProgress ?? { lang: progressLanguage, steps: [] }),
            backgroundStatus: "stopped",
          });
        } else {
          await persistAssistantContent(accumulated);
        }
        return;
      }

      if (chatId && durableMessageId) {
        const reconnected = await pollBackgroundReply(chatId, durableMessageId, assistantId, persistedModelId, controller.signal);
        if (reconnected) return;
      }

      if (isRecoverableStreamError(error) && await recoverInterruptedResponse()) {
        return;
      }

      const failureContent = accumulated.trim()
        ? `${accumulated.trim()}\n\n---\n\n⚠️ The response was interrupted before completion. Your partial answer has been saved.`
        : "Something went wrong reaching KYVORIX. Please try again.";
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? { ...m, content: failureContent, generationState: "failed" }
            : m
        )
      );
      await persistAssistantContent(failureContent, "failed");
    } finally {
      if (responseContinuationDepth === 0) finishStreamingTurn(assistantId);
    }
  }

  async function handleResend(messageId: string, newContent: string) {
    // Edit the user message to newContent, drop every message after it,
    // and re-stream the assistant reply — mirroring handleRegenerate but
    // starting from an arbitrary (editable) user message.
    if (isStreaming || streamingLockRef.current) return;
    const idx = messages.findIndex((m) => m.id === messageId);
    if (idx === -1 || messages[idx].role !== "user" || !newContent.trim()) return;

    const chatId = await ensureChat();
    const conversationSoFar: ChatMessage[] = [
      ...messages.slice(0, idx),
      { ...messages[idx], content: newContent.trim() },
    ];

    // Remove the superseded messages from the DB (client state is dropped
    // below), so persisted history matches what we re-render.
    if (chatId) {
      const toDelete = messages.slice(idx + 1);
      await Promise.all(
        toDelete.map((m) =>
          fetch(`/api/chats/${chatId}/messages?id=${m.id}`, {
            method: "DELETE",
            headers: { "x-session-id": sessionId },
          }).catch(() => {})
        )
      );
      // If the edited message was a freshly created one (never saved to the
      // DB), persist it now so history keeps the edited content.
      if (!conversationSoFar[idx].persisted) {
        saveMessage(chatId, "user", conversationSoFar[idx].content);
      }
    }

    const assistantId = crypto.randomUUID();

    setPendingApproval(null);
    setMessages([
      ...conversationSoFar,
      {
        id: assistantId,
        role: "assistant",
        content: "",
        modelId: isCoderMode ? "craft-v3" : selectedModel,
        modelLabel: activeModelLabel,
      },
    ]);
    const controller = startStreamingTurn(assistantId);
    await streamResponse(chatId, conversationSoFar, assistantId, undefined, undefined, controller);
  }

  async function handleRegenerate() {
    routedParallelRef.current = false;
    routedTurnRef.current = null;
    if (isStreaming || streamingLockRef.current || messages.length < 2) return;

    const lastUserIndex = [...messages].reverse().findIndex((m) => m.role === "user");
    if (lastUserIndex === -1) return;

    const cutIndex = messages.length - 1 - lastUserIndex;
    const conversationSoFar = messages.slice(0, cutIndex + 1);
    const assistantId = crypto.randomUUID();

    setPendingApproval(null);
    setMessages([...conversationSoFar, { id: assistantId, role: "assistant", content: "", modelId: isCoderMode ? "craft-v3" : selectedModel, modelLabel: activeModelLabel }]);
    const controller = startStreamingTurn(assistantId);
    await streamResponse(activeChatId, conversationSoFar, assistantId, undefined, undefined, controller);
  }

  async function handleRetryResponse(messageId: string) {
    routedParallelRef.current = false;
    routedTurnRef.current = null;
    if (isStreaming || streamingLockRef.current) return;
    const interruptedIndex = messages.findIndex((message) => message.id === messageId && message.role === "assistant");
    if (interruptedIndex <= 0) return;
    let userIndex = -1;
    for (let index = interruptedIndex - 1; index >= 0; index -= 1) {
      if (messages[index].role === "user") {
        userIndex = index;
        break;
      }
    }
    if (userIndex < 0) return;
    const conversationSoFar = messages.slice(0, userIndex + 1);
    const assistantId = crypto.randomUUID();
    setPendingApproval(null);
    setMessages([...messages, { id: assistantId, role: "assistant", content: "", modelId: isCoderMode ? "craft-v3" : selectedModel, modelLabel: activeModelLabel }]);
    const controller = startStreamingTurn(assistantId);
    await streamResponse(activeChatId, conversationSoFar, assistantId, undefined, undefined, controller);
  }

  async function handleContinueResponse(messageId: string) {
    if (isStreaming || streamingLockRef.current) return;
    const interruptedIndex = messages.findIndex((message) => message.id === messageId && message.role === "assistant");
    if (interruptedIndex < 0) return;
    const pausedMessage = messages[interruptedIndex];
    const quotaPause = pausedMessage.generationState === "quota_paused" ? pausedMessage.quotaPause : undefined;
    const assistantId = crypto.randomUUID();
    const persistedResumeModel = pausedMessage.modelId;
    const targetIsCoder = typeof persistedResumeModel === "string" && persistedResumeModel.startsWith("craft-");
    // Persisted assistant rows store the selected Coder sub-model. The API route
    // accepts only the public craft-v3 route and receives the sub-model separately.
    const targetModel = targetIsCoder ? "craft-v3" : (persistedResumeModel ?? (isCoderMode ? "craft-v3" : selectedModel));
    const targetCoderModel = targetIsCoder ? String(persistedResumeModel) : undefined;

    setPendingApproval(null);

    // If quota ran out before any partial answer was generated, re-run the exact preceding user turn cleanly.
    if (pausedMessage.generationState === "quota_paused" && !quotaPause?.hasPartialOutput) {
      const priorConversation = messages.slice(0, interruptedIndex);
      if (priorConversation.length === 0) return;
      const cleanedMessages = [...priorConversation, { id: assistantId, role: "assistant" as const, content: "", modelId: targetModel, modelLabel: pausedMessage.modelLabel ?? activeModelLabel }];
      setMessages(cleanedMessages);
      const controller = startStreamingTurn(assistantId);
      await streamResponse(activeChatId, priorConversation, assistantId, { modelId: targetModel, isCoder: targetIsCoder, coderModel: targetCoderModel }, undefined, controller);
      return;
    }

    // Strip the saved-checkpoint divider footer before sending partial output back to the model.
    const rawContent = pausedMessage.content;
    const dividerIdx = rawContent.lastIndexOf("\n\n---\n\n");
    const cleanPartial = dividerIdx > 0 && pausedMessage.generationState === "quota_paused"
      ? rawContent.slice(0, dividerIdx).trim()
      : rawContent;
    const conversationSoFar = [
      ...messages.slice(0, interruptedIndex),
      { ...pausedMessage, content: cleanPartial },
    ];
    const continuationPrompt: ChatMessage = {
      id: `continue-${messageId}`,
      role: "user",
      content: "Continue exactly from where the previous response stopped. Do not repeat text that was already provided.",
    };
    const fallbackTok = quotaFallbackTokensRef.current.get(messageId);
    const resumeSignal: CheckpointResumeSignal | undefined =
      quotaPause?.checkpointId
        ? {
            checkpointId: quotaPause.checkpointId,
            cycle: quotaPause.cycle ?? 1,
            progressHash: quotaPause.progressHash ?? `resume_${messageId}`,
            ...(fallbackTok ? { fallbackToken: fallbackTok } : {}),
          }
        : undefined;
    setMessages([...messages, { id: assistantId, role: "assistant", content: "", modelId: targetModel, modelLabel: pausedMessage.modelLabel ?? activeModelLabel }]);
    const controller = startStreamingTurn(assistantId);
    await streamResponse(
      activeChatId,
      [...conversationSoFar, continuationPrompt],
      assistantId,
      { modelId: targetModel, isCoder: targetIsCoder, coderModel: targetCoderModel },
      undefined,
      controller,
      "",
      0,
      0,
      undefined,
      undefined,
      0,
      undefined,
      false,
      resumeSignal
    );
  }

  function persistCurrentDraft(): void {
    if (!draftScope || !draftHydrationKey || draftHydrationKeyRef.current !== draftHydrationKey) return;
    if (containsGithubToken(input) || input.length > MAX_DRAFT_LENGTH || input.length === 0) {
      removeDraft(draftScope, draftId);
      return;
    }
    const drafts = readDraftStore(draftScope);
    drafts[draftId] = input;
    writeDraftStore(draftScope, drafts);
  }

  function clearDraftForCurrentTurn(chatId?: string | null): void {
    if (!draftScope) return;
    removeDraft(draftScope, draftId);
    // When a new chat is created lazily, its unsent text lived under the
    // temporary new-chat key. Clear that key as well after the send begins.
    if (chatId && draftId === NEW_CHAT_DRAFT_ID) {
      removeDraft(draftScope, NEW_CHAT_DRAFT_ID);
    }
  }

  async function handleArtifactRequest(prompt: string): Promise<void> {
    const chatId = await ensureChat();
    const userMsg: ChatMessage = { id: crypto.randomUUID(), role: "user", content: prompt };
    const assistantId = crypto.randomUUID();
    setPendingApproval(null);
    setMessages((previous) => [
      ...previous,
      userMsg,
      { id: assistantId, role: "assistant", content: "Preparing your Excel workbook…", modelId: selectedModel },
    ]);
    clearDraftForCurrentTurn(chatId);
    setInput("");
    setAttachedFiles([]);
    const controller = startStreamingTurn(assistantId);
    if (chatId) saveMessage(chatId, "user", prompt);

    try {
      const response = await authenticatedFetch("/api/artifacts/excel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ prompt }),
      });
      const payload = await response.json().catch(() => null) as { artifact?: ArtifactDescriptor; error?: string } | null;
      if (!response.ok || !payload?.artifact) throw new Error(payload?.error ?? "The workbook could not be generated.");
      const artifact = payload.artifact;
      const summary = `I created **${artifact.title}** with ${artifact.sheets.length} sheets, formulas, formatting, and a summary dashboard.`;
      setMessages((previous) => previous.map((message) => message.id === assistantId ? { ...message, content: summary, artifact } : message));
      if (chatId) await saveMessage(chatId, "assistant", summary, selectedModel);
      if (chatId && messages.length === 0) {
        const title = prompt.split(/\s+/).filter(Boolean).slice(0, 5).join(" ");
        fetch("/api/chats", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: chatId, title: title || "Artifact Studio", sessionId }) }).catch(() => {});
        setChats((previous) => previous.map((chat) => chat.id === chatId ? { ...chat, title: title || "Artifact Studio" } : chat));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "The workbook could not be generated. Please try again.";
      setMessages((previous) => previous.map((item) => item.id === assistantId ? { ...item, content: message, generationState: "failed" } : item));
      if (chatId) await saveMessage(chatId, "assistant", message, selectedModel);
    } finally {
      finishStreamingTurn(assistantId);
    }
  }

  async function runDeepResearch(
    request: DeepResearchRequest,
    onProgress: (stage: DeepResearchStage) => void,
    onReportUpdate: (report: string) => void,
    signal: AbortSignal
  ): Promise<string> {
    if (!sessionId) throw new Error("Your session is still initializing. Please try again in a moment.");
    setDeepResearchSubAgentStatus(null);
    onProgress("sources");
    let report = "";
    let researchActionSummary = "";
    let pendingCheckpoint: CheckpointResumeSignal | undefined;
    for (let cycleIndex = 0; cycleIndex < MAX_CHECKPOINT_RESUME_CYCLES; cycleIndex += 1) {
      if (signal.aborted) break;
      const liveResearchRes = await authenticatedFetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", [LIVE_PROGRESS_REQUEST_HEADER]: "1", ...heldEphemeralTokenHeaders() },
        signal,
        body: JSON.stringify({
          modelId: selectedModel,
          sessionId,
          userId: user?.id,
          userName: user?.fullName,
          githubEnabled: false,
          isCoderMode: false,
          supabaseProjectId: null,
          uploadedImages: [],
          isAutomaticContinuation: cycleIndex > 0,
          messages: [{ role: "user", content: request.prompt }],
          persona: "general",
          isDeepResearch: true,
          parallelAgentsEnabled: true,
          researchTopic: request.topic,
          ...(pendingCheckpoint ? { checkpointResume: pendingCheckpoint } : {}),
        }),
      });
      const response = await resolveLiveProgressResponse(liveResearchRes, {
        onProgress: (snapshot) => {
          const runningSub = [...snapshot.steps].reverse().find((s) => s.key === "subagent" && s.status === "running");
          if (runningSub) {
            setDeepResearchSubAgentStatus(runningSub.detail ? `Sub-agent is running · ${runningSub.detail}` : "Sub-agent is running");
          } else if (snapshot.headline && /sub-agent is running/i.test(snapshot.headline)) {
            setDeepResearchSubAgentStatus(snapshot.headline);
          }
        },
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => null);
        throw new Error(errorData?.message || errorData?.error || "Deep Research could not start. Please try again.");
      }
      if (!response.body) throw new Error("The research service returned no response stream.");
      if (cycleIndex === 0) {
        const researchActionEvents = (() => {
          try {
            const raw = response.headers.get("X-Kyvorix-Action-Events");
            return sanitizeActionEvents(raw ? JSON.parse(decodeURIComponent(raw)) : [], 48);
          } catch {
            return [];
          }
        })();
        researchActionSummary = researchActionEvents.length
          ? "### Research actions\n" + researchActionEvents.map((event: { provider: string; operation: string; target?: string; phase: string; summary: string; verification?: string }) =>
              `- **${event.provider} / ${event.operation}** — ${event.phase.replace(/_/g, " ")}${event.target ? ` (${event.target})` : ""}: ${event.summary}${event.verification && event.verification !== "none" ? ` _[${event.verification.replace(/_/g, " ")}]_ ` : ""}`
            ).join("\n") + "\n\n"
          : "";
      }
      onProgress("analysis");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let cycleResume: CheckpointResumeSignal | null = null;
      let markerPending = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        const parsed = consumeStreamingCheckpointResumeMarkers(markerPending + chunk);
        markerPending = parsed.pending;
        if (parsed.resume) cycleResume = parsed.resume;
        report += parsed.content;
        onProgress("writing");
        onReportUpdate(researchActionSummary + stripWikipediaChatMarkers(report));
      }
      const tailParsed = consumeCheckpointResumeMarkers(markerPending + decoder.decode());
      if (tailParsed.resume) cycleResume = tailParsed.resume;
      report += tailParsed.content;
      if (cycleResume && cycleResume.cycle < MAX_CHECKPOINT_RESUME_CYCLES && !signal.aborted) {
        pendingCheckpoint = cycleResume;
        await new Promise((resolve) => setTimeout(resolve, CHECKPOINT_RESUME_COOLDOWN_MS));
        continue;
      }
      break;
    }
    setDeepResearchSubAgentStatus(null);
    const finalReport = (researchActionSummary + stripWikipediaChatMarkers(report)).trim();
    onReportUpdate(finalReport);
    return finalReport;
  }

  function showBrowserCard(action: "read" | "connect"): void {
    setBrowserCardVisible(true);
    setBrowserError(null);
    setBrowserReadResult(null);
    if (action === "read" && browserConnectionState === "connected") {
      requestBrowserAction("read");
    }
  }

  function requestBrowserAction(action: "connect" | "read" | "pick-element") {
    const requestId = crypto.randomUUID();
    browserRequestRef.current = requestId;
    setBrowserError(null);
    window.postMessage({ source: "kyvorix-browser-page", requestId, action }, "*");
    const timeoutMs = action === "pick-element" ? 45_000 : 4_000;
    window.setTimeout(() => {
      if (browserRequestRef.current !== requestId) return;
      browserRequestRef.current = null;
      if (action === "pick-element") {
        setBrowserConnectionState("connected");
        setBrowserError("DOM element picker timed out. Click Pick UI element again or start it from the extension popup on your target tab.");
      } else {
        setBrowserConnectionState("not-connected");
        setBrowserError("Select the website tab from the extension popup, then connect the KYVORIX app tab and try again.");
      }
    }, timeoutMs);
  }

  function connectBrowser() {
    setBrowserConnectionState("connecting");
    requestBrowserAction("connect");
  }

  function readBrowserPage() {
    setBrowserConnectionState("connecting");
    requestBrowserAction("read");
  }

  function pickBrowserElement() {
    setDomFixNotice("DOM picker active in your selected website tab — click the UI element you want KYVORIX to fix.");
    requestBrowserAction("pick-element");
  }

  function disconnectBrowser() {
    if (user?.id) void authenticatedFetch(`/api/browser/connection?userId=${encodeURIComponent(user.id)}`, { method: "DELETE" });
    setBrowserConnectionState("not-connected");
    setBrowserActiveTab(null);
    setBrowserReadResult(null);
  }

  async function runWebResearch(query: string, signal: AbortSignal, assistantId?: string): Promise<string | null> {
    if (!user?.id) return null;
    setWebResearchProgress({ stage: "queued", message: "Preparing secure web research." });

    // Mirror the research stages into the reply's Summary as one live step.
    const researchLang = detectProgressLanguage(query);
    const researchStartedAt = Date.now();
    if (assistantId) {
      updateProgress(assistantId, (previous) => setProgressHeadline(
        previous,
        researchLang,
        researchLang === "si" ? "වෙබ් තොරතුරු පර්යේෂණය කරමින්" : "Researching the web"
      ));
    }
    const reportResearch = (status: ProgressStep["status"], detail?: string) => {
      if (!assistantId) return;
      upsertPreStep(assistantId, researchLang, {
        id: "pre:research",
        key: "research",
        label: progressLabel("research", researchLang),
        status,
        startedAt: researchStartedAt,
        ...(status !== "running" ? { endedAt: Date.now() } : {}),
        ...(detail ? { detail: detail.slice(0, 120) } : {}),
      });
    };
    reportResearch("running");
    let lastCard: Omit<WebResearchCardState, "status" | "lang"> = { stage: "queued", message: "Preparing secure web research." };
    const showResearchCard = (status: WebResearchCardState["status"], patch: Partial<typeof lastCard> = {}) => {
      lastCard = { ...lastCard, ...patch };
      setResearchCard(assistantId, { ...lastCard, status, lang: researchLang });
    };
    showResearchCard("running");
    try {
      const response = await authenticatedFetch("/api/web-research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({ userId: user.id, query }),
      });
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => ({}));
        setWebResearchProgress({ stage: "failed", message: typeof data.error === "string" ? data.error : "Web research is unavailable for this request." });
        reportResearch("failed", typeof data.error === "string" ? data.error : undefined);
        showResearchCard("failed", { message: typeof data.error === "string" ? data.error : "Web research is unavailable for this request." });
        return null;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let signedToken: string | null = null;
      let streamError: string | null = null;

      const handleEvent = (raw: string) => {
        let event: any;
        try { event = JSON.parse(raw); } catch { return; }
        if (event.type === "progress") {
          setWebResearchProgress({
            stage: typeof event.stage === "string" ? event.stage : "working",
            message: typeof event.message === "string" ? event.message : "Working on web research.",
            ...(typeof event.url === "string" ? { url: event.url } : {}),
            ...(typeof event.completedPages === "number" ? { completedPages: event.completedPages } : {}),
            ...(typeof event.totalPages === "number" ? { totalPages: event.totalPages } : {}),
          });
          reportResearch("running", typeof event.message === "string" ? event.message : undefined);
          showResearchCard("running", {
            stage: typeof event.stage === "string" ? event.stage : "working",
            message: typeof event.message === "string" ? event.message : "Working on web research.",
            ...(typeof event.url === "string" ? { url: event.url } : {}),
            ...(typeof event.completedPages === "number" ? { completedPages: event.completedPages } : {}),
            ...(typeof event.totalPages === "number" ? { totalPages: event.totalPages } : {}),
          });
        } else if (event.type === "error") {
          const message = typeof event.message === "string" ? event.message : "Web research could not be completed.";
          streamError = message;
          setWebResearchProgress({ stage: "failed", message });
          reportResearch("failed", message);
          showResearchCard("failed", { message });
        } else if (event.type === "result" && typeof event.token === "string") {
          signedToken = event.token;
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() ?? "";
        for (const block of blocks) {
          for (const line of block.split(/\r?\n/)) {
            if (line.startsWith("data:")) handleEvent(line.slice(5).trim());
          }
        }
      }
      if (streamError) return null;
      reportResearch(signedToken ? "done" : "failed");
      showResearchCard(signedToken ? "done" : "failed");
      return signedToken;
    } catch (error) {
      if (signal.aborted) {
        setWebResearchProgress({ stage: "failed", message: "Web research was cancelled." });
        reportResearch("failed");
        showResearchCard("failed", { message: "Web research was cancelled." });
        return null;
      }
      setWebResearchProgress({
        stage: "failed",
        message: error instanceof Error ? error.message.slice(0, 220) : "Web research could not be completed.",
      });
      reportResearch("failed");
      showResearchCard("failed", { message: error instanceof Error ? error.message.slice(0, 220) : "Web research could not be completed." });
      return null;
    }
  }

  /** Stores a new message and its reply placeholder on the server before any slow step. */
  function startGuardedTurn(input: { userMessageId: string; assistantId: string; persistedText: string; promptText: string; query: string; imagesOmitted?: boolean }): TurnHandle | null {
    if (!sessionId) return null;
    const persistedModelId = isCoderMode ? (coderModel || "craft-v3") : selectedModel;
    const words = input.persistedText.split(/\s+/).filter(Boolean);
    return beginTurn({
      sessionId,
      userId: user?.id,
      chatId: activeChatId ?? crypto.randomUUID(),
      newChat: !activeChatId,
      userMessageId: input.userMessageId,
      assistantMessageId: input.assistantId,
      userContent: input.persistedText,
      title: words.slice(0, 5).join(" ") + (words.length > 5 ? "..." : ""),
      query: input.query,
      lang: detectProgressLanguage(input.persistedText),
      persistedModelId,
      imagesOmitted: Boolean(input.imagesOmitted),
      history: [...messages.map((m) => ({ role: m.role, content: m.content.slice(0, 6_000) })), { role: "user" as const, content: input.promptText }],
      chat: {
        modelId: isCoderMode ? "craft-v3" : selectedModel,
        persistedModelId,
        isCoderMode,
        coderModel: isCoderMode ? coderModel : undefined,
        userName: user?.fullName,
        githubEnabled: githubIntegrationEnabled,
        persona: activePersona,
        supabaseProjectId: window.localStorage.getItem("kyvorix:supabaseProjectId"),
        ...(parallelAgentsEnabled ? { parallelAgentsEnabled: true } : {}),
      },
    }, heldEphemeralTokenHeaders());
  }

  /** Waits for the stored turn; if that failed, the caller saves the message the ordinary way. */
  async function settleTurn(turn: TurnHandle | null, chatId: string | null): Promise<{ chatId: string | null; saved: boolean }> {
    if (!turn) return { chatId, saved: false };
    if (!(await turn.saved)) {
      turn.stopBeating();
      clearOpenTurn();
      return { chatId: turn.newChat ? await ensureChat() : chatId, saved: false };
    }
    if (turn.newChat) {
      const now = new Date().toISOString();
      setActiveChatId(turn.chatId);
      setChats((prev) => [{ id: turn.chatId, session_id: sessionId, title: "New chat", model_id: selectedModel, created_at: now, updated_at: now }, ...prev.filter((c) => c.id !== turn.chatId)]);
    }
    return { chatId: turn.chatId, saved: true };
  }

  // Covers the waits between a tap and the reply starting, so a second tap cannot send the message again.
  const sendLockRef = useRef(false);

  async function handleSend() {
    if (sendLockRef.current) return;
    sendLockRef.current = true;
    try {
      await sendTypedMessage();
    } finally {
      sendLockRef.current = false;
    }
  }

  async function sendTypedMessage() {
    const text = input.trim();
    shouldAutoScrollRef.current = true;
    setShowJumpToLatest(false);
    if ((!text && attachedFiles.length === 0) || isStreaming || streamingLockRef.current || attachmentPreparationLockRef.current || repositoryPushLockRef.current) return;
    if (routingLockRef.current) return;
    if (pendingApproval && text && attachedFiles.length === 0) {
      const approvalReply = classifyApprovalReply(text);
      if (pendingApproval.status === "pending" && approvalReply !== "unclear") {
        await handleChatApproval(text, approvalReply);
        return;
      }
      if (pendingApproval.status === "pending" && !pendingApproval.proposalId) {
        setInput("");
        return;
      }
    }
    // Store the message before anything slow, so closing the page right after sending cannot lose it.
    // With attachments this has to wait until the files are prepared.
    const userMessageId = crypto.randomUUID();
    const assistantId = crypto.randomUUID();
    let turn = text && attachedFiles.length === 0 ? startGuardedTurn({ userMessageId, assistantId, persistedText: text, promptText: text, query: text }) : null;

    // The model decides what this message is (picture, spreadsheet, browser action, large task, or ordinary
    // chat). No word of the message is matched here.
    let routed = { ...DEFAULT_INTENT_DECISION };
    if (text) {
      // Locked and visibly busy while the model decides, so a second tap cannot send the message twice.
      routingLockRef.current = true;
      setIsRouting(true);
      try {
        const previousReply = [...messages].reverse().find((m) => m.role === "assistant")?.content ?? "";
        routed = await routeIntentOnClient(user?.id, text, isCoderMode ? "coder" : "chat", previousReply);
      } finally {
        routingLockRef.current = false;
        setIsRouting(false);
      }
    }
    routedParallelRef.current = routed.parallel;
    if (turn && (routed.route === "browser_read" || routed.route === "browser_connect" || routed.route === "artifact")) {
      // These become cards with their own saving, so the placeholder turn is removed.
      await turn.cancel();
      turn = null;
    }
    if (text && attachedFiles.length === 0 && (routed.route === "browser_read" || routed.route === "browser_connect")) {
      if (!browserExtensionEnabledRef.current) {
        const chatId = await ensureChat();
        const block = createConnectRequestBlock({
          integration: "browser",
          state: "disabled",
          reason: "Browser Extension is currently turned off. Turn it back on to let KYVORIX read or pair with your open desktop browser tab.",
        });
        const assistantContent = `${block}\n\nTurn on the Browser Extension using the card above, then send your request again.`;
        setMessages((previous) => [
          ...previous,
          { id: userMessageId, role: "user", content: text },
          { id: assistantId, role: "assistant", content: assistantContent, modelId: selectedModel },
        ]);
        if (chatId) {
          saveMessage(chatId, "user", text);
          saveMessage(chatId, "assistant", assistantContent, selectedModel);
        }
        setInput("");
        return;
      }
      showBrowserCard(routed.route === "browser_read" ? "read" : "connect");
      setInput("");
      return;
    }
    if (text && attachedFiles.length === 0 && routed.route === "artifact") {
      await handleArtifactRequest(text);
      return;
    }

    const attachmentNames = attachedFiles.map((file) => file.name);
    if (attachmentNames.length > 0) {
      attachmentPreparationLockRef.current = true;
      setAttachmentPreparation({ names: attachmentNames, state: "preparing" });
    }

    let chatId = turn ? turn.chatId : await ensureChat();

    let prepared;
    try {
      prepared = await prepareAttachmentsForVision(attachedFiles);
    } catch (error) {
      attachmentPreparationLockRef.current = false;
      setAttachmentPreparation({
        names: attachmentNames,
        state: "error",
        message: error instanceof Error ? error.message : "KYVORIX could not prepare this attachment for analysis.",
      });
      window.setTimeout(() => setAttachmentPreparation(null), 6_000);
      return;
    }

    attachmentPreparationLockRef.current = false;
    setAttachmentPreparation(null);

    const hasAttachments = prepared.sourceNames.length > 0;
    const analysisPrompt = text || "Please analyze the attached files.";
    const enrichedPrompt = hasAttachments
      ? `${analysisPrompt}\n\n[Attached Files Prepared]\n- Files available to you: ${prepared.sourceNames.join(", ")}${prepared.extractedText ? `\n\nPrepared File Context:\n${prepared.extractedText}` : ""}`
      : analysisPrompt;
    const messageText = text || `Uploaded files: ${prepared.sourceNames.join(", ")}`;

    const userMsg: ChatMessage = {
      id: userMessageId,
      role: "user",
      content: messageText,
      ...(prepared.images.length > 0 ? { imageAttachments: prepared.images } : {}),
    };

    const persistedMessageText = `${messageText}${hasAttachments ? `\n\n[Files uploaded & prepared: ${prepared.sourceNames.join(", ")}]` : ""}`;
    if (!turn && chatId && activeChatId) turn = startGuardedTurn({ userMessageId, assistantId, persistedText: persistedMessageText, promptText: enrichedPrompt, query: text, imagesOmitted: prepared.imagePayloads.length > 0 });
    const settled = await settleTurn(turn, chatId);
    chatId = settled.chatId;
    const turnSaved = settled.saved;

    const nextMessages = [...messages, userMsg];
    const conversationForApi = [...messages, { ...userMsg, content: enrichedPrompt }];
    if (!pendingApproval || pendingApproval.status !== "pending") setPendingApproval(null);

    // Do not fabricate a frontend “I will read this” reply. The selected model
    // receives prepared attachment context and produces its own acknowledgement.
    const initialAssistantContent = "";

    setMessages([
      ...nextMessages,
      {
        id: assistantId,
        role: "assistant",
        content: initialAssistantContent,
        modelId: isCoderMode ? "craft-v3" : selectedModel,
        modelLabel: activeModelLabel,
      },
    ]);
    clearDraftForCurrentTurn(chatId);
    setInput("");
    setAttachedFiles([]);
    const controller = startStreamingTurn(assistantId);
    setWebResearchProgress(null);

    if (chatId && !turnSaved) saveMessage(chatId, "user", persistedMessageText);
    if (turnSaved) activeDurableMessageIdRef.current = assistantId;

    if (chatId && messages.length === 0) {
      const words = (messageText || prepared.sourceNames[0] || "New chat").split(/\s+/).filter(Boolean);
      const title = words.slice(0, 5).join(" ") + (words.length > 5 ? "..." : "");
      
      fetch("/api/chats", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: chatId, title, sessionId }),
      }).catch(() => {});

      setChats((prev) =>
        prev.map((c) => (c.id === chatId ? { ...c, title } : c))
      );
    }

    progressSeededRef.current = assistantId;
    // Web research is now selected by the model through the native tool catalog; do not pre-run it from keywords.
    const webResearchToken = null;
    const shouldUseParallelNow = Boolean(text) && (parallelAgentsEnabled || routed.parallel);
    const needsTools = routed.tools || attachedFiles.length > 0;
    routedTurnRef.current = { assistantId, tools: needsTools, domains: routed.domains, needsIntegrations: routed.needsIntegrations, actionKind: routed.actionKind, goal: routed.goal };
    const nativeToolToken = text && !shouldUseParallelNow && needsTools
      ? await runNativeTools(text, conversationForApi, assistantId, controller.signal, Boolean(webResearchToken))
      : null;
    try {
      await streamResponse(chatId, conversationForApi, assistantId, undefined, prepared.imagePayloads, controller, initialAssistantContent, 0, 0, webResearchToken ?? undefined, nativeToolToken ?? undefined, 0, turnSaved ? assistantId : undefined);
    } finally {
      turn?.stopBeating();
      clearOpenTurn();
    }
  }

  async function runNativeTools(
    text: string,
    history: Array<{ role: string; content: string }>,
    assistantId: string,
    signal: AbortSignal,
    webResearchAlreadyDone: boolean
  ): Promise<string | null> {
    if (!user?.id || !text) return null;

    // Mirror each real tool call into the reply's Summary. The preparation call
    // usually answers at once (no tools needed), so its own step only appears if
    // it runs long enough to matter, and disappears again if no tool was used.
    const toolLang = detectProgressLanguage(text);
    const umbrellaId = "pre:tools";
    const umbrellaStartedAt = Date.now();
    const toolStartedAt = new Map<string, number>();
    let toolEventSeen = false;
    let umbrellaShown = false;
    const umbrellaTimer = setTimeout(() => {
      if (toolEventSeen) return;
      umbrellaShown = true;
      upsertPreStep(assistantId, toolLang, {
        id: umbrellaId,
        key: "tools",
        label: progressLabel("tools", toolLang),
        status: "running",
        startedAt: umbrellaStartedAt,
      });
    }, 450);

    function finishUmbrellaStep() {
      upsertPreStep(assistantId, toolLang, {
        id: umbrellaId,
        key: "tools",
        label: progressLabel("tools", toolLang),
        status: "done",
        startedAt: umbrellaStartedAt,
        endedAt: Date.now(),
      });
    }

    let token: string | null = null;
    try {
      // A long checklist is finished over several requests; each one resumes from the signed result of the last.
      for (let segment = 0; segment < TASK_MAX_SEGMENTS; segment += 1) {
      let continueTask = false;
      const res = await authenticatedFetch("/api/native-tools", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...heldEphemeralTokenHeaders() },
        signal,
        body: JSON.stringify({
          userId: user.id,
          sessionId,
          isCoderMode,
          modelId: isCoderMode ? "craft-v3" : selectedModel,
          ...(isCoderMode ? { coderModel } : {}),
          query: text,
          messages: history.slice(-10),
          githubEnabled: githubIntegrationEnabled,
          webResearchAlreadyDone,
          ...(segment > 0 ? { resumeToken: token } : {}),
          ...(routedTurnRef.current?.assistantId === assistantId ? { intentDomains: routedTurnRef.current.domains } : {}),
        }),
      });
      if (!res.ok || !res.body) return token;

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
          const line = frame.replace(/^data: /, "").trim();
          if (!line) continue;
          let frameData: { type?: string; event?: ActionEvent; token?: string; summary?: string; continueTask?: boolean };
          try {
            frameData = JSON.parse(line);
          } catch {
            continue;
          }
          if (frameData.type === "task-summary" && typeof frameData.summary === "string") {
            updateProgress(assistantId, (previous) => setProgressHeadline(previous, toolLang, frameData.summary!));
          } else if (frameData.type === "action" && frameData.event) {
            const incoming = frameData.event;
            setMessages((prev) => prev.map((m) =>
              m.id === assistantId
                ? { ...m, actionEvents: [...(m.actionEvents ?? []).filter((e) => e.id !== incoming.id), incoming] }
                : m
            ));
            const stepStatus = progressStatusForPhase(incoming.phase);
            if (stepStatus) {
              toolEventSeen = true;
              if (umbrellaShown) {
                umbrellaShown = false;
                finishUmbrellaStep();
              }
              const startedAt = toolStartedAt.get(incoming.actionId) ?? Date.now();
              toolStartedAt.set(incoming.actionId, startedAt);
              upsertPreStep(assistantId, toolLang, {
                id: `pre:tool:${incoming.actionId}`,
                key: "tool",
                label: progressLabel("tool", toolLang, getToolDisplayLabel(incoming.operation)),
                arg: getToolDisplayLabel(incoming.operation),
                status: stepStatus,
                startedAt,
                ...(stepStatus !== "running" ? { endedAt: Date.now() } : {}),
              });
            }
          } else if (frameData.type === "result" && typeof frameData.token === "string") {
            token = frameData.token;
            continueTask = frameData.continueTask === true;
          }
        }
      }
      if (!continueTask || signal.aborted) break;
      }
      return token;
    } catch {
      // A failed follow-up keeps what the earlier requests already verified.
      return signal.aborted ? null : token;
    } finally {
      clearTimeout(umbrellaTimer);
      // A step that was shown stays in the timeline (marked finished), so the block never vanishes mid-reply.
      if (umbrellaShown) finishUmbrellaStep();
    }
  }

  function handleNewChat() {
    persistCurrentDraft();
    setActiveChatId(null);
    setMessages([]);
    setInput("");
    setAttachedFiles([]);
    setPendingApproval(null);
    setWebResearchProgress(null);
  }

  async function handleSuggestionSelect(suggestion: string) {
    if (isStreaming || streamingLockRef.current || sendLockRef.current || !suggestion.trim()) return;
    sendLockRef.current = true;
    // Send the suggestion directly — same logic as handleSend but with the
    // suggestion text as the message content (no need to rely on input state).
    const text = suggestion.trim();
    const userMessageId = crypto.randomUUID();
    const assistantId = crypto.randomUUID();
    const turn = startGuardedTurn({ userMessageId, assistantId, persistedText: text, promptText: text, query: text });
    const settled = await settleTurn(turn, turn ? turn.chatId : await ensureChat()).catch((error) => {
      sendLockRef.current = false;
      throw error;
    });
    const chatId = settled.chatId;

    const userMsg: ChatMessage = { id: userMessageId, role: "user", content: text };

    const nextMessages = [...messages, userMsg];
    setPendingApproval(null);
    setMessages([...nextMessages, { id: assistantId, role: "assistant", content: "", modelId: isCoderMode ? "craft-v3" : selectedModel, modelLabel: activeModelLabel }]);
    clearDraftForCurrentTurn(chatId);
    setInput("");
    setAttachedFiles([]);
    const controller = startStreamingTurn(assistantId);
    setWebResearchProgress(null);

    if (chatId && !settled.saved) saveMessage(chatId, "user", text);
    if (settled.saved) activeDurableMessageIdRef.current = assistantId;

    if (chatId && messages.length === 0) {
      const words = text.split(/\s+/).filter(Boolean);
      const title = words.slice(0, 5).join(" ") + (words.length > 5 ? "..." : "");
      fetch("/api/chats", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: chatId, title, sessionId }),
      }).catch(() => {});
      setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, title } : c)));
    }

    progressSeededRef.current = assistantId;
    // Web research is now selected by the model through the native tool catalog; do not pre-run it from keywords.
    const webResearchToken = null;
    const routedSuggestion = await routeIntentOnClient(user?.id, text, isCoderMode ? "coder" : "chat");
    routedParallelRef.current = routedSuggestion.parallel;
    routedTurnRef.current = { assistantId, tools: routedSuggestion.tools, domains: routedSuggestion.domains, needsIntegrations: routedSuggestion.needsIntegrations, actionKind: routedSuggestion.actionKind, goal: routedSuggestion.goal };
    const shouldUseParallelNow = parallelAgentsEnabled || routedSuggestion.parallel;
    const nativeToolToken = shouldUseParallelNow || !routedSuggestion.tools
      ? null
      : await runNativeTools(text, nextMessages, assistantId, controller.signal, Boolean(webResearchToken));
    try {
      await streamResponse(chatId, nextMessages, assistantId, undefined, undefined, controller, "", 0, 0, webResearchToken ?? undefined, nativeToolToken ?? undefined, 0, settled.saved ? assistantId : undefined);
    } finally {
      turn?.stopBeating();
      clearOpenTurn();
    }
  }

  // "Fix these errors" in the app preview sends the errors as the next message, only when the user taps it.
  const sendPreviewFixRef = useRef(handleSuggestionSelect);
  sendPreviewFixRef.current = handleSuggestionSelect;
  useEffect(() => {
    const onFix = (event: Event) => {
      const text = String((event as CustomEvent).detail ?? "");
      // While a reply is being written the message waits in the input box instead of being dropped.
      if (streamingLockRef.current) setInput(text);
      else void sendPreviewFixRef.current(text);
    };
    // Something picked on the live browser picture goes into the input box; the user writes the rest and sends it.
    const onPick = (event: Event) => {
      const picked = String((event as CustomEvent).detail ?? "");
      if (picked) setInput((current) => (current.trim() ? `${current.trim()}\n${picked} ` : `${picked} `));
    };
    window.addEventListener(FIX_PREVIEW_EVENT, onFix);
    window.addEventListener(BROWSER_PICK_EVENT, onPick);
    return () => {
      window.removeEventListener(FIX_PREVIEW_EVENT, onFix);
      window.removeEventListener(BROWSER_PICK_EVENT, onPick);
    };
  }, []);

  async function handleSelectChat(chatId: string) {
    if (activeChatId === chatId) return;
    persistCurrentDraft();
    setActiveChatId(chatId);
    setSidebarOpen(false);
    await loadMessages(chatId);
  }

  async function handleDeleteChat(chatId: string) {
    setChats((prev) => prev.filter((c) => c.id !== chatId));
    if (activeChatId === chatId) {
      setActiveChatId(null);
      setMessages([]);
    }
    try {
      await fetch(`/api/chats?id=${encodeURIComponent(chatId)}`, { method: "DELETE", headers: { "x-session-id": sessionId } });
    } catch {
      // list already updated optimistically
    }
  }

  async function handleRenameChat(chatId: string, newTitle: string) {
    setChats((prev) =>
      prev.map((c) => (c.id === chatId ? { ...c, title: newTitle } : c))
    );
    try {
      await fetch("/api/chats", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: chatId, title: newTitle, sessionId }),
      });
    } catch {
      // fail silently
    }
  }

  if (splashVisible) {
    return <NexoSplash />;
  }

  if (authLoading) {
    return (
      <div className="flex h-[100dvh] flex-col items-center justify-center gap-3 bg-void">
        <Signal size="lg" />
        <p className="font-mono text-xs text-ink-muted">Loading KYVORIX AI…</p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="relative flex h-[100dvh] flex-col items-center justify-center overflow-hidden bg-void px-6 text-center">
        <SearchModal
        open={searchModalOpen}
        onClose={() => setSearchModalOpen(false)}
        sessionId={sessionId}
        onSelectChat={handleSelectChat}
      />
      <AuthModal
          open
          mandatory
          onClose={() => {}}
          onSuccess={handleAuthSuccess}
        />
      </div>
    );
  }

  const firstName = user?.fullName?.split(" ")[0] || "there";

  if (craftV5LaunchOpen) {
    return (
      <CraftV5LaunchScreen
        trial={craftV5Trial ?? {
          startedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
          active: true,
          remainingMs: 48 * 60 * 60 * 1000,
        }}
        onStart={startCraftV5Trial}
      />
    );
  }

  return (
    <div className={`flex h-[100dvh] bg-void transition-all duration-300 ${isCoderMode ? 'ring-1 ring-inset ring-cyan/30' : ''}`}>
      <ProjectsPanel />
      <ChatSidebar
        chats={chats}
        sessionId={sessionId}
        activeChatId={activeChatId}
        onSelectChat={handleSelectChat}
        onNewChat={handleNewChat}
        onDeleteChat={handleDeleteChat}
        onRenameChat={handleRenameChat}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        user={user}
        onOpenAuth={() => setAuthModalOpen(true)}
        onSignOut={() => { setProfileOpen(false); void handleSignOut(); }}
        isCoderMode={isCoderMode}
        onToggleCoderMode={() => {
          if (!isCoderMode && craftV5TokenWindow.remainingCredits <= 0 && craftV5TokenWindow.resetAt && new Date(craftV5TokenWindow.resetAt).getTime() > Date.now()) {
            setCoderSwitchNotice({ resetAt: craftV5TokenWindow.resetAt });
            return;
          }
          if (!isCoderMode && !craftV5Trial) {
            setCraftV5LaunchOpen(true);
            return;
          }
          setIsCoderMode(!isCoderMode);
        }}
        onOpenDeepResearch={() => { setDeepResearchOpen(true); setSidebarOpen(false); }}
        onOpenIntegrations={() => setIntegrationsOpen(true)}
        activePersona={activePersona}
        onSelectPersona={setActivePersona}
        onInsertTemplate={(prompt) => setInput((prev) => (prev ? prev + "\n\n" + prompt : prompt))}
        onOpenProfile={() => { setProfileOpen(true); setSidebarOpen(false); }}
      />

      {deepResearchOpen && (
        <DeepResearchPanel
          onClose={() => { if (!deepResearchRunning) setDeepResearchOpen(false); }}
          onRunResearch={runDeepResearch}
          running={deepResearchRunning}
          onRunningChange={setDeepResearchRunning}
          sessionReady={Boolean(sessionId)}
          subAgentStatus={deepResearchSubAgentStatus}
        />
      )}

      <ProjectArchitectPanel
        open={projectArchitectOpen}
        onClose={() => setProjectArchitectOpen(false)}
        onUsePrompt={(prompt) => {
          if (craftV5TokenWindow.remainingCredits <= 0 && craftV5TokenWindow.resetAt && new Date(craftV5TokenWindow.resetAt).getTime() > Date.now()) {
            setCoderSwitchNotice({ resetAt: craftV5TokenWindow.resetAt });
            setInput((current) => current.trim() ? `${current.trim()}\n\n${prompt}` : prompt);
            setProjectArchitectOpen(false);
            return;
          }
          setIsCoderMode(true);
          setInput((current) => current.trim() ? `${current.trim()}\n\n${prompt}` : prompt);
          setProjectArchitectOpen(false);
        }}
      />

      <main className="flex flex-1 flex-col overflow-hidden relative">
        {/* Animated Glow Border for Coder Mode */}
        {isCoderMode && (
          <div className="absolute inset-0 pointer-events-none z-50 border-[2px] border-cyan/20 rounded-none shadow-[inset_0_0_50px_rgba(0,229,255,0.1)] animate-pulse"></div>
        )}

        {/* Top bar: clean 3-slot mobile bar with bottom-sheet overflow; full desktop bar preserved on sm+. */}
        <div className="flex items-center justify-between gap-2 border-b border-edge/50 px-3 py-2 sm:justify-end sm:gap-1 sm:px-4">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-muted transition hover:bg-panel hover:text-ink sm:hidden"
            aria-label="Open menu"
          >
            <Menu className="h-4 w-4" />
          </button>
          <button
            onClick={() => setUsagePanelOpen(true)}
            className="hidden h-8 w-8 items-center justify-center rounded-lg text-ink-muted transition hover:bg-panel hover:text-cyan sm:flex"
            aria-label="Open usage dashboard"
            title="Usage Dashboard"
          >
            <BarChart3 className="h-4 w-4" />
          </button>
          <button
            onClick={() => setDevelopmentIntelligenceOpen(true)}
            className="hidden h-8 w-8 items-center justify-center rounded-lg text-ink-muted transition hover:bg-panel hover:text-cyan sm:flex"
            aria-label="Open Development Intelligence"
            title="Development Intelligence"
          >
            <Brain className="h-4 w-4" />
          </button>
          {isCoderMode && (
            <div className="flex min-w-0 flex-1 justify-center sm:flex-none sm:justify-start">
              <CoderModelSelector
                selected={coderModel}
                craftV5Available={Boolean(craftV5Trial)}
                onSelect={(id) => {
                  setCoderModel(id);
                  try {
                    window.localStorage.setItem(CODER_MODEL_STORAGE_KEY, id);
                  } catch {
                    // localStorage may be unavailable; keep the in-memory choice.
                  }
                }}
              />
            </div>
          )}
          {isCoderMode && coderModel === "craft-v5" && (
            <span className="hidden items-center gap-1 rounded-lg border border-violet-400/25 bg-violet-400/10 px-2 py-1 font-mono text-[10px] font-bold text-violet-200 sm:flex" title="Coder and Craft V5 Credits allowance">
              V5 · {craftV5TokenWindow.remainingCredits.toLocaleString("en-US", { maximumFractionDigits: 3 })} Credits
            </span>
          )}
          {isCoderMode && (
            <>
              <Link
                href="/missions"
                className="hidden h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-edge bg-panel px-3 text-ink-muted transition hover:border-cyan/40 hover:text-cyan sm:flex"
                title="Open Self-Heal Loops, Repo Playbooks & Watchers"
              >
                <span className="text-xs font-semibold">Playbooks & Loops</span>
              </Link>
              <button
                onClick={() => setProjectArchitectOpen(true)}
                className="hidden h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-cyan/25 bg-cyan/10 px-3 text-cyan transition hover:bg-cyan/15 sm:flex"
                aria-label="Open Project Builder"
                title="Project Builder"
              >
                <Layers className="h-4 w-4" />
                <span className="text-xs font-semibold">Project Builder</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setMobileToolsMenuOpen(true)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-edge/70 bg-panel/60 text-ink-muted transition hover:border-cyan/40 hover:text-ink sm:hidden"
            aria-label="More tools and settings"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
          <button
            onClick={() => setSettingsOpen(true)}
            className="hidden h-8 w-8 items-center justify-center rounded-lg text-ink-muted transition hover:bg-panel hover:text-ink sm:flex"
            aria-label="Open settings"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>

        {mobileToolsMenuOpen && (
          <div
            className="fixed inset-0 z-[80] flex items-end bg-black/60 backdrop-blur-sm sm:hidden"
            role="presentation"
            onClick={() => setMobileToolsMenuOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Tools and settings"
              onClick={(event) => event.stopPropagation()}
              className="w-full rounded-t-2xl border-t border-edge bg-panel px-4 pb-6 pt-3 shadow-[0_-16px_50px_rgba(0,0,0,0.5)]"
            >
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-edge" aria-hidden="true" />
              <div className="mb-3 flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-ink">Tools & Settings</p>
                <button
                  type="button"
                  onClick={() => setMobileToolsMenuOpen(false)}
                  aria-label="Close menu"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted hover:bg-panel-raised hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {isCoderMode && coderModel === "craft-v5" && (
                <div className="mb-3 flex items-center justify-between rounded-xl border border-violet-400/25 bg-violet-400/10 px-3 py-2 text-xs text-violet-200">
                  <span className="font-medium">Craft V5 Credits</span>
                  <span className="font-mono font-bold">
                    {craftV5TokenWindow.remainingCredits.toLocaleString("en-US", { maximumFractionDigits: 3 })} Credits
                  </span>
                </div>
              )}
              <div className="grid gap-1.5">
                {isCoderMode && (
                  <>
                    <Link
                      href="/missions"
                      onClick={() => setMobileToolsMenuOpen(false)}
                      className="flex items-center gap-3 rounded-xl border border-edge/70 bg-void/30 px-3.5 py-2.5 text-sm font-medium text-ink transition active:bg-panel-raised"
                    >
                      <Code2 className="h-4 w-4 text-cyan" />
                      <span>Playbooks & Loops</span>
                    </Link>
                    <button
                      type="button"
                      onClick={() => { setMobileToolsMenuOpen(false); setProjectArchitectOpen(true); }}
                      className="flex items-center gap-3 rounded-xl border border-cyan/25 bg-cyan/10 px-3.5 py-2.5 text-left text-sm font-medium text-cyan transition active:bg-cyan/15"
                    >
                      <Layers className="h-4 w-4" />
                      <span>Project Builder</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => { setMobileToolsMenuOpen(false); setUsagePanelOpen(true); }}
                  className="flex items-center gap-3 rounded-xl border border-edge/70 bg-void/30 px-3.5 py-2.5 text-left text-sm font-medium text-ink transition active:bg-panel-raised"
                >
                  <BarChart3 className="h-4 w-4 text-cyan" />
                  <span>Usage Dashboard</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setMobileToolsMenuOpen(false); setDevelopmentIntelligenceOpen(true); }}
                  className="flex items-center gap-3 rounded-xl border border-edge/70 bg-void/30 px-3.5 py-2.5 text-left text-sm font-medium text-ink transition active:bg-panel-raised"
                >
                  <Brain className="h-4 w-4 text-cyan" />
                  <span>Development Intelligence</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setMobileToolsMenuOpen(false); setSettingsOpen(true); }}
                  className="flex items-center gap-3 rounded-xl border border-edge/70 bg-void/30 px-3.5 py-2.5 text-left text-sm font-medium text-ink transition active:bg-panel-raised"
                >
                  <Settings className="h-4 w-4 text-ink-muted" />
                  <span>Settings</span>
                </button>
              </div>
            </div>
          </div>
        )}


        <MissionControlHeader
          streaming={isStreaming}
          actions={githubIntegrationEnabled ? activityActions : []}
          searching={activitySearching?.action ?? null}
          toolEvents={activityEvents}
          headline={currentTaskSummary}
          attachmentState={attachmentPreparation?.state ?? null}
                  selectedModel={selectedModel}
          activeModelLabel={activeModelLabel}
          isCoderMode={isCoderMode}
        />

        <AnnouncementBanner />
        <AnnouncementModal />
        <RateLimitationPanel
          sessionId={sessionId}
          userId={user?.id}
          open={usagePanelOpen}
          onClose={() => setUsagePanelOpen(false)}
        />

        {/* Session Resume Card — shows when user has recent chats and no active chat */}
        {!activeChatId && chats.length > 0 && (
          <SessionResumeCard
            recentChats={chats}
            onSelectChat={handleSelectChat}
          />
        )}

        <div className="flex flex-1 flex-col overflow-hidden xl:flex-row">
          <div className={`flex min-h-0 flex-1 flex-col transition-all duration-500 ${isCoderMode && lastExtractedCode ? 'w-full xl:w-1/2' : 'w-full'}`}>
            <div className="relative flex min-h-0 flex-1 flex-col">
              <div ref={scrollRef} onScroll={handleTranscriptScroll} className="flex-1 overflow-y-auto custom-scrollbar">
              <div className="mx-auto max-w-3xl px-4 py-8">
                {browserCardVisible && (
                  <BrowserConnectionCard
                    state={browserConnectionState}
                    activeTab={browserActiveTab}
                    error={browserError}
                    onConnect={connectBrowser}
                    onRead={readBrowserPage}
                    onPickElement={pickBrowserElement}
                    onDisconnect={disconnectBrowser}
                    onDismiss={() => setBrowserCardVisible(false)}
                  />
                )}
                {domFixNotice && (
                  <div className="mx-4 mb-4 flex items-center justify-between gap-2 rounded-xl border border-cyan/30 bg-cyan/10 px-3.5 py-2.5 text-xs text-cyan">
                    <span className="min-w-0 flex-1">{domFixNotice}</span>
                    <button type="button" onClick={() => setDomFixNotice(null)} className="shrink-0 text-[11px] font-semibold underline">Dismiss</button>
                  </div>
                )}
                {browserReadResult && (
                  <div className="mx-4 mb-4 rounded-xl border border-emerald-400/25 bg-emerald-400/5 p-3 text-xs text-ink">
                    <p className="font-semibold text-emerald-300">Browser read complete</p>
                    <p className="mt-1 text-[10px] text-ink-faint">{browserReadResult.title || browserReadResult.url || "Current page"}</p>
                    <p className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed text-ink-muted">{(browserReadResult.text || browserReadResult.headings?.join("\n") || "No visible page text returned.").slice(0, 4_000)}</p>
                  </div>
                )}
                {messages.length === 0 && !attachmentPreparation ? (
                  <div className="flex min-h-[44vh] flex-col items-center justify-center px-1 pt-4 text-center animate-fade-up sm:min-h-[60vh] sm:pt-0">
                    <Signal size="lg" className="mb-8" />
                    <h1 className="font-display text-[1.9rem] leading-tight font-black tracking-tight text-ink sm:text-4xl md:text-5xl">
                      {isCoderMode ? "What will you build next," : "How can I help you,"} <span className="text-cyan">{firstName}?</span>
                    </h1>
                    <p className="mt-4 max-w-md text-sm font-medium leading-relaxed text-ink-muted">
                      {isCoderMode 
                        ? "BrainEx Engine is active. Describe the app or architecture you want to create below."
                        : "Your personal AI workspace is ready. Start a new conversation or pick up where you left off."}
                    </p>

                    {isCoderMode && !selectedRepo && (
                      <p className="mt-4 max-w-md text-xs text-amber-400">
                        No repository selected — connect GitHub and pick a repo in Settings to enable code commits.
                      </p>
                    )}
                    
                    {isCoderMode && (
                      <div className="mt-10 grid grid-cols-2 gap-3 w-full max-w-lg">
                        <button onClick={() => setInput("Build a CRM system with Next.js and Supabase")} className="flex items-center gap-3 rounded-2xl border border-edge bg-panel/50 p-4 text-left transition hover:border-cyan/50 hover:bg-panel">
                          <Briefcase className="h-5 w-5 text-cyan" />
                          <span className="text-xs font-bold text-ink">CRM & Sales</span>
                        </button>
                        <button onClick={() => setInput("Create a booking app for a medical clinic")} className="flex items-center gap-3 rounded-2xl border border-edge bg-panel/50 p-4 text-left transition hover:border-cyan/50 hover:bg-panel">
                          <Database className="h-5 w-5 text-cyan" />
                          <span className="text-xs font-bold text-ink">Booking App</span>
                        </button>
                        <button onClick={() => setInput("Design a SaaS landing page with Tailwind CSS")} className="flex items-center gap-3 rounded-2xl border border-edge bg-panel/50 p-4 text-left transition hover:border-cyan/50 hover:bg-panel">
                          <Layout className="h-5 w-5 text-cyan" />
                          <span className="text-xs font-bold text-ink">SaaS Layout</span>
                        </button>
                        <button onClick={() => setInput("Implement a secure authentication flow")} className="flex items-center gap-3 rounded-2xl border border-edge bg-panel/50 p-4 text-left transition hover:border-cyan/50 hover:bg-panel">
                          <Zap className="h-5 w-5 text-cyan" />
                          <span className="text-xs font-bold text-ink">Auth Logic</span>
                        </button>
                      </div>
                    )}
                    {!isCoderMode && (
                      <div aria-label="Quick start prompts" className="mt-6 grid w-full max-w-xl grid-cols-2 gap-2 sm:mt-8 sm:gap-3">
                        <button type="button" onClick={() => setInput("Explain this topic clearly and summarize the key takeaways: ")} className="group flex min-h-16 items-center gap-2 rounded-2xl border border-edge bg-panel/60 p-3 text-left sm:min-h-20 sm:gap-3 sm:p-4 transition duration-200 hover:-translate-y-0.5 hover:border-cyan/50 hover:bg-panel hover:shadow-[0_8px_24px_rgba(0,229,255,0.07)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/70">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-cyan/20 bg-cyan/10 text-cyan sm:h-10 sm:w-10"><FileText className="h-5 w-5" /></span>
                          <span><span className="block text-sm font-bold text-ink">Summarize</span><span className="mt-0.5 hidden text-xs leading-relaxed text-ink-muted sm:block">Get the key points, clearly explained</span></span>
                        </button>
                        <button type="button" onClick={() => setInput("Help me write a clear, polished draft about: ")} className="group flex min-h-16 items-center gap-2 rounded-2xl border border-edge bg-panel/60 p-3 text-left sm:min-h-20 sm:gap-3 sm:p-4 transition duration-200 hover:-translate-y-0.5 hover:border-cyan/50 hover:bg-panel hover:shadow-[0_8px_24px_rgba(0,229,255,0.07)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/70">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-cyan/20 bg-cyan/10 text-cyan sm:h-10 sm:w-10"><PenTool className="h-5 w-5" /></span>
                          <span><span className="block text-sm font-bold text-ink">Write</span><span className="mt-0.5 hidden text-xs leading-relaxed text-ink-muted sm:block">Draft, rewrite, or polish your ideas</span></span>
                        </button>
                        <button type="button" onClick={() => setInput("Teach me this concept step by step with simple examples: ")} className="group flex min-h-16 items-center gap-2 rounded-2xl border border-edge bg-panel/60 p-3 text-left sm:min-h-20 sm:gap-3 sm:p-4 transition duration-200 hover:-translate-y-0.5 hover:border-cyan/50 hover:bg-panel hover:shadow-[0_8px_24px_rgba(0,229,255,0.07)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/70">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-cyan/20 bg-cyan/10 text-cyan sm:h-10 sm:w-10"><Brain className="h-5 w-5" /></span>
                          <span><span className="block text-sm font-bold text-ink">Learn</span><span className="mt-0.5 hidden text-xs leading-relaxed text-ink-muted sm:block">Understand a concept step by step</span></span>
                        </button>
                        <button type="button" onClick={() => setInput("Brainstorm creative ideas for: ")} className="group flex min-h-16 items-center gap-2 rounded-2xl border border-edge bg-panel/60 p-3 text-left sm:min-h-20 sm:gap-3 sm:p-4 transition duration-200 hover:-translate-y-0.5 hover:border-cyan/50 hover:bg-panel hover:shadow-[0_8px_24px_rgba(0,229,255,0.07)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/70">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-cyan/20 bg-cyan/10 text-cyan sm:h-10 sm:w-10"><Sparkles className="h-5 w-5" /></span>
                          <span><span className="block text-sm font-bold text-ink">Brainstorm</span><span className="mt-0.5 hidden text-xs leading-relaxed text-ink-muted sm:block">Explore ideas and creative directions</span></span>
                        </button>
                      </div>
                    )}
                    <p className="mt-5 hidden text-[11px] text-ink-faint sm:block">Quick tip: press <kbd className="rounded border border-edge bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">Ctrl / ⌘ K</kbd> to search chats.</p>
                  </div>
                ) : (
                  <div className="space-y-2 pb-12">
                    {messages.map((m, i) => {
                      const isLastAssistant = m.role === "assistant" && m === messages[messages.length - 1];
                      return (
                        <div key={m.id}>
                          <MessageBubble
                            message={m}
                            isLast={isLastAssistant}
                            onEdit={handleResend}
                            isStreaming={isLastAssistant && isStreaming}
                            onRegenerate={isLastAssistant ? handleRegenerate : undefined}
                            onRetry={isLastAssistant && !isStreaming ? handleRetryResponse : undefined}
                            onContinue={isLastAssistant && !isStreaming ? handleContinueResponse : undefined}
                            coderMode={githubIntegrationEnabled && (Boolean(selectedRepo) || m.modelId === "craft-v3")}
                            repoFullName={githubIntegrationEnabled ? selectedRepo : null}
                            sessionId={sessionId}
                            userId={user?.id}
                            onSupabaseApprove={handleSupabaseApprove}
                            onOpenIntegrations={() => setIntegrationsOpen(true)}
                            onSuggestionSelect={isLastAssistant && !isStreaming ? handleSuggestionSelect : undefined}
                          />

                        </div>
                      );
                    })}
                    {attachmentPreparation && (
                      <div
                        className={`mx-4 flex max-w-xl items-start gap-3 rounded-xl border px-3 py-2.5 text-sm ${
                          attachmentPreparation.state === "error"
                            ? "border-rose-400/40 bg-rose-500/10 text-rose-200"
                            : "border-cyan/30 bg-panel/85 text-ink shadow-[0_10px_24px_rgba(0,229,255,0.08)]"
                        }`}
                        role="status"
                      >
                        {attachmentPreparation.state === "preparing" ? (
                          <Loader2 className="mt-0.5 h-4 w-4 flex-none animate-spin text-cyan" />
                        ) : (
                          <FileText className="mt-0.5 h-4 w-4 flex-none" />
                        )}
                        <div className="min-w-0">
                          <p className="font-semibold">
                            {attachmentPreparation.state === "preparing" ? "Preparing attachment context" : "Attachment preparation failed"}
                          </p>
                          <p className="mt-0.5 truncate text-xs opacity-80" title={attachmentPreparation.names.join(", ")}>
                            {attachmentPreparation.state === "preparing"
                              ? attachmentPreparation.names.join(", ")
                              : attachmentPreparation.message}
                          </p>
                        </div>
                      </div>
                    )}
                    {(isRouting || (isStreaming && !lastMsgHasLiveActivity)) && <TypingIndicator modelId={activeModelLabel} />}
                  </div>
                )}
              </div>
              </div>
              {showJumpToLatest && messages.length > 0 && (
                <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-4">
                  <button
                    type="button"
                    onClick={jumpToLatest}
                    aria-label="Jump to latest message"
                    className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-edge/90 bg-panel/90 px-3.5 py-1.5 text-xs font-medium text-ink shadow-[0_8px_24px_rgba(0,0,0,0.22)] backdrop-blur-xl transition-all duration-200 hover:-translate-y-0.5 hover:border-cyan/50 hover:text-cyan focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60 motion-safe:animate-[kvx-jump-in_0.2s_ease-out]"
                  >
                    {isStreaming && (
                      <span className="relative flex h-2 w-2" aria-hidden="true">
                        <span className="absolute inline-flex h-full w-full rounded-full bg-cyan opacity-75 motion-safe:animate-ping motion-reduce:animate-none" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-cyan" />
                      </span>
                    )}
                    <span>{isStreaming ? "Streaming · Jump to latest" : "Jump to latest"}</span>
                    <ArrowDown className="h-3.5 w-3.5 text-cyan" />
                  </button>
                </div>
              )}
            </div>

            <div className="hidden sm:block"><AgentStatusLine streaming={isStreaming} events={timelineEvents} /></div>

            <ConnectionRecoveryBanner />

            <AgentTimeline
              streaming={isStreaming}
              actions={githubIntegrationEnabled ? activityActions : []}
              searching={activitySearching?.action ?? null}
              attachmentState={attachmentPreparation?.state ?? null}
              modelLabel={activeModelLabel}
              taskSummary={currentTaskSummary}
              actionEvents={timelineEvents}
              researchProgress={webResearchProgress}
            />

            <RealityDrawer
              streaming={isStreaming}
              actions={githubIntegrationEnabled ? activityActions : []}
              searching={activitySearching?.action ?? null}
              attachmentState={attachmentPreparation?.state ?? null}
              modelLabel={activeModelLabel}
              taskSummary={currentTaskSummary}
              actionEvents={timelineEvents}
              repoFullName={githubIntegrationEnabled ? selectedRepo : null}
              charsPerSecond={typingSpeed}
              researchProgress={webResearchProgress}
            />

            <LiveStatusBar
              actions={githubIntegrationEnabled ? activityActions : []}
              streaming={isStreaming}
              repoFullName={githubIntegrationEnabled ? selectedRepo : null}
              searching={activitySearching?.action ?? null}
              charsPerSecond={typingSpeed}
            />

            <ChatInput
              value={input}
              onChange={setInput}
              onSend={handleSend}
              disabled={isStreaming || attachmentPreparation?.state === "preparing"}
              onOpenSidebar={() => setSidebarOpen(true)}
              selectedModel={selectedModel}
              onSelectModel={setSelectedModel}
              unlockedTiers={getUnlockedTiers(user?.plan)}
              onAttach={handleAttach}
              attachedFiles={attachedFiles}
              onRemoveAttach={handleRemoveAttachment}
              isStreaming={isStreaming}
              onStop={handleStopGenerating}
              streamElapsedSeconds={streamElapsedSeconds}
              onSecretDetected={handleSecretDetected}
              onOpenLiveTalk={() => setNexoLiveOpen(true)}
              sessionId={sessionId}
              userId={user?.id}
              parallelAgentsEnabled={parallelAgentsEnabled}
              onToggleParallelAgents={() => setParallelAgentsEnabled((v) => !v)}
              isCoderMode={isCoderMode}
              quotaLockOverride={quotaLockOverride}
              coderSwitchNotice={coderSwitchNotice}
              onDismissCoderSwitchNotice={() => setCoderSwitchNotice(null)}
              onCoderQuotaExhausted={handleCoderQuotaExhausted}
            />
          </div>

          {/* Kyvorix Coder Side Panel */}
          {isCoderMode && (lastExtractedCode || (pendingApproval && pendingApproval.messageId === [...messages].reverse().find((message) => message.role === "assistant")?.id && pendingApproval.actions.some((action) => action.type !== "reading"))) && (
            <CoderSidePanel>
              {pendingApproval && pendingApproval.actions.filter((action) => action.type !== "reading").length > 1 ? (
                <ProjectFilesWorkspace actions={pendingApproval.actions} status={pendingApproval.status} />
              ) : lastExtractedCode ? (
                <NexoCoder
                  code={lastExtractedCode.code}
                  language={lastExtractedCode.lang}
                  fileName={lastExtractedCode.file}
                />
              ) : null}
            </CoderSidePanel>
          )}
        </div>
      </main>

      {nexoLiveOpen && (
        <NexoLivePanel
          onClose={() => setNexoLiveOpen(false)}
          onVoiceTurnComplete={handleNexoLiveTurnComplete}
        />
      )}
      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={handleAuthSuccess}
      />
      <AuthModal
        open={profileSetupOpen}
        profileOnly
        initialFullName={user?.fullName ?? ""}
        initialBirthday={user?.birthday ?? ""}
        onClose={() => setProfileSetupOpen(false)}
        onSuccess={handleAuthSuccess}
      />

      <SecretDetectedModal
        open={secretModalOpen}
        kind={pendingSecret?.kind ?? null}
        error={secretSaveError}
        signedIn={Boolean(user)}
        onCancel={cancelDetectedSecret}
        onConfirm={confirmDetectedSecret}
      />

      <IntegrationsPanel
        open={integrationsOpen}
        onClose={() => setIntegrationsOpen(false)}
        userId={user?.id}
        githubEnabled={githubIntegrationEnabled}
        onGithubEnabledChange={(enabled) => {
          setGithubIntegrationEnabled(enabled);
          window.localStorage.setItem("nexo_github_integration_enabled", String(enabled));
          if (!enabled) {
            setPendingApproval(null);
          }
        }}
      />

      <DevelopmentIntelligencePanel
        open={developmentIntelligenceOpen}
        onClose={() => setDevelopmentIntelligenceOpen(false)}
        userId={user?.id}
      />

      <ProfilePanel
        open={profileOpen}
        user={user}
        onClose={() => setProfileOpen(false)}
        onOpenSettings={() => { setProfileOpen(false); setSettingsOpen(true); }}
        onSignOut={handleSignOut}
      />
      <SettingsPanel
        open={settingsOpen}
        onClose={() => {
          setSettingsOpen(false);
          // A repo picked in Settings must take effect immediately; previously
          // the chat kept the stale selection until a full page reload.
          if (user) loadSelectedRepo(user.id);
        }}
        sessionId={sessionId}
        userId={user?.id}
        onSettingsChange={(settings) => {
          const savedModel = settings.default_model as NexoModelId;
          const publicMode = getPublicModel(savedModel);
          if (publicMode) setSelectedModel(publicMode.id);
        }}
        onClearHistory={handleClearHistory}
      />
    </div>
  );
            }
