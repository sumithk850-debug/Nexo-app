"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, Check, ChevronRight, Copy, Loader2, SkipForward, Square, Terminal, X } from "lucide-react";
import { commandView, stepOutput, stepState, type CommandStep, type CommandView, type StepState } from "@/lib/commandDetail";
import { authenticatedFetch } from "@/lib/authFetch";
import { redactSecrets } from "@/lib/redact";
import type { ProgressLanguage } from "@/lib/progressSteps";

const TEXT = {
  en: {
    request: "Request", description: "Description", response: "Response", copy: "Copy", copied: "Copied", close: "Close", command: "Command",
    waiting: "Waiting for output…", none: "No output.", trimmed: "The start of this output is no longer kept.",
    exit: "exit code", repo: "Repository",
    state: { passed: "Passed", failed: "Failed", skipped: "Skipped", running: "Running", stopped: "Stopped" },
  },
  si: {
    request: "Request (run කළ command)", description: "Description (විස්තරය)", response: "Response (ප්‍රතිඵලය)", copy: "Copy", copied: "Copy වුණා", close: "වසන්න", command: "Command",
    waiting: "Output එක එනකම් ඉන්නවා…", none: "Output එකක් නැහැ.", trimmed: "මේ output එකේ මුල් කොටස තවදුරටත් තබාගෙන නැහැ.",
    exit: "exit code", repo: "Repository",
    state: { passed: "සාර්ථකයි", failed: "අසාර්ථකයි", skipped: "මඟ හැරුණා", running: "Run වෙනවා", stopped: "නැවතුණා" },
  },
};

const DESCRIPTIONS: Record<string, { en: string; si: string }> = {
  "Clone repository": { en: "Downloads a copy of the repository.", si: "Repository එකේ පිටපතක් download කරනවා." },
  "Audit repository": { en: "Checks dependencies and the repository for problems.", si: "Dependencies සහ repository එකේ ගැටලු පරීක්ෂා කරනවා." },
  "Install dependencies": { en: "Installs the packages the project needs.", si: "Project එකට ඕන packages install කරනවා." },
  "Build project": { en: "Builds the project and shows whether it compiles.", si: "Project එක build කරලා compile වෙනවද බලනවා." },
  "Run lint checks": { en: "Checks the code style and common mistakes.", si: "Code එකේ style සහ සාමාන්‍ය වැරදි පරීක්ෂා කරනවා." },
  "Run tests": { en: "Runs the project's tests.", si: "Project එකේ tests run කරනවා." },
  "Inspect repository": { en: "Lists what is in the repository.", si: "Repository එකේ තියෙන දේ බලනවා." },
  "Inspect Git status": { en: "Shows which files have changed.", si: "වෙනස් වෙලා තියෙන files බලනවා." },
  "Check patch whitespace": { en: "Checks the changes for whitespace errors.", si: "වෙනස්කම්වල whitespace වැරදි බලනවා." },
  "Capture app screenshots": { en: "Starts the app and takes pictures of its pages.", si: "App එක start කරලා pages වල පින්තූර ගන්නවා." },
  "Live browser": { en: "Carries out your goal in a real browser.", si: "ඇත්ත browser එකක ඔයාගේ වැඩේ කරනවා." },
  "Run command": { en: "Runs the command you approved.", si: "ඔයා අනුමත කළ command එක run කරනවා." },
  "Prepare changes to push": { en: "Collects the changed files for the push.", si: "Push කරන්න වෙනස් වූ files එකතු කරනවා." },
  "Push confirmed changes": { en: "Commits and pushes the changes you approved.", si: "ඔයා අනුමත කළ වෙනස්කම් commit කරලා push කරනවා." },
};

function StateIcon({ state }: { state: StepState }) {
  if (state === "running") return <Loader2 className="h-4 w-4 shrink-0 text-cyan motion-safe:animate-spin" aria-hidden="true" />;
  if (state === "failed") return <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />;
  if (state === "skipped") return <SkipForward className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />;
  if (state === "stopped") return <Square className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />;
  return <Check className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />;
}

function CopyButton({ text, label, done }: { text: string; label: string; done: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => void navigator.clipboard.writeText(text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500); }, () => undefined)}
      className="inline-flex min-h-9 items-center gap-1 rounded-full px-3 text-xs text-ink-muted"
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{copied ? done : label}
    </button>
  );
}

