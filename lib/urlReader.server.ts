// KYVORIX AI — Server-only web page reader
import { lookup } from "dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { Readable } from "node:stream";

// CRITICAL: This file must only ever be imported from app/api/** route handlers.
// It fetches PUBLIC web pages referenced in a user's message and extracts their
// content (title, meta, headings, body text, links, image alt text, lists,
// tables) so every KYVORIX model can "read" a link the user pastes.
//
// Safety: only http/https, blocks localhost / private / link-local ranges to
// avoid SSRF, enforces a request timeout and a response size cap, and only
// reads text-like content types.

const MAX_URLS = 2; // how many links from a single message we will read
const FETCH_TIMEOUT_MS = 9000;
const MAX_BYTES = 2_500_000; // ~2.5MB cap on downloaded page
const MAX_CONTENT_CHARS = 7000; // main text budget per page
const MAX_LINKS = 40;
const MAX_IMAGES = 20;
const MAX_REDIRECTS = 4;

const URL_REGEX = /https?:\/\/[^\s<>()"'`]+/gi;

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "::1",
  "metadata.google.internal",
]);

export function extractUrls(text: string): string[] {
  const matches = text.match(URL_REGEX) ?? [];
  const cleaned = matches
    .map((u) => u.replace(/[.,;:!?)\]}'"]+$/, "")) // trim trailing punctuation
    .filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const u of cleaned) {
    if (seen.has(u)) continue;
    seen.add(u);
    out.push(u);
  }
  return out;
}

export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (host.endsWith(".local") || host.endsWith(".internal")) return true;

  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  if (host === "::" || host === "::1") return true;
  // Reject IPv4-mapped IPv6 literals outright. Node may canonicalize a dotted
  // mapped address (for example ::ffff:127.0.0.1) into hexadecimal form
  // (::ffff:7f00:1), so parsing only dotted tails would miss private targets.
  if (host.startsWith("::ffff:")) return true;
  if (host.startsWith("fc") || host.startsWith("fd")) return true;
  if (/^fe[89ab]/.test(host) || host.startsWith("ff")) return true;
  if (host.startsWith("2001:db8:")) return true;

  return false;
}

/**
 * Fetch a public URL while pinning the socket lookup to the exact public IP
 * that was validated. This closes the DNS-rebinding gap between a preflight
 * DNS lookup and the later HTTP connection. Every redirect is resolved again.
 */
export async function fetchPublicPinned(raw: string, signal: AbortSignal): Promise<Response> {
  const parsed = new URL(raw);
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  const addresses = await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some((entry) => isPrivateHost(entry.address))) {
    throw new Error("URL resolved to a non-public network address.");
  }
  const selected = addresses[0];
  const requestImpl = parsed.protocol === "https:" ? httpsRequest : httpRequest;
  return await new Promise<Response>((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException("The page read was cancelled.", "AbortError")); return; }
    const request = requestImpl(parsed, {
      method: "GET",
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; KYVORIX-Reader/1.0; +https://kyvorix.ai)",
        Accept: "text/html,application/xhtml+xml,application/xml,text/plain,application/json;q=0.9,*/*;q=0.8",
        "Accept-Language": "en,si;q=0.8",
      },
      servername: hostname,
      lookup: ((_name: string, options: unknown, callback: (...args: unknown[]) => void) => {
        // Node's net layer requests the all-address callback shape when
        // options.all is true. Returning a scalar in that mode breaks requests.
        if (typeof options === "object" && options !== null && "all" in options && options.all === true) {
          callback(null, addresses.map((entry) => ({ address: entry.address, family: entry.family })));
          return;
        }
        callback(null, selected.address, selected.family);
      }) as never,
    } as never, (incoming) => {
      try {
        const headers = new Headers();
        for (const [key, value] of Object.entries(incoming.headers)) {
          if (Array.isArray(value)) value.forEach((part) => headers.append(key, part));
          else if (typeof value === "string") headers.set(key, value);
        }
        const status = incoming.statusCode ?? 502;
        const bodyless = status === 204 || status === 205 || status === 304;
        resolve(new Response(bodyless ? null : Readable.toWeb(incoming) as ReadableStream<Uint8Array>, {
          status,
          statusText: incoming.statusMessage,
          headers,
        }));
      } catch (error) {
        reject(error);
      }
    });
    const abort = () => request.destroy(new DOMException("The page read was cancelled.", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
    request.once("close", () => signal.removeEventListener("abort", abort));
    request.once("error", reject);
    request.end();
  });
}

