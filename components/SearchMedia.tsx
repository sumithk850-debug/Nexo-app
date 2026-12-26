"use client";

import { Children, isValidElement, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ExternalLink, Play, X } from "lucide-react";
import { isVideoPage } from "@/lib/researchMedia";

const hostOf = (value: string) => { try { return new URL(value).hostname.replace(/^www\./, ""); } catch { return ""; } };
const isWebAddress = (value: unknown): value is string => typeof value === "string" && /^https:\/\//i.test(value);

/** A found picture: opens large when tapped; a video picture opens the video. A picture that fails to load is removed. */
export function SearchImage({ src, alt, source }: { src: string; alt: string; source?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const link = isWebAddress(source) ? source : null;
  const video = link ? isVideoPage(link) : false;
  const image = useRef<HTMLImageElement>(null);

  // A picture can fail before React is listening for the error, so that case is checked after mounting.
  useEffect(() => {
    const element = image.current;
    if (element && element.complete && element.naturalWidth === 0 && element.currentSrc) setFailed(src);
  }, [src]);

  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", close);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", close); document.body.style.overflow = overflow; };
  }, [open]);

  if (failed === src) return null;
  const picture = (
    // eslint-disable-next-line @next/next/no-img-element
    <img ref={image} src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(src)} className="kvx-media-img !m-0 block w-full rounded-xl object-cover" />
  );
  return (
    <span className="kvx-media relative block min-w-0" data-search-media={video ? "video" : "image"}>
      {video && link ? (
        <a href={link} target="_blank" rel="noreferrer noopener" aria-label={"Watch: " + alt} className="relative block">
          {picture}
          <span className="absolute inset-0 flex items-center justify-center"><span className="flex h-10 w-10 items-center justify-center rounded-full bg-black/65"><Play className="h-4 w-4 fill-white text-white" aria-hidden="true" /></span></span>
        </a>
      ) : (
        <button type="button" onClick={() => setOpen(true)} aria-label={"Enlarge: " + alt} className="block w-full cursor-zoom-in">{picture}</button>
      )}
      {link ? (
        <a href={link} target="_blank" rel="noreferrer noopener" className="mt-1 flex min-w-0 items-center gap-1 text-[11px] leading-4 text-ink-faint !no-underline hover:text-cyan">
          <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" /><span className="truncate">{hostOf(link)}</span>
        </a>
      ) : null}
      {open && createPortal(
        <div role="dialog" aria-modal="true" aria-label={alt} onClick={() => setOpen(false)} className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-3 bg-black/90 p-4">
          <button type="button" autoFocus onClick={() => setOpen(false)} aria-label="Close" className="absolute right-3 top-3 rounded-full bg-white/15 p-2 text-white"><X className="h-5 w-5" /></button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={alt} referrerPolicy="no-referrer" onClick={(event) => event.stopPropagation()} className="max-h-[78vh] max-w-full rounded-lg object-contain" />
          <p className="max-w-xl text-center text-sm text-white/90">{alt}</p>
          {link ? <a href={link} target="_blank" rel="noreferrer noopener" onClick={(event) => event.stopPropagation()} className="text-xs text-cyan underline">{hostOf(link)}</a> : null}
        </div>,
        document.body,
      )}
    </span>
  );
}

const isMedia = (node: ReactNode) => isValidElement(node) && isWebAddress((node.props as { src?: unknown }).src);

/**
 * How a paragraph with found pictures is laid out: a picture followed by text sits beside it, several pictures
 * alone form a row, one alone is large. Returns null for any other paragraph.
 */
export function MediaParagraph({ children }: { children: ReactNode }): ReactNode {
  const parts = Children.toArray(children);
  if (!parts.some(isMedia)) return null;
  const pictures = parts.filter(isMedia);
  const rest = parts.filter((part) => !isMedia(part) && !(typeof part === "string" && !part.trim()) && !(isValidElement(part) && part.type === "br"));
  if (rest.length === 0) {
    return pictures.length === 1
      ? <div className="kvx-media-single my-3">{pictures}</div>
      : <div className={`kvx-media-row my-3 grid gap-2 ${pictures.length === 2 ? "grid-cols-2" : "grid-cols-3"}`}>{pictures}</div>;
  }
  if (isMedia(parts[0])) {
    return (
      <div className="kvx-media-side my-3 grid grid-cols-[minmax(0,32%)_minmax(0,1fr)] items-start gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
        <div>{parts[0]}</div>
        <div className="min-w-0 break-words [&>strong:first-child]:mb-1 [&>strong:first-child]:block">{parts.slice(1)}</div>
      </div>
    );
  }
  return <div className="my-3">{children}</div>;
}
