"use client";

import { useEffect, useRef } from "react";
import { addPreviewError, CHECK_MESSAGE_SOURCE, CHECK_WIDTHS, PREVIEW_MESSAGE_SOURCE, type CheckReport } from "@/lib/appPreview";

const SETTLE_MS = 900;
const TIMEOUT_MS = 8_000;

/** Runs the app in unseen frames at phone and desktop width, taps its buttons and collects what goes wrong. */
export function AppCheck({ page, onDone }: { page: string; onDone: (reports: CheckReport[]) => void }) {
  const frames = useRef<Array<HTMLIFrameElement | null>>([]);

  useEffect(() => {
    const reports: CheckReport[] = CHECK_WIDTHS.map((width) => ({ width, errors: [], problems: [], tapped: 0 }));
    const answered = new Set<number>();
    const timers: number[] = [];
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      reports.forEach((report, index) => {
        if (!answered.has(index)) report.problems.push("The page did not respond to the test (it may be stuck in a loop or reloading)");
      });
      onDone(reports);
    };
    const onMessage = (event: MessageEvent) => {
      const index = frames.current.findIndex((frame) => frame?.contentWindow === event.source);
      if (index < 0 || event.data?.source !== PREVIEW_MESSAGE_SOURCE) return;
      if (event.data.kind === "report") {
        reports[index].problems = Array.isArray(event.data.problems) ? event.data.problems.slice(0, 10).map(String) : [];
        reports[index].tapped = Number(event.data.tapped) || 0;
        answered.add(index);
        if (answered.size === reports.length) finish();
      } else if (!event.data.kind) {
        reports[index].errors = addPreviewError(reports[index].errors, event.data.text);
      }
    };
    window.addEventListener("message", onMessage);
    frames.current.forEach((frame) => {
      frame?.addEventListener("load", () => {
        timers.push(window.setTimeout(() => frame.contentWindow?.postMessage({ source: CHECK_MESSAGE_SOURCE }, "*"), SETTLE_MS));
      }, { once: true });
      // Set after the listener, so a fast load cannot be missed.
      if (frame) frame.srcdoc = page;
    });
    timers.push(window.setTimeout(finish, TIMEOUT_MS));
    return () => {
      finished = true;
      window.removeEventListener("message", onMessage);
      timers.forEach(clearTimeout);
    };
  }, [page, onDone]);

  return (
    <div aria-hidden="true" className="pointer-events-none fixed left-[-10000px] top-0">
      {CHECK_WIDTHS.map((width, index) => (
        <iframe key={width} ref={(el) => { frames.current[index] = el; }} tabIndex={-1} title="" sandbox="allow-scripts" style={{ width, height: 800 }} />
      ))}
    </div>
  );
}
