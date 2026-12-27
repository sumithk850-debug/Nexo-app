/** Pictures and videos that come with web search results. Pure, no server imports. */

export interface MediaImage { url: string; description: string; sourceUrl?: string }
export interface MediaVideo { url: string; title: string; thumbnailUrl?: string }

const MAX_IMAGES = 8;
const MAX_VIDEOS = 4;
const BLOCKED_HOST = /^(?:localhost|0\.0\.0\.0|127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|\[|metadata\.google\.internal)|\.(?:local|internal|localhost)$/i;

/** An https address that is safe to put in a markdown image; null for anything else. */
export function displayUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 1_000) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".") || BLOCKED_HOST.test(url.hostname)) return null;
    if (/\.(?:svg|ico)$/i.test(url.pathname)) return null;
    return url.toString().replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/"/g, "%22");
  } catch { return null; }
}

export function isVideoPage(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^(?:www|m)\./, "");
    if (host === "youtu.be") return url.pathname.length > 1;
    if (host === "youtube.com") return url.pathname === "/watch" || url.pathname.startsWith("/shorts/");
    if (host === "vimeo.com") return /^\/\d+/.test(url.pathname);
    if (host === "dailymotion.com") return url.pathname.startsWith("/video/");
    if (host === "tiktok.com") return url.pathname.includes("/video/");
    return false;
  } catch { return false; }
}

type RawImage = string | { url?: unknown; description?: unknown };
export interface RawSearch {
  images?: RawImage[];
  results?: Array<{ url?: string; title?: string; images?: RawImage[] }>;
}

const text = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 180) : "");

/** Page pictures first (they have a source to link), then the query's general pictures. No duplicates. */
export function collectMedia(search: RawSearch): { images: MediaImage[]; videos: MediaVideo[] } {
  const images: MediaImage[] = [];
  const videos: MediaVideo[] = [];
  const seen = new Set<string>();
  const dedupKey = (value: string) => {
    try {
      const u = new URL(value);
      for (const param of [...u.searchParams.keys()]) {
        if (/^(?:utm_|fbclid|gclid|igshid|ref|mc_)/i.test(param)) u.searchParams.delete(param);
      }
      u.hash = "";
      return u.toString();
    } catch { return value; }
  };
  const add = (raw: RawImage, sourceUrl?: string) => {
    if (images.length >= MAX_IMAGES) return false;
    const url = displayUrl(typeof raw === "string" ? raw : raw?.url);
    if (!url) return false;
    const key = dedupKey(url);
    if (seen.has(key)) return false;
    seen.add(key);
    const source = displayUrl(sourceUrl);
    images.push({ url, description: typeof raw === "string" ? "" : text(raw.description), ...(source ? { sourceUrl: source } : {}) });
    return true;
  };
  for (const result of search.results ?? []) {
    const page = displayUrl(result.url);
    if (page && isVideoPage(page)) {
      if (videos.length < MAX_VIDEOS && !videos.some((video) => video.url === page)) {
        const thumbnail = (result.images ?? []).map((raw) => displayUrl(typeof raw === "string" ? raw : raw?.url)).find(Boolean);
        videos.push({ url: page, title: text(result.title) || "Video", ...(thumbnail ? { thumbnailUrl: thumbnail } : {}) });
      }
      continue;
    }
    // At most two per page, so one article cannot fill every slot.
    let taken = 0;
    for (const raw of result.images ?? []) { if (taken >= 2) break; if (add(raw, result.url)) taken += 1; }
  }
  for (const raw of search.images ?? []) add(raw);
  return { images, videos };
}

interface FitSource { pageContent: string; searchContext: string }

/**
 * Shortens page text (never the addresses) until the whole result fits one tool result, so sources and pictures
 * survive instead of the result being cut into an unreadable string.
 */
export function fitResearchResult<T extends { sources: FitSource[]; images?: MediaImage[] }>(result: T, maxChars: number): T {
  const size = (value: unknown) => JSON.stringify(value).length;
  if (size(result) <= maxChars) return result;
  let fitted: T = { ...result, sources: result.sources.map((source) => ({ ...source })) };
  for (let keep = 3_600; keep >= 300 && size(fitted) > maxChars; keep = Math.floor(keep * 0.75)) {
    fitted = { ...fitted, sources: result.sources.map((source) => ({ ...source, pageContent: source.pageContent.slice(0, keep), searchContext: source.searchContext.slice(0, Math.min(keep, 500)) })) };
  }
  while (size(fitted) > maxChars && (fitted.images?.length ?? 0) > 3) fitted = { ...fitted, images: fitted.images!.slice(0, -1) };
  while (size(fitted) > maxChars && fitted.sources.length > 1) fitted = { ...fitted, sources: fitted.sources.slice(0, -1) };
  return fitted;
}

export function hasMedia(result: unknown): boolean {
  if (!result || typeof result !== "object") return false;
  const record = result as { images?: unknown; videos?: unknown };
  return (Array.isArray(record.images) && record.images.length > 0) || (Array.isArray(record.videos) && record.videos.length > 0);
}

export const MEDIA_GUIDE = `

PICTURES AND VIDEOS IN THE ANSWER: The search results contain real, verified HTTPS images and/or videos. Decide from the meaning of the question whether visuals make the answer clearer, more concrete, or more inspiring (travel itineraries, plans, guides, recipes, architecture, designs, products, vehicles, places, animals, people, comparisons, examples, or requests to see something). If visuals genuinely do not help, use none.
- Use ONLY image addresses listed in the tool results, copied verbatim, as ![short caption in the user's language](imageUrl "sourceUrl"). Omit "sourceUrl" only when the result has none. Never invent, edit, or guess an image address, and never claim a web photo was AI-generated.
- Match the layout to the answer:
  1. Multiple items/steps with explanations (plans, itineraries, lists, options): start each paragraph with its image and continue on the same paragraph with **the item name** and details. It renders as a side-by-side thumbnail card. Separate items with ---.
  2. One main photo (e.g., a single car, landmark, product, or dish): put the image alone in its own paragraph. It renders as a large rounded feature card with caption.
  3. Two or three photos side by side (gallery or quick comparison): put the images on consecutive lines of one paragraph with no other text. It renders as a swipeable carousel on mobile and a clean grid on desktop.
  4. Four or more photos of one topic: put 4+ images on consecutive lines of one paragraph with no other text. It renders as a 2×2 collage with a +N lightbox viewer.
- Put each photo directly next to the text about it, never repeat the same URL, and skip any photo whose description clearly mismatches the subject or looks watermarked/irrelevant.
- Videos: ![video title](thumbnailUrl "videoUrl") when there is a thumbnail, otherwise [video title](videoUrl).`;