export async function isSafeUrl(raw: string): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (!parsed.hostname || parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== (parsed.protocol === "https:" ? "443" : "80")) return false;
  if (isPrivateHost(parsed.hostname)) return false;
  try {
    const addresses = await lookup(parsed.hostname, { all: true, verbatim: true });
    return addresses.length > 0 && addresses.every((address) => !isPrivateHost(address.address));
  } catch {
    return false;
  }
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "©",
  reg: "®",
  trade: "™",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  eacute: "é",
  egrave: "è",
  agrave: "à",
  ccedil: "ç",
};

function decodeEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => safeFromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => safeFromCodePoint(parseInt(dec, 10)))
    .replace(/&([a-zA-Z][a-zA-Z0-9]*);/g, (m, name) =>
      Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : m
    );
}

function safeFromCodePoint(code: number): string {
  try {
    if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return "";
    return String.fromCodePoint(code);
  } catch {
    return "";
  }
}

const TAG_RE = /<!--[\s\S]*?-->|<[!/?]?[a-zA-Z][^>"']*(?:"[^"]*"[^>"']*|'[^']*'[^>"']*)*>/g;

function stripTagsRaw(html: string): string {
  return html.replace(TAG_RE, " ");
}

function collapseWhitespace(input: string): string {
  return input
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function stripTags(html: string): string {
  return decodeEntities(stripTagsRaw(html)).replace(/\s+/g, " ").trim();
}

function firstMatch(html: string, re: RegExp): string {
  const m = html.match(re);
  return m ? decodeEntities(m[1]).trim() : "";
}

function metaContent(html: string, key: string): string {
  const patterns = [
    new RegExp(
      `<meta[^>]+(?:name|property)=["']${key}["'][^>]*content=["']([^"']*)["']`,
      "i"
    ),
    new RegExp(
      `<meta[^>]+content=["']([^"']*)["'][^>]*(?:name|property)=["']${key}["']`,
      "i"
    ),
  ];
  for (const p of patterns) {
    const v = firstMatch(html, p);
    if (v) return v;
  }
  return "";
}

interface ExtractedLink {
  text: string;
  href: string;
}

function extractLinks(bodyHtml: string, baseUrl: string): ExtractedLink[] {
  const links: ExtractedLink[] = [];
  const seen = new Set<string>();
  const re = /<a\b[^>]*href=["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(bodyHtml)) !== null) {
    let href = decodeEntities(m[1]).trim();
    const text = stripTags(m[2]);
    if (!href || href.startsWith("javascript:") || href.startsWith("mailto:") || href.startsWith("tel:")) {
      continue;
    }
    try {
      href = new URL(href, baseUrl).toString();
    } catch {
      continue;
    }
    if (seen.has(href)) continue;
    seen.add(href);
    links.push({ text: text || href, href });
    if (links.length >= MAX_LINKS) break;
  }
  return links;
}

function extractImageAlts(bodyHtml: string): string[] {
  const alts: string[] = [];
  const seen = new Set<string>();
  const re = /<img\b[^>]*\balt=["']([^"']+)["'][^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(bodyHtml)) !== null) {
    const alt = decodeEntities(m[1]).trim();
    if (!alt || seen.has(alt)) continue;
    seen.add(alt);
    alts.push(alt);
    if (alts.length >= MAX_IMAGES) break;
  }
  return alts;
}

function htmlToStructuredText(bodyHtml: string): string {
  let html = bodyHtml;

  html = html.replace(
    /<(script|style|noscript|template|svg|canvas|iframe|form|nav|footer|header|aside)\b[^>]*>[\s\S]*?<\/\1>/gi,
    " "
  );
  html = html.replace(/<!--[\s\S]*?-->/g, " ");

  html = html.replace(/<\/(td|th)>/gi, " | ");
  html = html.replace(/<\/tr>/gi, "\n");

  html = html.replace(/<h1\b[^>]*>/gi, "\n\n# ");
  html = html.replace(/<h2\b[^>]*>/gi, "\n\n## ");
  html = html.replace(/<h3\b[^>]*>/gi, "\n\n### ");
  html = html.replace(/<h[4-6]\b[^>]*>/gi, "\n\n#### ");

  html = html.replace(/<li\b[^>]*>/gi, "\n- ");
  html = html.replace(/<br\s*\/?>/gi, "\n");
  html = html.replace(/<\/(p|div|section|article|ul|ol|li|h[1-6]|blockquote|pre|tr|table)>/gi, "\n");

  const text = decodeEntities(stripTagsRaw(html));
  return collapseWhitespace(text);
}

export interface PageRead {
  url: string;
  ok: boolean;
  title?: string;
  description?: string;
  content?: string;
  links?: ExtractedLink[];
  images?: string[];
  error?: string;
}

export async function readPublicPage(url: string, signal?: AbortSignal): Promise<PageRead> {
  return readSinglePage(url, signal);
}

async function readSinglePage(url: string, signal?: AbortSignal): Promise<PageRead> {
  if (!(await isSafeUrl(url))) {
    return { url, ok: false, error: "URL is not a readable public http(s) address." };
  }

  if (signal?.aborted) throw new DOMException("The page read was cancelled.", "AbortError");
  const controller = new AbortController();
  const abortFromCaller = () => controller.abort();
  signal?.addEventListener("abort", abortFromCaller, { once: true });
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    let target = url;
    let res: Response | null = null;
    for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
      if (!(await isSafeUrl(target))) {
        return { url, ok: false, error: "Redirected to a non-public address." };
      }
      const candidate = await fetchPublicPinned(target, controller.signal);
      if (candidate.status >= 300 && candidate.status < 400) {
        const location = candidate.headers.get("location");
        if (!location) return { url, ok: false, error: "Redirect response did not include a destination." };
        target = new URL(location, target).toString();
        continue;
      }
      res = candidate;
      break;
    }
    if (!res) {
      return { url, ok: false, error: "Too many redirects while reading this URL." };
    }

    if (!res.ok) {
      return { url, ok: false, error: `Server responded with HTTP ${res.status}.` };
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    const isTextLike =
      contentType.includes("text/html") ||
      contentType.includes("application/xhtml") ||
      contentType.includes("text/plain") ||
      contentType.includes("application/json") ||
      contentType.includes("application/xml") ||
      contentType.includes("text/xml") ||
      contentType === "";

    if (!isTextLike) {
      return {
        url,
        ok: false,
        error: `Unsupported content type (${contentType || "unknown"}). Only web pages / text can be read.`,
      };
    }

    const raw = await readCapped(res, MAX_BYTES);

    if (contentType.includes("application/json")) {
      const trimmed = raw.trim().slice(0, MAX_CONTENT_CHARS);
      return { url, ok: true, title: url, content: trimmed };
    }

    if (contentType.includes("text/plain")) {
      const trimmed = collapseWhitespace(raw).slice(0, MAX_CONTENT_CHARS);
      return { url, ok: true, title: url, content: trimmed };
    }

    const title =
      firstMatch(raw, /<title[^>]*>([\s\S]*?)<\/title>/i) ||
      metaContent(raw, "og:title") ||
      "";
    const description =
      metaContent(raw, "description") || metaContent(raw, "og:description") || "";

    const bodyMatch = raw.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
    const bodyHtml = bodyMatch ? bodyMatch[1] : raw;

    const content = htmlToStructuredText(bodyHtml).slice(0, MAX_CONTENT_CHARS);
    const links = extractLinks(bodyHtml, res.url || url);
    const images = extractImageAlts(bodyHtml);

    if (!title && !description && !content) {
      return { url, ok: false, error: "No readable content found on the page." };
    }

    return { url, ok: true, title, description, content, links, images };
  } catch (err) {
    if (signal?.aborted) throw new DOMException("The page read was cancelled.", "AbortError");
    const aborted = err instanceof Error && err.name === "AbortError";
    return {
      url,
      ok: false,
      error: aborted ? "Timed out while loading the page." : "Could not load the page.",
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abortFromCaller);
  }
}

async function readCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    const text = await res.text();
    return text.slice(0, maxBytes);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let out = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    out += decoder.decode(value, { stream: true });
    if (received >= maxBytes) {
      try {
        await reader.cancel();
      } catch {
        // ignore
      }
      break;
    }
  }
  out += decoder.decode();
  return out;
}

