"use client";

import { useEffect, useState } from "react";
import { ImageOff, Loader2, Monitor, Smartphone, Tablet, X } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";
import type { JobImageInfo } from "@/lib/commandImages";
import { PROGRESS_UI_TEXT, type ProgressLanguage } from "@/lib/progressSteps";

type Loaded = { url: string | null; failed: boolean };

/** Pictures need the signed-in session, so they are fetched with it and shown from short-lived blob URLs. */
function useJobPictures(jobId: string, images: JobImageInfo[]) {
  const [pictures, setPictures] = useState<Record<number, Loaded>>({});
  const key = images.map((image) => image.n).join(",");
  useEffect(() => {
    let cancelled = false;
    const created: string[] = [];
    (async () => {
      for (const image of images) {
        if (cancelled) return;
        try {
          const response = await authenticatedFetch(`/api/command-execution/images?id=${jobId}&n=${image.n}`);
          if (!response.ok) throw new Error("not ok");
          const url = URL.createObjectURL(await response.blob());
          created.push(url);
          if (cancelled) return;
          setPictures((current) => ({ ...current, [image.n]: { url, failed: false } }));
        } catch {
          if (!cancelled) setPictures((current) => ({ ...current, [image.n]: { url: null, failed: true } }));
        }
      }
    })();
    return () => { cancelled = true; created.forEach((url) => URL.revokeObjectURL(url)); setPictures({}); };
    // images are identified by their numbers; a new job or a new set reloads them.
  }, [jobId, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return pictures;
}

export function ScreenshotGallery({ jobId, images, lang }: { jobId: string; images: JobImageInfo[]; lang: ProgressLanguage }) {
  const ui = PROGRESS_UI_TEXT[lang];
  const pictures = useJobPictures(jobId, images);
  const [open, setOpen] = useState<JobImageInfo | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const viewportLabel = (viewport: JobImageInfo["viewport"]) => viewport === "mobile" ? ui.mobileView : viewport === "tablet" ? ui.tabletView : ui.desktopView;
  const ViewportIcon = (viewport: JobImageInfo["viewport"]) => viewport === "mobile" ? Smartphone : viewport === "tablet" ? Tablet : Monitor;

  return (
    <section className="mt-3 min-w-0" aria-label={ui.screenshots}>
      <h4 className="text-[11px] font-semibold text-ink-muted">{ui.screenshots}</h4>
      <ul className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {images.map((image) => {
          const picture = pictures[image.n];
          const Icon = ViewportIcon(image.viewport);
          return (
            <li key={image.n} className="min-w-0">
              <button
                type="button"
                onClick={() => picture?.url && setOpen(image)}
                disabled={!picture?.url}
                className="block w-full overflow-hidden rounded-xl border border-edge bg-void/40 text-left transition hover:border-cyan/40 disabled:cursor-default"
                aria-label={`${viewportLabel(image.viewport)} ${image.path}`}
              >
                <span className="flex h-36 items-start justify-center overflow-hidden bg-void/60">
                  {picture?.url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={picture.url} alt={`${viewportLabel(image.viewport)} ${image.path}`} className="h-full w-full object-cover object-top" loading="lazy" />
                  ) : picture?.failed ? (
                    <span className="flex h-full items-center gap-1.5 text-[11px] text-ink-faint"><ImageOff className="h-4 w-4" />{ui.pictureFailed}</span>
                  ) : (
                    <span className="flex h-full items-center"><Loader2 className="h-4 w-4 animate-spin text-ink-faint motion-reduce:animate-none" /></span>
                  )}
                </span>
                <span className="flex items-center gap-1.5 px-2 py-1.5 text-[11px] text-ink-muted">
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 truncate">{viewportLabel(image.viewport)} · {image.path}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {open && pictures[open.n]?.url && (
        <div className="fixed inset-0 z-[80] flex flex-col bg-black/85 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={`${viewportLabel(open.viewport)} ${open.path}`} onClick={() => setOpen(null)}>
          <div className="flex items-center justify-between gap-3 px-4 py-3 text-xs text-white" onClick={(event) => event.stopPropagation()}>
            <span className="min-w-0 truncate">{viewportLabel(open.viewport)} · {open.path} · {open.width}px</span>
            <button type="button" onClick={() => setOpen(null)} className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 transition hover:bg-white/20" aria-label={ui.closePicture}><X className="h-5 w-5" /></button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto px-3 pb-6" onClick={(event) => event.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={pictures[open.n].url as string} alt={`${viewportLabel(open.viewport)} ${open.path}`} className="mx-auto h-auto max-w-full rounded-lg" style={{ width: open.viewport === "mobile" ? Math.min(open.width, 412) : Math.min(open.width, 1366) }} />
          </div>
        </div>
      )}
    </section>
  );
}
