"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { RotateCw, Wrench, X } from "lucide-react";
import { addPreviewError, buildPreviewDocument, FIX_PREVIEW_EVENT, PREVIEW_MESSAGE_SOURCE, previewFixPrompt } from "@/lib/appPreview";

/** Full-screen live preview of an app from a reply. */
export function AppPreview({ code, fileName, onClose }: { code: string; fileName: string; onClose: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [run, setRun] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  const page = useMemo(() => buildPreviewDocument(code), [code]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      // Only the preview frame itself may report errors.
      if (event.source !== frame.current?.contentWindow || event.data?.source !== PREVIEW_MESSAGE_SOURCE) return;
      setErrors((current) => addPreviewError(current, event.data.text));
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
    window.dispatchEvent(new CustomEvent(FIX_PREVIEW_EVENT, { detail: previewFixPrompt(fileName, errors) }));
    onClose();
  };
  const button = "inline-flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold text-ink-muted hover:bg-panel hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan";

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`Preview of ${fileName}`} className="fixed inset-0 z-[200] flex flex-col bg-void">
      <header className="flex items-center gap-2 border-b border-edge bg-panel-raised px-2 py-1.5">
        <button type="button" onClick={onClose} aria-label="Close preview" className={button}><X className="h-5 w-5" /></button>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink">{fileName}</span>
        <button type="button" onClick={() => { setErrors([]); setRun((n) => n + 1); }} aria-label="Restart preview" className={button}><RotateCw className="h-4 w-4" /></button>
      </header>
      <iframe key={run} ref={frame} title={`${fileName} preview`} srcDoc={page} sandbox="allow-scripts allow-forms allow-modals" className="min-h-0 w-full flex-1 border-0 bg-white" />
      {errors.length > 0 && (
        <div className="max-h-[35vh] shrink-0 overflow-auto border-t border-edge bg-panel-raised p-3">
          <ul className="space-y-1">
            {errors.map((error) => <li key={error} className="break-words font-mono text-[11px] leading-4 text-rose-200">{error}</li>)}
          </ul>
          <button type="button" onClick={fix} className="mt-2 inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-cyan text-sm font-bold text-void">
            <Wrench className="h-4 w-4" /> Fix these errors
          </button>
        </div>
      )}
    </div>,
    document.body,
  );
}
