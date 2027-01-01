"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type ComponentProps, useCallback, createContext, useContext, useMemo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { remarkKyvorixCallouts } from "@/lib/responseCallouts";
import { parseCards, parseSteps, parseToneHref, speakableRichBlocks } from "@/lib/richBlocks";
import { MetricCards, StepList } from "./RichBlocks";
import type { ChatMessage } from "@/lib/types";
import { getPublicModel } from "@/lib/models";
import { Signal } from "./Signal";
import { parseCraftSegments } from "@/lib/craftParser";
import { parseSupabaseTaskBlocks, stripSupabaseTaskBlocks, type SupabaseTask } from "@/lib/supabaseTaskParser";
import { parseSupabaseReadBlocks, stripSupabaseReadBlocks } from "@/lib/supabaseReadParser";
import { stripSupabaseReadToolBlocks } from "@/lib/supabaseToolParser";
import { parseVercelReadBlocks, stripVercelReadBlocks } from "@/lib/vercelReadParser";
import { stripVercelReadToolBlocks } from "@/lib/vercelToolParser";
import { parseClarificationBlocks, stripClarificationBlocks } from "@/lib/clarificationParser";
import { hasWikipediaSearchMarker, parseWikipediaSources, stripWikipediaChatMarkers } from "@/lib/wikipediaChatParser";
import { stripRawToolCallText } from "@/lib/toolTextGuard";
import { CraftStatusCard } from "./CraftStatusCard";
import { SupabaseTaskCard } from "./SupabaseTaskCard";
import { SupabaseReadCard } from "./SupabaseReadCard";
import { VercelReadCard } from "./VercelReadCard";
import { GitHubActionCard } from "./GitHubActionCard";
import { parseGitHubActionBlocks, stripGitHubActionBlocks } from "@/lib/githubActionParser";
import { parseTokenRequestBlocks, stripTokenRequestBlocks } from "@/lib/tokenRequestBlock";
import { SecretTokenCard } from "./SecretTokenCard";
import { parseConnectRequestBlocks, stripConnectRequestBlocks } from "@/lib/integrationConnectBlock";
import { IntegrationConnectCard } from "./IntegrationConnectCard";
import { SummaryCard } from "./SummaryCard";
import { InlineActivity } from "@/components/InlineActivity";
import { WebSearchCard } from "@/components/WebSearchCard";
import Prism from "prismjs";
import "prismjs/components/prism-javascript";
import "prismjs/components/prism-typescript";
import "prismjs/components/prism-jsx";
import "prismjs/components/prism-tsx";
import "prismjs/components/prism-css";
import "prismjs/components/prism-json";
import "prismjs/components/prism-python";
import "prismjs/components/prism-bash";
import "prismjs/components/prism-markdown";
import "prismjs/components/prism-yaml";
import "prismjs/components/prism-diff";
import "prismjs/components/prism-java";
import "prismjs/components/prism-c";
import "prismjs/components/prism-cpp";
import "prismjs/components/prism-go";
import "prismjs/components/prism-rust";
import "prismjs/components/prism-sql";
import "prismjs/components/prism-xml-doc";
import "prismjs/components/prism-toml";
import "prismjs/components/prism-ini";
import { Copy, Check, RotateCw, ThumbsUp, ThumbsDown, Pencil, CheckCheck, X, Loader2, Square, Play, Volume2, MoreHorizontal, ExternalLink, WrapText, FileText, Download } from "lucide-react";
import { SmartReplySuggestions } from "./SmartReplySuggestions";
import { ClarificationCard } from "./ClarificationCard";
import { authenticatedFetch } from "@/lib/authFetch";
import { WikipediaSourcesDrawer } from "./WikipediaSourcesDrawer";
import { codeFileName, isFileCard } from "@/lib/codeCard";
import { isPreviewableApp } from "@/lib/appPreview";
import { AppPreview } from "./AppPreview";
import { ProjectCard } from "./ProjectCard";
import { extractProjectFiles, isProject } from "@/lib/appProject";

/** True inside a reply shown as a project: its pages run from the project card, with their other files. */
const InProject = createContext(false);
import { ArtifactCard } from "./ArtifactCard";
import { MediaParagraph, SearchImage } from "./SearchMedia";
import { PresentationArtifactCard } from "./PresentationArtifactCard";

/**
 * Code block with prism.js syntax highlighting and a per-block copy button.
 */
