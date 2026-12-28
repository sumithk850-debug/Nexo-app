"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FlaskConical, Loader2, RotateCw, Wrench, X } from "lucide-react";
import { addPreviewError, addPreviewLog, buildPreviewDocument, FIX_PREVIEW_EVENT, PREVIEW_MESSAGE_SOURCE, previewFixPrompt, summarizeChecks, type CheckReport } from "@/lib/appPreview";
import { AppCheck } from "./AppCheck";
import { SaveProject } from "./SaveProject";
import type { ProjectFile } from "@/lib/appProject";

/** Full-screen live preview of an app from a reply. */
export function AppPreview({ code, fileName, files, onClose }: { code: string; fileName: string; files?: ProjectFile[]; onClose: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [run, setRun] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  const [logs, setLogs] = useState<string[]>([]);
  const [checking, setChecking] = useState(false);
  const [reports, setReports] = useState<CheckReport[] | null>(null);
  const finishCheck = useCallback((result: CheckReport[]) => { setReports(result); setChecking(false); }, []);
  const found = reports ? summarizeChecks(reports) : [];
  const problems = [...new Set([...errors, ...found])];
  const page = useMemo(() => buildPreviewDocument(code), [code]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      // Only the preview frame itself may report errors.
      if (event.source !== frame.current?.contentWindow || event.data?.source !== PREVIEW_MESSAGE_SOURCE) return;
      if (event.data.kind === "log") setLogs((current) => addPreviewLog(current, event.data.text));
      else if (!event.data.kind) setErrors((current) => addPreviewError(current, event.data.text));
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("message", onMessage);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const fix = () => {
    window.dispatchEvent(new CustomEvent(FIX_PREVIEW_EVENT, { detail: previewFixPrompt(fileName, problems) }));
    onClose();
  };
  const button = "inline-flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold text-ink-muted hover:bg-panel hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan";

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`Preview of ${fileName}`} className="fixed inset-0 z-[200] flex flex-col bg-void">
      <header className="relative flex items-center gap-2 border-b border-edge bg-panel-raised px-2 py-1.5">
        <button type="button" onClick={onClose} aria-label="Close preview" className={button}><X className="h-5 w-5" /></button>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink">{fileName}</span>
        <SaveProject files={files ?? [{ path: "index.html", content: code }]} onExport={onClose} />
        <button type="button" onClick={() => { setReports(null); setChecking(true); }} disabled={checking} className={`${button} px-2`}>
          {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <FlaskConical className="h-4 w-4" />} Test
        </button>
        <button type="button" onClick={() => { setLogs([]); setReports(null); setErrors([]); setRun((n) => n + 1); }} aria-label="Restart preview" className={button}><RotateCw className="h-4 w-4" /></button>
      </header>
      <iframe key={run} ref={frame} title={`${fileName} preview`} srcDoc={page} sandbox="allow-scripts allow-forms allow-modals" className="min-h-0 w-full flex-1 border-0 bg-white" />
      {(problems.length > 0 || reports || logs.length > 0) && (
        <div className="max-h-[35vh] shrink-0 overflow-auto border-t border-edge bg-panel-raised p-3" aria-live="polite">
          {reports && (
            <p className="mb-1 text-xs font-semibold text-ink">
              {problems.length === 0 ? "No problems found" : `${problems.length} problem(s)`} · {reports.map((r) => `${r.width}px`).join(" and ")} · {Math.max(0, ...reports.map((r) => r.tapped))} buttons tried
            </p>
          )}
          <ul className="space-y-1">
            {problems.map((problem) => <li key={problem} className="break-words font-mono text-[11px] leading-4 text-rose-200">{problem}</li>)}
          </ul>
          {logs.length > 0 && (
            <details className="mt-1">
              <summary className="cursor-pointer py-1 text-[11px] text-ink-muted">Console ({logs.length})</summary>
              {logs.map((log, index) => <p key={index} className="break-words font-mono text-[11px] leading-4 text-ink-faint">{log}</p>)}
            </details>
          )}
          {problems.length > 0 && (
            <button type="button" onClick={fix} className="mt-2 inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-cyan text-sm font-bold text-void">
              <Wrench className="h-4 w-4" /> Fix these problems
            </button>
          )}
        </div>
      )}
      {checking && <AppCheck page={page} onDone={finishCheck} />}
    </div>,
    document.body,
  );
}
