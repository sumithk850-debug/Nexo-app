"use client";

import {
  Children,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type TouchEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Play,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { isVideoPage } from "@/lib/researchMedia";

const hostOf = (value: string) => {
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

const isWebAddress = (value: unknown): value is string =>
  typeof value === "string" && /^https:\/\//i.test(value);

function videoPlatformLabel(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^(?:www|m)\./, "");
    if (host === "youtu.be" || host === "youtube.com") return "YouTube";
    if (host === "vimeo.com") return "Vimeo";
    if (host === "dailymotion.com") return "Dailymotion";
    if (host === "tiktok.com") return "TikTok";
    return host || "Video";
  } catch {
    return "Video";
  }
}

export interface GalleryItem {
  src: string;
  alt: string;
  source?: string;
}

interface GalleryContextValue {
  items: GalleryItem[];
  openAt: (src: string) => void;
  reportFailed: (src: string) => void;
}

const GalleryContext = createContext<GalleryContextValue | null>(null);

function Lightbox({
  items,
  index,
  onClose,
  onIndexChange,
}: {
  items: GalleryItem[];
  index: number;
  onClose: () => void;
  onIndexChange: (next: number) => void;
}) {
  const [zoomed, setZoomed] = useState(false);
  const [copied, setCopied] = useState(false);
  const touchStartX = useRef<number | null>(null);
  const safeIndex = Math.max(0, Math.min(index, items.length - 1));
  const item = items[safeIndex];
  const link = item?.source && isWebAddress(item.source) ? item.source : null;
  const hasMultiple = items.length > 1;

  const goPrev = useCallback(() => {
    setZoomed(false);
    onIndexChange((safeIndex - 1 + items.length) % items.length);
  }, [items.length, onIndexChange, safeIndex]);

  const goNext = useCallback(() => {
    setZoomed(false);
    onIndexChange((safeIndex + 1) % items.length);
  }, [items.length, onIndexChange, safeIndex]);

  useEffect(() => {
    setZoomed(false);
    setCopied(false);
  }, [safeIndex]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      else if (hasMultiple && event.key === "ArrowLeft") goPrev();
      else if (hasMultiple && event.key === "ArrowRight") goNext();
    };
    document.addEventListener("keydown", onKeyDown);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = overflow;
    };
  }, [goNext, goPrev, hasMultiple, onClose]);

  async function copyLink() {
    if (!item) return;
    try {
      await navigator.clipboard.writeText(item.src);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable inside restricted contexts.
    }
  }

  function onTouchStart(event: TouchEvent<HTMLDivElement>) {
    if (zoomed || !hasMultiple) return;
    touchStartX.current = event.changedTouches[0]?.clientX ?? null;
  }

  function onTouchEnd(event: TouchEvent<HTMLDivElement>) {
    if (zoomed || !hasMultiple || touchStartX.current === null) return;
    const delta = (event.changedTouches[0]?.clientX ?? touchStartX.current) - touchStartX.current;
    touchStartX.current = null;
    if (delta > 50) goPrev();
    else if (delta < -50) goNext();
  }

  if (!item) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={item.alt || "Image preview"}
      onClick={onClose}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      className="fixed inset-0 z-[100] flex flex-col bg-black/90 backdrop-blur-md motion-safe:animate-[kvx-fade-in_0.18s_ease-out]"
    >
      {/* Top toolbar */}
      <div
        className="flex shrink-0 items-center justify-between gap-2 px-3 py-3 sm:px-5"
        onClick={(event) => event.stopPropagation()}
      >
        <span className="rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium tabular-nums text-white/90">
          {hasMultiple ? `${safeIndex + 1} / ${items.length}` : hostOf(link || item.src) || "Image"}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoomed((z) => !z)}
            aria-label={zoomed ? "Zoom out" : "Zoom in"}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
          >
            {zoomed ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => void copyLink()}
            aria-label="Copy image link"
            title={copied ? "Copied!" : "Copy image link"}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
          >
            {copied ? <Check className="h-4 w-4 text-emerald-300" /> : <Copy className="h-4 w-4" />}
          </button>
          <a
            href={item.src}
            target="_blank"
            rel="noreferrer noopener"
            download
            aria-label="Open original image"
            title="Open original"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
          >
            <Download className="h-4 w-4" />
          </a>
          <button
            type="button"
            autoFocus
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Main image stage */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-3 sm:px-14">
        {hasMultiple && (
          <button
            type="button"
            onClick={(event) => { event.stopPropagation(); goPrev(); }}
            aria-label="Previous image"
            className="absolute left-2 z-10 hidden h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur transition hover:bg-white/25 sm:flex"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}
        <div
          className={`flex max-h-full max-w-full items-center justify-center ${zoomed ? "h-full w-full overflow-auto" : ""}`}
          onClick={(event) => event.stopPropagation()}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={item.src}
            alt={item.alt}
            referrerPolicy="no-referrer"
            onDoubleClick={() => setZoomed((z) => !z)}
            className={`rounded-xl shadow-2xl transition-transform duration-200 select-none ${
              zoomed
                ? "max-w-none cursor-zoom-out scale-150 origin-center sm:scale-[1.75]"
                : "max-h-[72vh] max-w-full cursor-zoom-in object-contain"
            }`}
          />
        </div>
        {hasMultiple && (
          <button
            type="button"
            onClick={(event) => { event.stopPropagation(); goNext(); }}
            aria-label="Next image"
            className="absolute right-2 z-10 hidden h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur transition hover:bg-white/25 sm:flex"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Caption & source footer */}
      <div
        className="flex shrink-0 flex-col items-center gap-2 px-4 pb-5 pt-3 text-center"
        onClick={(event) => event.stopPropagation()}
      >
        {item.alt && (
          <p className="line-clamp-2 max-w-xl text-sm leading-snug text-white/90">{item.alt}</p>
        )}
        <div className="flex flex-wrap items-center justify-center gap-3">
          {link && (
            <a
              href={link}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-cyan transition hover:bg-white/20"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open source · {hostOf(link)}</span>
            </a>
          )}
          {hasMultiple && (
            <div className="flex items-center gap-1.5 sm:hidden">
              {items.map((entry, idx) => (
                <button
                  key={entry.src}
                  type="button"
                  onClick={() => onIndexChange(idx)}
                  aria-label={`View image ${idx + 1}`}
                  className={`h-1.5 rounded-full transition-all ${idx === safeIndex ? "w-5 bg-white" : "w-1.5 bg-white/40"}`}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** A found picture: shimmer while loading, clean hide on error, opens lightbox (or video page). */
export function SearchImage({
  src,
  alt,
  source,
  variant = "auto",
  overflowBadge,
}: {
  src: string;
  alt: string;
  source?: string;
  variant?: "auto" | "single" | "tile" | "side";
  overflowBadge?: number;
}) {
  const gallery = useContext(GalleryContext);
  const [failed, setFailed] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [localOpen, setLocalOpen] = useState(false);
  const link = isWebAddress(source) ? source : null;
  const video = link ? isVideoPage(link) : false;
  const image = useRef<HTMLImageElement>(null);

  useEffect(() => {
    setLoaded(false);
  }, [src]);

  // A picture can fail or finish before React attaches handlers, so check after mount.
  useEffect(() => {
    const element = image.current;
    if (!element) return;
    if (element.complete) {
      if (element.naturalWidth === 0 && element.currentSrc) {
        setFailed(src);
        gallery?.reportFailed(src);
      } else if (element.naturalWidth > 0) {
        setLoaded(true);
      }
    }
  }, [gallery, src]);

  if (failed === src) return null;

  const isSingle = variant === "single";
  const aspectClass =
    variant === "side"
      ? "aspect-square"
      : variant === "tile"
        ? "aspect-[4/3]"
        : isSingle
          ? "aspect-[16/10] max-h-[min(60vh,420px)]"
          : "";

  const handleOpen = () => {
    if (gallery) gallery.openAt(src);
    else setLocalOpen(true);
  };

  const pictureFrame = (
    <span className={`relative block w-full overflow-hidden rounded-xl border border-edge/60 bg-panel-raised/70 ${aspectClass}`}>
      {!loaded && (
        <span
          aria-hidden="true"
          className="kvx-media-skeleton absolute inset-0 block"
        />
      )}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={image}
        src={src}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={() => {
          setFailed(src);
          gallery?.reportFailed(src);
        }}
        className={`kvx-media-img !m-0 block h-full w-full object-cover transition duration-300 group-hover:scale-[1.03] ${
          loaded ? "opacity-100" : "opacity-0"
        }`}
      />
      {video && (
        <>
          <span className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent" aria-hidden="true" />
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/65 ring-1 ring-white/25 backdrop-blur-sm transition group-hover:scale-105 group-hover:bg-black/80">
              <Play className="ml-0.5 h-4 w-4 fill-white text-white" aria-hidden="true" />
            </span>
          </span>
          {link && (
            <span className="absolute left-2 top-2 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-semibold text-white/95 backdrop-blur-sm">
              {videoPlatformLabel(link)}
            </span>
          )}
          {alt && (
            <span className="absolute inset-x-2.5 bottom-2 line-clamp-2 text-left text-xs font-medium leading-snug text-white drop-shadow">
              {alt}
            </span>
          )}
        </>
      )}
      {!video && overflowBadge && overflowBadge > 0 ? (
        <span className="absolute inset-0 flex items-center justify-center bg-black/60 backdrop-blur-[2px]">
          <span className="text-lg font-bold tracking-tight text-white">+{overflowBadge}</span>
        </span>
      ) : null}
      {!video && isSingle && alt && loaded && !overflowBadge && (
        <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent px-3 pb-2.5 pt-8 text-left text-xs font-medium leading-snug text-white/95">
          <span className="line-clamp-2">{alt}</span>
        </span>
      )}
    </span>
  );

  return (
    <span
      className="kvx-media group relative block min-w-0"
      data-search-media={video ? "video" : "image"}
    >
      {video && link ? (
        <a
          href={link}
          target="_blank"
          rel="noreferrer noopener"
          aria-label={`Watch: ${alt || videoPlatformLabel(link)}`}
          className="block w-full !no-underline"
        >
          {pictureFrame}
        </a>
      ) : (
        <button
          type="button"
          onClick={handleOpen}
          aria-label={overflowBadge ? `View ${overflowBadge} more images` : `Enlarge: ${alt || "image"}`}
          className="block w-full cursor-zoom-in text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan rounded-xl"
        >
          {pictureFrame}
        </button>
      )}
      {link && !video && variant !== "tile" ? (
        <a
          href={link}
          target="_blank"
          rel="noreferrer noopener"
          className="mt-1.5 inline-flex max-w-full items-center gap-1 text-[11px] leading-4 text-ink-faint !no-underline transition hover:text-cyan"
        >
          <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="truncate">{hostOf(link)}</span>
        </a>
      ) : null}
      {!gallery && localOpen && (
        <Lightbox
          items={[{ src, alt, source }]}
          index={0}
          onClose={() => setLocalOpen(false)}
          onIndexChange={() => undefined}
        />
      )}
    </span>
  );
}

const isMedia = (node: ReactNode): boolean =>
  isValidElement(node) && isWebAddress((node.props as { src?: unknown }).src);

function extractGalleryItem(node: ReactNode): GalleryItem | null {
  if (!isValidElement(node)) return null;
  const props = node.props as { src?: unknown; alt?: unknown; title?: unknown; source?: unknown };
  if (!isWebAddress(props.src)) return null;
  const source = typeof props.source === "string" ? props.source : typeof props.title === "string" ? props.title : undefined;
  return {
    src: props.src,
    alt: typeof props.alt === "string" ? props.alt : "",
    ...(source ? { source } : {}),
  };
}

/**
 * ChatGPT-style responsive media layout:
 * - 1 image beside text -> compact square thumbnail beside text
 * - 1 image alone -> full rounded feature card with subtle caption & source
 * - 2-3 images -> swipeable horizontal carousel on mobile, balanced grid on desktop
 * - 4+ images -> 2x2 collage with "+N" overlay opening the full lightbox carousel
 */
function MediaGroup({
  items,
  rest,
  sideMode,
}: {
  items: GalleryItem[];
  rest: ReactNode[];
  sideMode: boolean;
}) {
  const [failedSet, setFailedSet] = useState<Set<string>>(() => new Set());
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [carouselIndex, setCarouselIndex] = useState(0);
  const scrollerRef = useRef<HTMLDivElement>(null);

  const reportFailed = useCallback((src: string) => {
    setFailedSet((prev) => {
      if (prev.has(src)) return prev;
      const next = new Set(prev);
      next.add(src);
      return next;
    });
  }, []);

  const visibleItems = useMemo(
    () => items.filter((item) => !failedSet.has(item.src)),
    [items, failedSet],
  );

  const lightboxItems = useMemo(
    () => visibleItems.filter((item) => !(item.source && isWebAddress(item.source) && isVideoPage(item.source))),
    [visibleItems],
  );

  const openAt = useCallback((src: string) => {
    const idx = lightboxItems.findIndex((item) => item.src === src);
    setLightboxIndex(idx >= 0 ? idx : 0);
  }, [lightboxItems]);

  const contextValue = useMemo<GalleryContextValue>(
    () => ({ items: lightboxItems, openAt, reportFailed }),
    [lightboxItems, openAt, reportFailed],
  );

  const onCarouselScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el || !el.clientWidth) return;
    const approxStep = el.firstElementChild ? (el.firstElementChild as HTMLElement).offsetWidth + 8 : el.clientWidth;
    setCarouselIndex(Math.min(visibleItems.length - 1, Math.max(0, Math.round(el.scrollLeft / Math.max(1, approxStep)))));
  }, [visibleItems.length]);

  if (visibleItems.length === 0) {
    return rest.length > 0 ? <p>{rest}</p> : null;
  }

  const lightbox = lightboxIndex !== null && lightboxItems.length > 0 ? (
    <Lightbox
      items={lightboxItems}
      index={lightboxIndex}
      onClose={() => setLightboxIndex(null)}
      onIndexChange={setLightboxIndex}
    />
  ) : null;

  if (sideMode && visibleItems.length >= 1) {
    const first = visibleItems[0];
    return (
      <GalleryContext.Provider value={contextValue}>
        <div className="kvx-media-side my-3 grid grid-cols-[minmax(0,30%)_minmax(0,1fr)] items-start gap-3 sm:grid-cols-[9.5rem_minmax(0,1fr)]">
          <SearchImage src={first.src} alt={first.alt} source={first.source} variant="side" />
          <div className="min-w-0 break-words [&>strong:first-child]:mb-1 [&>strong:first-child]:block">
            {rest}
          </div>
        </div>
        {lightbox}
      </GalleryContext.Provider>
    );
  }

  if (visibleItems.length === 1) {
    const single = visibleItems[0];
    return (
      <GalleryContext.Provider value={contextValue}>
        <div className="kvx-media-single my-3">
          <SearchImage src={single.src} alt={single.alt} source={single.source} variant="single" />
        </div>
        {lightbox}
      </GalleryContext.Provider>
    );
  }

  if (visibleItems.length >= 4) {
    const shown = visibleItems.slice(0, 4);
    const extraCount = visibleItems.length - 4;
    return (
      <GalleryContext.Provider value={contextValue}>
        <div className="kvx-media-collage my-3 max-w-[34rem]">
          <div className="grid grid-cols-2 gap-1.5 overflow-hidden rounded-2xl">
            {shown.map((item, idx) => (
              <SearchImage
                key={item.src}
                src={item.src}
                alt={item.alt}
                source={item.source}
                variant="tile"
                overflowBadge={idx === 3 && extraCount > 0 ? extraCount : undefined}
              />
            ))}
          </div>
          {visibleItems.some((item) => item.source) && (
            <p className="mt-1.5 text-[11px] text-ink-faint">
              {visibleItems.length} images · tap any to browse
            </p>
          )}
        </div>
        {lightbox}
      </GalleryContext.Provider>
    );
  }

  // 2–3 images: swipeable horizontal snap carousel on mobile, even grid on desktop.
  return (
    <GalleryContext.Provider value={contextValue}>
      <div className="kvx-media-row my-3">
        <div
          ref={scrollerRef}
          onScroll={onCarouselScroll}
          className={`kvx-no-scrollbar flex snap-x snap-mandatory gap-2 overflow-x-auto pb-1 sm:grid sm:overflow-visible sm:pb-0 ${
            visibleItems.length === 2 ? "sm:grid-cols-2" : "sm:grid-cols-3"
          }`}
        >
          {visibleItems.map((item) => (
            <div
              key={item.src}
              className="w-[78%] shrink-0 snap-start sm:w-auto sm:shrink"
            >
              <SearchImage src={item.src} alt={item.alt} source={item.source} variant="tile" />
            </div>
          ))}
        </div>
        <div className="mt-1.5 flex items-center justify-center gap-1.5 sm:hidden" aria-hidden="true">
          {visibleItems.map((item, idx) => (
            <span
              key={item.src}
              className={`h-1.5 rounded-full transition-all ${idx === carouselIndex ? "w-4 bg-cyan" : "w-1.5 bg-ink-faint/35"}`}
            />
          ))}
        </div>
      </div>
      {lightbox}
    </GalleryContext.Provider>
  );
}

export function MediaParagraph({ children }: { children: ReactNode }): ReactNode {
  const parts = Children.toArray(children);
  if (!parts.some(isMedia)) return null;
  const mediaItems = parts.map(extractGalleryItem).filter((item): item is GalleryItem => item !== null);
  const rest = parts.filter(
    (part) =>
      !isMedia(part) &&
      !(typeof part === "string" && !part.trim()) &&
      !(isValidElement(part) && part.type === "br"),
  );
  if (mediaItems.length === 0) return null;
  const sideMode = rest.length > 0 && isMedia(parts[0]);
  return <MediaGroup items={mediaItems} rest={rest} sideMode={sideMode} />;
}
