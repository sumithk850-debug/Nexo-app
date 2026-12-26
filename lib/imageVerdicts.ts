import type { MediaImage } from "./researchMedia";

export interface ImageVerdict {
  relevant: boolean;
  shows: string;
  quality?: number;
  watermarked?: boolean;
}

/** Only verdicts for pictures that were really sent are accepted. */
export function parseImageVerdicts(raw: string, sent: readonly number[]): Map<number, ImageVerdict> {
  const verdicts = new Map<number, ImageVerdict>();
  try {
    const start = raw.indexOf("[");
    const end = raw.lastIndexOf("]");
    if (start === -1 || end <= start) return verdicts;
    const list = JSON.parse(raw.slice(start, end + 1)) as unknown;
    if (!Array.isArray(list)) return verdicts;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const { n, relevant, shows, quality, watermarked } = item as Record<string, unknown>;
      if (typeof n !== "number" || !sent.includes(n) || typeof relevant !== "boolean") continue;
      const cleanQuality =
        typeof quality === "number" && Number.isFinite(quality)
          ? Math.max(1, Math.min(5, Math.round(quality)))
          : undefined;
      verdicts.set(n, {
        relevant,
        shows: typeof shows === "string" ? shows.replace(/\s+/g, " ").trim().slice(0, 160) : "",
        ...(cleanQuality !== undefined ? { quality: cleanQuality } : {}),
        ...(typeof watermarked === "boolean" ? { watermarked } : {}),
      });
    }
  } catch { /* An unreadable answer checks nothing. */ }
  return verdicts;
}

export function applyImageVerdicts(images: MediaImage[], verdicts: Map<number, ImageVerdict>): MediaImage[] {
  const kept: Array<{ image: MediaImage; rank: number; index: number }> = [];
  images.forEach((image, index) => {
    const verdict = verdicts.get(index + 1);
    if (!verdict) {
      kept.push({ image, rank: 0, index });
      return;
    }
    if (!verdict.relevant || verdict.watermarked === true || verdict.quality === 1) return;
    const updated = { ...image, ...(verdict.shows ? { description: "Seen: " + verdict.shows } : {}) };
    kept.push({ image: updated, rank: verdict.quality ?? 3, index });
  });
  kept.sort((a, b) => (b.rank - a.rank) || (a.index - b.index));
  return kept.map((entry) => entry.image);
}