function renderPageBlock(page: PageRead): string {
  if (!page.ok) {
    return `Web page: ${page.url}\n(Could not read this link: ${page.error})`;
  }
  const parts: string[] = [`Web page: ${page.url}`];
  if (page.title) parts.push(`Title: ${page.title}`);
  if (page.description) parts.push(`Description: ${page.description}`);
  if (page.content) parts.push(`\nContent:\n${page.content}`);
  if (page.links && page.links.length > 0) {
    const list = page.links
      .slice(0, MAX_LINKS)
      .map((l) => `- ${l.text} -> ${l.href}`)
      .join("\n");
    parts.push(`\nLinks on the page (${page.links.length}):\n${list}`);
  }
  if (page.images && page.images.length > 0) {
    parts.push(`\nImages on the page (alt text):\n${page.images.map((a) => `- ${a}`).join("\n")}`);
  }
  return parts.join("\n");
}

export async function readUrlsFromText(text: string): Promise<string> {
  const urls = extractUrls(text).slice(0, MAX_URLS);
  if (urls.length === 0) return "";

  const pages = await Promise.all(urls.map((u) => readSinglePage(u)));
  const blocks = pages.map(renderPageBlock);

  return blocks.join("\n\n----------\n\n");
}

// --- Screenshot capture (added for vision-capable models) ---