function CommandSheet({ view, log, repository, active, lang, onClose }: { view: CommandView; log: string; repository: string; active: boolean; lang: ProgressLanguage; onClose: () => void }) {
  const ui = TEXT[lang];
  const { steps, state } = view;
  const results = steps.map((step) => ({ step, state: stepState(step, active), ...stepOutput(log, step) }));
  const many = results.length > 1;
  const request = redactSecrets(results.map((item) => item.request).join("\n"));
  const output = redactSecrets(results
    .filter((item) => item.output || (many && item.exitCode !== null))
    .map((item) => (many ? `── ${item.step.name}${item.exitCode !== null ? ` · ${ui.exit} ${item.exitCode}` : ""}\n${item.output}` : item.output))
    .join("\n\n"));
  const exitCode = many ? null : results[0].exitCode;
  const outputRef = useRef<HTMLPreElement>(null);
  const follow = useRef(true);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = previous; window.removeEventListener("keydown", onKey); };
  }, [onClose]);
  useEffect(() => {
    const node = outputRef.current;
    if (node && follow.current && state === "running") node.scrollTop = node.scrollHeight;
  }, [output, state]);

  const box = "whitespace-pre-wrap break-words rounded-2xl border border-edge bg-void p-3 font-mono text-[12px] leading-5 text-ink";
  const heading = "text-sm font-semibold text-ink";

  return createPortal(
    <div className="fixed inset-0 z-[90] flex flex-col justify-end bg-black/60" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={ui.command} data-command-sheet={state} onClick={(event) => event.stopPropagation()} className="flex max-h-[92dvh] min-w-0 flex-col rounded-t-3xl border border-edge bg-panel">
        <header className="flex shrink-0 items-center gap-2 px-3 py-2">
          <button type="button" onClick={onClose} aria-label={ui.close} className="inline-flex h-10 w-10 items-center justify-center rounded-full text-ink"><X className="h-5 w-5" /></button>
          <h2 className="min-w-0 flex-1 truncate text-base font-semibold text-ink">{ui.command}</h2>
          <span className="sr-only">{ui.state[state]}</span>
          <StateIcon state={state} />
        </header>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          <section>
            <div className="flex items-center justify-between"><h3 className={heading}>{ui.request}</h3><CopyButton text={request} label={ui.copy} done={ui.copied} /></div>
            <pre className={`${box} max-h-48 overflow-y-auto`}>{request}</pre>
          </section>
          <section>
            <h3 className={heading}>{ui.description}</h3>
            {results.map((item, index) => (
              <p key={`${index}-${item.step.name}`} className={`mt-1 break-words text-sm leading-6 ${item.state === "failed" ? "text-rose-300" : "text-ink-muted"}`}>
                {many ? <span className="font-semibold text-ink">{item.step.name} ({ui.state[item.state]}): </span> : null}
                {DESCRIPTIONS[item.step.name]?.[lang] ?? item.step.name}
              </p>
            ))}
            {repository && <p className="break-all text-xs text-ink-muted">{ui.repo}: {repository}</p>}
          </section>
          <section>
            <div className="flex items-center justify-between">
              <h3 className={heading}>{ui.response}{exitCode !== null ? <span className="ml-2 text-xs font-normal text-ink-muted">{ui.exit} {exitCode}</span> : null}</h3>
              {output && <CopyButton text={output} label={ui.copy} done={ui.copied} />}
            </div>
            {results.some((item) => item.trimmed) && <p className="mb-1 text-xs text-amber-400">{ui.trimmed}</p>}
            {output
              ? <pre ref={outputRef} onScroll={(event) => { const node = event.currentTarget; follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 60; }} className={`${box} max-h-[45dvh] overflow-y-auto`}>{output}</pre>
              : <p className="text-sm text-ink-muted">{state === "running" ? ui.waiting : ui.none}</p>}
          </section>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** One row per run, however many steps it has; touching it opens the request, description and response. */
export function CommandSteps({ jobId, steps, log, repository, active, lang }: { jobId: string; steps: CommandStep[]; log: string; repository: string; active: boolean; lang: ProgressLanguage }) {
  const [open, setOpen] = useState(false);
  const [loadedLog, setLoadedLog] = useState("");
  const [close] = useState(() => () => setOpen(false));
  const view = commandView(steps, active);
  // Lists of past jobs come without their output: it is fetched when the row is first opened.
  useEffect(() => {
    if (!open || log || loadedLog) return;
    let cancelled = false;
    void authenticatedFetch(`/api/command-execution?id=${jobId}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((payload) => { if (!cancelled && typeof payload?.job?.log_tail === "string") setLoadedLog(payload.job.log_tail); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [open, log, loadedLog, jobId]);
  if (!view) return null;
  const line = redactSecrets(stepOutput(log || loadedLog, view.current).request).split("\n")[0];
  const more = view.steps.length - 1;
  return (
    <div className="min-w-0" data-command-steps={view.steps.length}>
      <button type="button" onClick={() => setOpen(true)} className="flex min-h-11 w-full min-w-0 items-center gap-2 overflow-hidden rounded-full border border-edge bg-panel px-3 text-left" data-command-step={view.state}>
        <Terminal className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink">{line}</span>
        {more > 0 && <span className="shrink-0 text-[11px] text-ink-muted">+{more}</span>}
        <span className="sr-only">{TEXT[lang].state[view.state]}</span>
        <StateIcon state={view.state} />
        <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
      </button>
      {open && <CommandSheet view={view} log={log || loadedLog} repository={repository} active={active} lang={lang} onClose={close} />}
    </div>
  );
}
