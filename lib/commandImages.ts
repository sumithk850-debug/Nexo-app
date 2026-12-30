/**
 * Screenshots reported by the isolated runner. The runner is trusted only as far as its one-time job token, so
 * every picture is validated here before it is stored or shown: type by magic bytes, hard size caps, a fixed
 * viewport vocabulary, and a bounded number per job.
 */
export const MAX_IMAGES_PER_JOB = 6;
export const MAX_IMAGE_BYTES = 340_000;
export const MAX_IMAGE_BASE64_CHARS = 460_000;
export const IMAGE_VIEWPORTS = ["mobile", "tablet", "desktop"] as const;
export type ImageViewport = (typeof IMAGE_VIEWPORTS)[number];

export type ValidRunnerImage = {
  name: string;
  path: string;
  viewport: ImageViewport;
  mime: "image/jpeg" | "image/png";
  width: number;
  height: number;
  bytes: number;
  data: string;
};

export type JobImageInfo = {
  n: number;
  name: string;
  path: string;
  viewport: ImageViewport;
  mime: "image/jpeg" | "image/png";
  width: number;
  height: number;
  bytes: number;
};

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export function detectImageMime(bytes: Uint8Array): "image/jpeg" | "image/png" | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  return null;
}

/** Supports WebP too (used for live browser frames to cut bandwidth by 25–40%). */
export function detectFrameMime(bytes: Uint8Array): "image/jpeg" | "image/webp" | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes.length > 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && // RIFF
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50 // WEBP
  ) return "image/webp";
  return null;
}

function clampDimension(value: unknown): number {
  const number = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : 0;
  return Math.max(0, Math.min(number, 5000));
}

/** Returns the cleaned image, or null when the event is not an acceptable picture. */
export function validateRunnerImage(raw: unknown): ValidRunnerImage | null {
  if (!raw || typeof raw !== "object") return null;
  const event = raw as Record<string, unknown>;
  if (event.type !== "image" || typeof event.data !== "string") return null;
  if (event.data.length < 16 || event.data.length > MAX_IMAGE_BASE64_CHARS || !BASE64.test(event.data)) return null;
  const bytes = Buffer.from(event.data, "base64");
  if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) return null;
  const mime = detectImageMime(bytes);
  // The declared type never wins over the real bytes; a mismatch is rejected rather than trusted.
  if (!mime || (typeof event.mime === "string" && event.mime !== mime)) return null;
  const viewport = IMAGE_VIEWPORTS.find((item) => item === event.viewport);
  if (!viewport) return null;
  const path = typeof event.path === "string" && /^\/(?!\/)[A-Za-z0-9._~\-\/%?=&]{0,220}$/.test(event.path) ? event.path : "/";
  const name = typeof event.name === "string" ? event.name.replace(/[^A-Za-z0-9._ \-\/]/g, "").trim().slice(0, 80) : "";
  return {
    name: name || `${viewport} ${path}`,
    path,
    viewport,
    mime,
    width: clampDimension(event.width),
    height: clampDimension(event.height),
    bytes: bytes.length,
    data: event.data,
  };
}