export interface UrlScreenshot {
  url: string;
  base64Image: string;
}

export async function captureUrlScreenshot(url: string): Promise<UrlScreenshot | null> {
  if (!(await isSafeUrl(url))) {
    console.error("[screenshot] URL failed safety check:", url);
    return null;
  }

  const apiKey = process.env.SCREENSHOTONE_API_KEY;
  if (!apiKey) {
    console.error("[screenshot] SCREENSHOTONE_API_KEY is not set in environment");
    return null;
  }

  try {
    const screenshotUrl = new URL("https://api.screenshotone.com/take");
    screenshotUrl.searchParams.set("access_key", apiKey);
    screenshotUrl.searchParams.set("url", url);
    screenshotUrl.searchParams.set("format", "jpg");
    screenshotUrl.searchParams.set("viewport_width", "1280");
    screenshotUrl.searchParams.set("viewport_height", "900");
    screenshotUrl.searchParams.set("full_page", "false");
    screenshotUrl.searchParams.set("block_ads", "true");
    screenshotUrl.searchParams.set("block_cookie_banners", "true");
    screenshotUrl.searchParams.set("cache", "true");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);

    const res = await fetch(screenshotUrl.toString(), { signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      console.error("[screenshot] ScreenshotOne API error:", res.status, errBody.slice(0, 300));
      return null;
    }

    const arrayBuffer = await res.arrayBuffer();
    const base64 = Buffer.from(arrayBuffer).toString("base64");

    return {
      url,
      base64Image: `data:image/jpeg;base64,${base64}`,
    };
  } catch (err) {
    console.error("[screenshot] Exception during capture:", err);
    return null;
  }
}

export async function captureScreenshotsFromText(text: string): Promise<UrlScreenshot[]> {
  const urls = extractUrls(text).slice(0, MAX_URLS);
  if (urls.length === 0) return [];

  const results = await Promise.all(urls.map((u) => captureUrlScreenshot(u)));
  return results.filter((r): r is UrlScreenshot => r !== null);
}
