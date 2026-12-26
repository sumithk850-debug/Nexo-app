import type { MediaImage } from "./researchMedia";

export interface ImageVerdict { relevant: boolean; shows: string }

/** Only verdicts for pictures that were really sent are accepted. */
export function parseImageVerdicts(raw: string, sent: readonly number[]): Map<number, ImageVerdict> {
  const verdicts = new Map<number, ImageVerdict>();
  try {
    const list = JSON.parse(raw.slice(raw.indexOf("["), raw.lastIndexOf("]") + 1)) as unknown;
    if (!Array.isArray(list)) return verdicts;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const { n, relevant, shows } = item as Record<string, unknown>;
      if (typeof n !== "number" || !sent.includes(n) || typeof relevant !== "boolean") continue;
      verdicts.set(n, { relevant, shows: typeof shows === "string" ? shows.replace(/\s+/g, " ").trim().slice(0, 160) : "" });
    }
  } catch { /* An unreadable answer checks nothing. */ }
  return verdicts;
}

export function applyImageVerdicts(images: MediaImage[], verdicts: Map<number, ImageVerdict>): MediaImage[] {
  return images.flatMap((image, index) => {
    const verdict = verdicts.get(index + 1);
    if (!verdict) return [image];
    if (!verdict.relevant) return [];
    return [{ ...image, ...(verdict.shows ? { description: "Seen: " + verdict.shows } : {}) }];
  });
}