function CodeBlock({
  className,
  meta,
  children,
}: {
  className?: string;
  meta?: string;
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const closePreview = useCallback(() => setPreviewing(false), []);
  const inProject = useContext(InProject);
  const code = String(children ?? "").replace(/\n$/, "");
  const [copied, setCopied] = useState(false);
  const [wrap, setWrap] = useState(false);
  const lang = (className ?? "")
    .replace("language-", "")
    .trim()
    .toLowerCase();
  const lineCount = code ? code.split("\n").length : 0;
  const grammar = lang && Prism.languages[lang] ? Prism.languages[lang] : Prism.languages.plaintext;
  const asFile = isFileCard(lineCount);
  const fileName = asFile ? codeFileName(code, lang, meta) : "";
  // A closed card is not highlighted: cheaper while a long file is still streaming.
  const highlighted = asFile && !open ? "" : Prism.highlight(code, grammar, lang || "plaintext");
  const download = () => {
    const url = URL.createObjectURL(new Blob([code + "\n"], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName.split("/").pop() || "code.txt";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="group/code my-2.5 overflow-hidden rounded-xl border border-edge/85 bg-void/80 shadow-[0_6px_20px_rgba(0,0,0,0.12)]">
      <div className={`flex items-center justify-between gap-2 bg-panel-raised/90 px-3 py-1.5 ${asFile && !open ? "" : "border-b border-edge/70"}`}>
        {asFile ? (
          <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            aria-expanded={open}
            className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60"
          >
            <FileText className="h-4 w-4 shrink-0 text-cyan" aria-hidden="true" />
            <span className="min-w-0">
              <span className="block truncate font-mono text-[12px] text-ink">{fileName}</span>
              <span className="block text-[10px] tabular-nums text-ink-faint">{lineCount} lines · {open ? "Hide" : "View"}</span>
            </span>
          </button>
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            <span className="h-2 w-2 shrink-0 rounded-full bg-cyan/80" aria-hidden="true" />
            <span className="truncate font-mono text-[10px] uppercase tracking-widest text-ink-muted">
              {lang || "code"}
            </span>
            {lineCount > 1 && (
              <span className="hidden text-[10px] tabular-nums text-ink-faint sm:inline">
                · {lineCount} lines
              </span>
            )}
          </div>
        )}
        <div className="flex shrink-0 items-center gap-1">
          {!inProject && isPreviewableApp(lang, code) && (
            <button
              type="button"
              onClick={() => setPreviewing(true)}
              className="inline-flex min-h-7 items-center gap-1 rounded-md bg-cyan/15 px-2 py-0.5 text-[11px] font-semibold text-cyan focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60"
            >
              <Play className="h-3 w-3" /> Preview
            </button>
          )}
          {asFile && (
            <button
              type="button"
              onClick={download}
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-ink-faint transition hover:bg-void hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60"
              aria-label={"Download " + fileName}
              title="Download"
            >
              <Download className="h-3 w-3" />
            </button>
          )}
          {(!asFile || open) && <button
            type="button"
            onClick={() => setWrap((prev) => !prev)}
            aria-pressed={wrap}
            className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60 ${
              wrap ? "bg-cyan/15 text-cyan" : "text-ink-faint hover:bg-void hover:text-ink"
            }`}
            aria-label={wrap ? "Disable line wrapping" : "Wrap long lines"}
            title={wrap ? "Unwrap lines" : "Wrap lines"}
          >
            <WrapText className="h-3 w-3" />
            <span className="hidden sm:inline">Wrap</span>
          </button>}
          <button
            key={copied ? "copied" : "copy"}
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(code);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              } catch {
                // clipboard access may be blocked — fail silently
              }
            }}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60 ${
              copied ? "bg-cyan/15 text-cyan" : "text-ink-faint hover:bg-void hover:text-ink"
            }`}
            aria-label="Copy code"
            title="Copy"
          >
            {copied ? (
              <Check className="h-3 w-3 text-cyan" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
        </div>
      </div>
      {(!asFile || open) && (
        <pre className={`m-0 p-3.5 text-[13px] leading-relaxed ${asFile ? "max-h-96 overflow-y-auto" : ""} ${wrap ? "whitespace-pre-wrap break-words" : "overflow-x-auto"}`}>
          <code dangerouslySetInnerHTML={{ __html: highlighted }} className="!bg-transparent !p-0 text-ink" />
        </pre>
      )}
      {previewing && <AppPreview code={code} fileName={fileName || "index.html"} onClose={closePreview} />}
    </div>
  );
}

const markdownComponents = {
  h1({ children }: { children?: React.ReactNode }) {
    return <h1 className="mb-3 mt-5 border-b border-edge/70 pb-2 text-xl font-bold tracking-tight text-ink first:mt-0">{children}</h1>;
  },
  h2({ children }: { children?: React.ReactNode }) {
    return <h2 className="mb-2 mt-4 text-lg font-bold tracking-tight text-ink">{children}</h2>;
  },
  h3({ children }: { children?: React.ReactNode }) {
    return <h3 className="mb-2 mt-3 text-base font-semibold text-ink">{children}</h3>;
  },
  blockquote({ children }: { children?: React.ReactNode }) {
    return <blockquote className="my-3 rounded-r-xl border-l-[3px] border-cyan/70 bg-panel/70 px-3.5 py-3 text-ink-muted shadow-sm [&>p:last-child]:mb-0">{children}</blockquote>;
  },
  strong({ children }: { children?: React.ReactNode }) {
    return <strong className="font-semibold text-ink">{children}</strong>;
  },
  em({ children }: { children?: React.ReactNode }) {
    return <em className="text-ink-muted">{children}</em>;
  },
  ul({ children }: { children?: React.ReactNode }) {
    return <ul className="my-2 list-disc space-y-1 pl-5 marker:text-cyan">{children}</ul>;
  },
  ol({ children }: { children?: React.ReactNode }) {
    return <ol className="my-2 list-decimal space-y-1 pl-5 marker:font-semibold marker:text-cyan">{children}</ol>;
  },
  li({ children }: { children?: React.ReactNode }) {
    return <li className="pl-0.5 leading-relaxed">{children}</li>;
  },
  a({ href, children }: ComponentProps<"a">) {
    const tone = parseToneHref(href);
    if (tone) return <span className={`kvx-tone-${tone.tone} ${tone.kind === "badge" ? "kvx-badge" : "kvx-tone-ink font-semibold"}`}>{children}</span>;
    const safeHref = typeof href === "string" && !/^(?:javascript|data|vbscript):/i.test(href.trim()) ? href : undefined;
    if (!safeHref) return <span>{children}</span>;
    const external = /^https?:\/\//i.test(safeHref);
    return <a href={safeHref} target={external ? "_blank" : undefined} rel={external ? "noopener noreferrer" : undefined} className="font-medium text-cyan underline decoration-cyan/40 underline-offset-2 transition hover:decoration-cyan">{children}</a>;
  },
  hr() {
    return <hr className="my-4 border-0 border-t border-edge/80" />;
  },
  pre(props: { children?: React.ReactNode; className?: string }) {
    const child = props.children;
    const codeNode = child as React.ReactElement<{ className?: string; children?: React.ReactNode; node?: { data?: { meta?: string } } }> | undefined;
    const language = codeNode?.props?.className;
    if (language === "language-kvx-cards" || language === "language-kvx-steps") {
      const source = String(codeNode?.props?.children ?? "");
      if (language === "language-kvx-cards") {
        const cards = parseCards(source);
        if (cards.length > 0) return <MetricCards cards={cards} />;
      } else {
        const steps = parseSteps(source);
        if (steps.length > 0) return <StepList steps={steps} />;
      }
    }
    return (
      <CodeBlock className={codeNode?.props?.className} meta={codeNode?.props?.node?.data?.meta}>{codeNode?.props?.children}</CodeBlock>
    );
  },
  table({ children }: { children?: React.ReactNode }) {
    return (
      <div className="my-3 max-w-full overflow-x-auto rounded-xl border border-edge/80 bg-panel/45 shadow-[0_8px_24px_rgba(0,0,0,0.12)]">
        <table className="min-w-[34rem] w-full border-separate border-spacing-0 text-left text-[12px] leading-5">
          {children}
        </table>
      </div>
    );
  },
  thead({ children }: { children?: React.ReactNode }) {
    return <thead className="bg-cyan/10 text-[10px] uppercase tracking-[0.08em] text-cyan">{children}</thead>;
  },
  th({ children }: { children?: React.ReactNode }) {
    return <th className="px-3 py-2.5 font-bold first:rounded-tl-xl last:rounded-tr-xl">{children}</th>;
  },
  tbody({ children }: { children?: React.ReactNode }) {
    return <tbody className="divide-y divide-edge/70">{children}</tbody>;
  },
  tr({ children }: { children?: React.ReactNode }) {
    return <tr className="align-top odd:bg-void/15">{children}</tr>;
  },
  td({ children }: { children?: React.ReactNode }) {
    return <td className="max-w-[18rem] break-words px-3 py-2.5 text-ink-muted">{children}</td>;
  },
  p({ children }: { children?: React.ReactNode }) {
    return MediaParagraph({ children }) ?? <p>{children}</p>;
  },
  img({ src, alt, title }: ComponentProps<"img">) {
    if (typeof src !== "string" || !src) return null;
    // Pictures from the web get the search layout; pictures KYVORIX made itself are stored differently.
    if (/^https:\/\//i.test(src) && alt !== "Kyvorix generated image") return <SearchImage src={src} alt={alt || ""} source={title} />;
    return <img src={src} alt={alt || "Kyvorix generated image"} loading="lazy" className="my-3 max-h-[min(72vh,720px)] w-auto max-w-full rounded-2xl border border-edge object-contain shadow-[0_16px_45px_rgba(0,0,0,0.22)]" />;
  },
};

function normalizeMarkdownForDisplay(content: string) {
  const withoutSupabaseCards = stripGitHubActionBlocks(stripVercelReadToolBlocks(stripVercelReadBlocks(stripSupabaseReadToolBlocks(stripSupabaseReadBlocks(stripSupabaseTaskBlocks(content))))));
  return withoutSupabaseCards
    .split(/(```[\s\S]*?```)/g)
    .map((part) => (part.startsWith("```") ? part : part.replace(/<br\s*\/?>/gi, "  \n")))
    .join("");
}

function toSpeakableText(content: string) {
  return speakableRichBlocks(stripGitHubActionBlocks(stripVercelReadToolBlocks(stripVercelReadBlocks(stripSupabaseReadToolBlocks(stripSupabaseReadBlocks(content))))))
    .replace(/```[\s\S]*?```/g, " Code block omitted. ")
    .replace(/!?(\[[^\]]*\])\([^)]*\)/g, "$1")
    .replace(/[#>*_`~]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Each of these lines is already shown as its own failed-read card, so it is not repeated as prose. */
function stripUnverifiedReadLines(content: string): string {
  return content
    .replace(/^Repository read not verified for [^\n]*No file findings are shown for it\.[ \t]*$/gim, "")
    .replace(/^\[\s*reading\s+file\s*\][ \t]*[^\n]*$/gim, "");
}

export function MessageBubble({
  message,
  onEdit,
  onRegenerate,
  onRetry,
  onContinue,
  isLast,
  coderMode = false,
  repoFullName,
  isStreaming = false,
  sessionId,
  userId,
  onSupabaseApprove,
  onSuggestionSelect,
  onOpenIntegrations,
}: {
  message: ChatMessage;
  onEdit?: (messageId: string, newContent: string) => void;
  onRegenerate?: () => void;
  onRetry?: (messageId: string) => void;
  onContinue?: (messageId: string) => void;
  isLast?: boolean;
  coderMode?: boolean;
  repoFullName?: string | null;
  isStreaming?: boolean;
  sessionId?: string;
  userId?: string;
  onSupabaseApprove?: (task: SupabaseTask) => Promise<{ ok: boolean; message?: string }>;
  onSuggestionSelect?: (suggestion: string) => void;
  onOpenIntegrations?: () => void;
}) {
  const isUser = message.role === "user";
  const projectFiles = useMemo(() => (isUser || isStreaming ? [] : extractProjectFiles(message.content)), [isUser, isStreaming, message.content]);
  const project = isProject(projectFiles);
  const model = message.modelId ? getPublicModel(message.modelId) : undefined;
  const attachments = message.imageAttachments ?? (message.imageAttachment ? [message.imageAttachment] : []);
  const [copied, setCopied] = useState(false);
  const [quotaNow, setQuotaNow] = useState(() => Date.now());
  const quotaResetAtMs = message.generationState === "quota_paused" && message.quotaPause?.resetAt
    ? Date.parse(message.quotaPause.resetAt)
    : NaN;
  const quotaIsReady = message.generationState === "quota_paused"
    ? (!Number.isFinite(quotaResetAtMs) || quotaNow >= quotaResetAtMs)
    : false;
  useEffect(() => {
    if (message.generationState !== "quota_paused" || !Number.isFinite(quotaResetAtMs)) return;
    const remainingMs = quotaResetAtMs - Date.now();
    if (remainingMs <= 0) {
      setQuotaNow(Date.now());
      return;
    }
    const timer = window.setTimeout(() => setQuotaNow(Date.now()), Math.min(remainingMs + 500, 2_147_000_000));
    return () => window.clearTimeout(timer);
  }, [message.generationState, quotaResetAtMs]);
  const [feedback, setFeedback] = useState<"up" | "down" | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const actionsMenuRef = useRef<HTMLDivElement>(null);
  const supabaseTasks = parseSupabaseTaskBlocks(message.content);
  const supabaseReadCards = parseSupabaseReadBlocks(message.content);
  const vercelReadCards = parseVercelReadBlocks(message.content);
  const githubActionCards = parseGitHubActionBlocks(message.content);
  const tokenRequestCards = isUser ? [] : parseTokenRequestBlocks(message.content);
  const connectRequestCards = isUser ? [] : parseConnectRequestBlocks(message.content);
  const unverifiedGithubReads = isUser ? [] : Array.from(
    message.content.matchAll(/Repository read not verified for `?([^.`\n]+)`?\. No file findings are shown for it\./gi)
  ).map((match, index) => ({
    id: `github-read-unverified-${message.id}-${index}`,
    operation: "read_file" as const,
    state: "error" as const,
    target: match[1].trim(),
    summary: "The app did not verify a successful repository read. No file contents or findings are being claimed.",
  }));
  // A repository read that already has its live tool card is not shown a second time as an activity card.
  const toolCardOperations = new Set((message.actionEvents ?? []).map((event) => event.operation));
  const duplicatesToolCard = (operation: "read_file" | "list_files") =>
    toolCardOperations.has(operation === "read_file" ? "github_read_file" : "github_list_files");
  const visibleGithubActions = [
    ...githubActionCards.filter((activity) => !duplicatesToolCard(activity.operation)),
    ...unverifiedGithubReads.filter((fallback) => !duplicatesToolCard("read_file") && !githubActionCards.some((activity) => activity.operation === "read_file" && activity.target === fallback.target)),
  ];
  const clarificationCards = isUser ? [] : parseClarificationBlocks(message.content);
  const wikipediaSearching = !isUser && isStreaming && hasWikipediaSearchMarker(message.content);
  const wikipediaSources = isUser ? [] : parseWikipediaSources(message.content);
  const displayContent = stripRawToolCallText(stripUnverifiedReadLines(stripWikipediaChatMarkers(stripClarificationBlocks(stripConnectRequestBlocks(stripTokenRequestBlocks(stripGitHubActionBlocks(stripVercelReadBlocks(stripSupabaseReadBlocks(message.content)))))))), { streaming: isStreaming });

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined") window.speechSynthesis?.cancel();
    };
  }, []);

  useEffect(() => {
    if (!actionsOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (actionsMenuRef.current && !actionsMenuRef.current.contains(event.target as Node)) {
        setActionsOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setActionsOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [actionsOpen]);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard access may be blocked — fail silently
    }
  }

  async function handleFeedback(value: "up" | "down") {
    setFeedback((prev) => (prev === value ? null : value));
    if (!sessionId) return;
    try {
      await authenticatedFetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messageId: message.id,
          modelId: message.modelId || "unknown",
          rating: value,
        }),
      });
    } catch (err) {
      console.error("Failed to save feedback:", err);
    }
  }

  function startEdit() {
    setDraft(message.content);
    setEditing(true);
  }

  function cancelEdit() {
    setEditing(false);
    setDraft(message.content);
  }

  function submitEdit() {
    const value = draft.trim();
    if (!value || value === message.content) {
      setEditing(false);
      return;
    }
    setEditing(false);
    setDraft(value);
    onEdit?.(message.id, value);
  }

  function handleReadAloud() {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
      return;
    }
    const spokenText = toSpeakableText(message.content);
    if (!spokenText) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(spokenText);
    utterance.rate = 0.96;
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);
    setIsSpeaking(true);
    window.speechSynthesis.speak(utterance);
  }

  if (isUser) {
    if (editing) {
      return (
        <div className="flex justify-end px-4 py-2">
          <div className="flex w-full max-w-[85%] flex-col gap-2 md:max-w-[70%]">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              autoFocus
              rows={Math.min(8, Math.max(2, Math.ceil(draft.length / 60)))}
              className="w-full rounded-2xl bg-panel px-4 py-3 text-sm text-ink outline-none ring-1 ring-edge focus:ring-2 focus:ring-cyan/50"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submitEdit();
                }
                if (e.key === "Escape") cancelEdit();
              }}
            />
            <div className="flex items-center justify-end gap-1.5 pr-1">
              <button
                onClick={cancelEdit}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-ink-muted transition hover:bg-panel hover:text-ink"
                aria-label="Cancel edit"
              >
                <X className="h-3.5 w-3.5" /> Cancel
              </button>
              <button
                onClick={submitEdit}
                className="flex items-center gap-1 rounded-md bg-cyan px-2 py-1 text-xs text-void transition hover:bg-cyan-dim"
                aria-label="Send edit"
              >
                <CheckCheck className="h-3.5 w-3.5" /> Resend
              </button>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="group flex justify-end px-4 py-2 motion-safe:animate-[kvx-msg-in_0.22s_ease-out]">
        <div className="relative max-w-[85%] rounded-2xl rounded-br-md border border-white/10 bg-indigo/90 px-4 py-3 text-sm text-white shadow-[0_8px_24px_rgba(0,0,0,0.12)] md:max-w-[70%]">
          {attachments.length > 0 && (
            <div className={`grid gap-2 ${attachments.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
              {attachments.map((attachment, index) => (
                <Image key={`${attachment.name}-${index}`} src={attachment.dataUrl} alt={`Attachment: ${attachment.name}`} width={320} height={240} unoptimized className="max-h-56 w-full rounded-xl border border-white/20 object-contain shadow-sm" />
              ))}
            </div>
          )}
          {message.content && (
            <div className={`${attachments.length > 0 ? "mt-2" : ""} whitespace-pre-wrap break-words`}>
              {message.content}
            </div>
          )}
          {!isStreaming && (
            <button
              onClick={startEdit}
              className="absolute -left-8 top-1/2 flex -translate-y-1/2 items-center rounded-md p-1.5 text-ink-faint opacity-100 transition hover:bg-panel hover:text-ink sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
              aria-label="Edit message"
              title="Edit & resend"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="group flex gap-3 px-4 py-3 motion-safe:animate-[kvx-msg-in_0.24s_ease-out]">
      <div className="mt-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full border border-edge bg-panel">
        <Signal size="sm" />
      </div>
      <div className="min-w-0 max-w-[85%] md:max-w-[75%]">
        {(message.modelLabel || model) && (
          <p className="mb-1 font-mono text-[10px] uppercase tracking-widest text-cyan">
            {message.modelLabel || model?.name}
          </p>
        )}
        <InlineActivity progress={message.progress} actionEvents={message.actionEvents} streaming={isStreaming} sessionId={sessionId} />
        {message.webResearch && <WebSearchCard research={message.webResearch} />}
        {/* Repository operation markers and file bodies belong exclusively in
            the activity panel above the composer. Only normal prose/report
            segments remain in the transcript. */}
        {wikipediaSearching && (
          <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-sky-400/20 bg-sky-400/10 px-3 py-1.5 text-xs text-sky-200 shadow-sm">
            <Loader2 className="h-3 w-3 animate-spin text-sky-300" aria-hidden="true" />
            <span className="font-medium">Searching Wikipedia…</span>
          </div>
        )}
        <InProject.Provider value={project}>
        {coderMode ? (
          <div className="space-y-2">
            {supabaseReadCards.map((card) => <SupabaseReadCard key={card.id} card={card} />)}
            {vercelReadCards.map((card) => <VercelReadCard key={card.id} card={card} />)}
            {visibleGithubActions.map((activity) => <GitHubActionCard key={activity.id} activity={activity} />)}
            {tokenRequestCards.map((request) => <SecretTokenCard key={request.repository} request={request} />)}
            {connectRequestCards.map((request) => (
              <IntegrationConnectCard
                key={`${request.integration}-${request.state}`}
                request={request}
                userId={userId}
                onOpenIntegrations={onOpenIntegrations}
              />
            ))}
            {clarificationCards.map((card) => (
              <ClarificationCard
                key={card.id}
                card={card}
                onSelect={(selectedId, customText) => {
                  const selected = card.options.find((option) => option.id === selectedId)?.label;
                  onSuggestionSelect?.(customText || selected || selectedId);
                }}
              />
            ))}
            {parseCraftSegments(displayContent).map((seg, i) =>
              seg.kind === "text" ? (
                seg.text.trim() ? (
                  <div key={i} className="prose-kyvorix text-sm text-ink">
                    <ReactMarkdown remarkPlugins={[remarkGfm, remarkKyvorixCallouts]} components={markdownComponents}>
                      {normalizeMarkdownForDisplay(seg.text)}
                    </ReactMarkdown>
                  </div>
                ) : null
              ) : seg.kind === "summary" ? (
                <SummaryCard
                  key={i}
                  summary={seg.summary}
                  streaming={isStreaming && seg.streaming}
                />
              ) : seg.kind === "searching" ? (
                <div
                  key={i}
                  className="flex items-center gap-2 rounded-full border border-edge bg-panel px-3 py-1.5 text-xs text-ink"
                >
                  {isStreaming && seg.streaming ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin text-violet-400" />
                      <span className="font-semibold text-violet-400">Searching</span>
                      {seg.action.queries.length > 0 && (
                        <span className="max-w-[40ch] truncate text-ink-faint" title={seg.action.queries.join(", ")}>
                          {seg.action.queries.join(", ")}
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <Check className="h-3 w-3 text-green-400" />
                      <span className="font-semibold text-ink-muted">Searched</span>
                      {seg.action.queries.length > 0 && (
                        <span className="max-w-[40ch] truncate text-ink-faint" title={seg.action.queries.join(", ")}>
                          {seg.action.queries.join(", ")}
                        </span>
                      )}
                    </>
                  )}
                </div>
              ) : (
                <CraftStatusCard
                  key={i}
                  action={seg.action}
                  streaming={isStreaming && seg.streaming}
                  repoFullName={repoFullName}
                />
              )
            )}
            {supabaseTasks.map((task) => (
              <SupabaseTaskCard
                key={task.id}
                task={task}
                streaming={isStreaming}
                userId={userId}
                onApprove={onSupabaseApprove}
              />
            ))}
          </div>
        ) : (
          <div className="prose-kyvorix min-w-0 text-sm text-ink">
            {supabaseReadCards.map((card) => <SupabaseReadCard key={card.id} card={card} />)}
            {vercelReadCards.map((card) => <VercelReadCard key={card.id} card={card} />)}
            {visibleGithubActions.map((activity) => <GitHubActionCard key={activity.id} activity={activity} />)}
            {tokenRequestCards.map((request) => <SecretTokenCard key={request.repository} request={request} />)}
            {connectRequestCards.map((request) => (
              <IntegrationConnectCard
                key={`${request.integration}-${request.state}`}
                request={request}
                userId={userId}
                onOpenIntegrations={onOpenIntegrations}
              />
            ))}
            {clarificationCards.map((card) => (
              <ClarificationCard
                key={card.id}
                card={card}
                onSelect={(selectedId, customText) => {
                  const selected = card.options.find((option) => option.id === selectedId)?.label;
                  onSuggestionSelect?.(customText || selected || selectedId);
                }}
              />
            ))}
            <ReactMarkdown remarkPlugins={[remarkGfm, remarkKyvorixCallouts]} components={markdownComponents}>
              {normalizeMarkdownForDisplay(displayContent)}
            </ReactMarkdown>
            {supabaseTasks.map((task) => (
              <SupabaseTaskCard
                key={task.id}
                task={task}
                streaming={isStreaming}
                userId={userId}
                onApprove={onSupabaseApprove}
              />
            ))}
          </div>
        )}
        {project && <ProjectCard files={projectFiles} />}
        </InProject.Provider>

        {message.artifact && (message.artifact.type === "presentation" ? <PresentationArtifactCard artifact={message.artifact} /> : <ArtifactCard artifact={message.artifact} />)}

        {!isStreaming && wikipediaSources.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5" aria-label="Wikipedia sources">
            <WikipediaSourcesDrawer sources={wikipediaSources} />
          </div>
        )}

        {!isStreaming && message.content && (
          <div className={`relative mt-2.5 inline-flex items-center gap-0.5 rounded-xl border border-edge/60 bg-panel/65 px-1 py-0.5 backdrop-blur-sm transition-opacity duration-200 ${isLast || actionsOpen || copied || isSpeaking || feedback !== null ? "opacity-100" : "opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100"}`}>
            <button
              onClick={handleReadAloud}
              className={`flex items-center gap-1 rounded-md p-1.5 transition hover:bg-panel ${isSpeaking ? "text-rose-400" : "text-ink-faint hover:text-ink"}`}
              aria-label={isSpeaking ? "Stop reading response" : "Read response aloud"}
              title={isSpeaking ? "Stop reading" : "Read aloud"}
            >
              {isSpeaking ? <Square className="h-3.5 w-3.5 fill-current" /> : <Volume2 className="h-3.5 w-3.5" />}
            </button>
            <button
              onClick={handleCopy}
              className="flex items-center gap-1 rounded-md p-1.5 text-ink-faint transition hover:bg-panel hover:text-ink"
              aria-label="Copy response"
              title="Copy"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-cyan" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>

            {isLast && onRegenerate && (
              <button
                onClick={onRegenerate}
                className="flex items-center gap-1 rounded-md p-1.5 text-ink-faint transition hover:bg-panel hover:text-ink"
                aria-label="Regenerate response"
                title="Regenerate"
              >
                <RotateCw className="h-3.5 w-3.5" />
              </button>
            )}

            <button
              onClick={() => handleFeedback("up")}
              className={`flex items-center gap-1 rounded-md p-1.5 transition hover:bg-panel ${
                feedback === "up" ? "text-cyan" : "text-ink-faint hover:text-ink"
              }`}
              aria-label="Like response"
              title="Like"
            >
              <ThumbsUp className="h-3.5 w-3.5" />
            </button>

            <div className="relative" ref={actionsMenuRef}>
              <button
                onClick={() => setActionsOpen((value) => !value)}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-faint transition hover:bg-void/70 hover:text-ink"
                aria-label="More message actions"
                aria-expanded={actionsOpen}
                title="More actions"
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
              {actionsOpen && (
                <div className="absolute bottom-10 left-0 z-50 min-w-44 overflow-hidden rounded-xl border border-edge bg-panel/95 p-1.5 shadow-2xl backdrop-blur-xl">
                  <button onClick={() => { handleCopy(); setActionsOpen(false); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs text-ink-muted hover:bg-void hover:text-ink"><Copy className="h-3.5 w-3.5" /> Copy response</button>
                  <button onClick={() => { handleReadAloud(); setActionsOpen(false); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs text-ink-muted hover:bg-void hover:text-ink"><Volume2 className="h-3.5 w-3.5" /> Read aloud</button>
                  {isLast && onRegenerate && <button onClick={() => { onRegenerate(); setActionsOpen(false); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs text-ink-muted hover:bg-void hover:text-ink"><RotateCw className="h-3.5 w-3.5" /> Regenerate</button>}
                  {wikipediaSources.length > 0 && <button onClick={() => setActionsOpen(false)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs text-ink-muted hover:bg-void hover:text-ink"><ExternalLink className="h-3.5 w-3.5" /> Sources available above</button>}
                </div>
              )}
            </div>

            <button
              onClick={() => handleFeedback("down")}
              className={`flex items-center gap-1 rounded-md p-1.5 transition hover:bg-panel ${
                feedback === "down" ? "text-cyan" : "text-ink-faint hover:text-ink"
              }`}
              aria-label="Dislike response"
              title="Dislike"
            >
              <ThumbsDown className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {isLast && message.generationState && !isStreaming && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {message.generationState === "quota_paused" ? (
              <>
                <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-bold ${
                  quotaIsReady
                    ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300"
                    : "border-amber-400/30 bg-amber-400/10 text-amber-300"
                }`}>
                  <Square className="h-2.5 w-2.5 fill-current" />
                  {quotaIsReady ? "Limit reset · Ready to continue" : "Checkpoint saved · Limit reached"}
                </span>
                {onContinue && (
                  <button
                    onClick={() => onContinue(message.id)}
                    className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[10px] font-bold transition ${
                      quotaIsReady
                        ? "bg-cyan text-void hover:brightness-110"
                        : "border border-edge bg-panel text-ink-muted hover:border-cyan/40 hover:text-cyan"
                    }`}
                    aria-label="Continue from saved checkpoint"
                  >
                    <Play className="h-3 w-3 fill-current" /> {quotaIsReady ? "Continue" : "Check & Continue"}
                  </button>
                )}
              </>
            ) : (
              <>
                <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[10px] font-bold ${message.generationState === "stopped" ? "border-amber-400/30 bg-amber-400/10 text-amber-300" : "border-rose-400/30 bg-rose-400/10 text-rose-300"}`}>
                  <Square className="h-2.5 w-2.5 fill-current" />
                  {message.generationState === "stopped" ? "Stopped" : "Connection interrupted"}
                </span>
                {onRetry && (
                  <button onClick={() => onRetry(message.id)} className="inline-flex items-center gap-1 rounded-full border border-edge bg-panel px-2 py-1 text-[10px] font-bold text-ink-muted transition hover:border-cyan/40 hover:text-cyan" aria-label="Retry response">
                    <RotateCw className="h-3 w-3" /> Retry
                  </button>
                )}
                {message.generationState === "stopped" && onContinue && (
                  <button onClick={() => onContinue(message.id)} className="inline-flex items-center gap-1 rounded-full border border-edge bg-panel px-2 py-1 text-[10px] font-bold text-ink-muted transition hover:border-cyan/40 hover:text-cyan" aria-label="Continue response">
                    <Play className="h-3 w-3 fill-current" /> Continue
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {/* Smart Reply Suggestions — only on the last non-streaming assistant message */}
        {isLast && message.role === "assistant" && message.content && !isStreaming && onSuggestionSelect && (
          <SmartReplySuggestions
            lastMessageContent={message.content}
            onSelect={onSuggestionSelect}
            disabled={isStreaming}
          />
        )}
      </div>
    </div>
  );
}
