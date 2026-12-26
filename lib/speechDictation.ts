import { findDictationLanguage, matchDictationLanguage } from "./dictationLanguages";
import { getDictationText, type DictationText } from "./dictationText";

/** BCP-47 code of the chosen dictation language. */
export type SpeechDictationLang = string;

export type SpeechDictationStatus = "idle" | "starting" | "listening" | "error";

export type SpeechDictationErrorKind =
  | "unsupported"
  | "not-allowed"
  | "no-speech"
  | "audio-capture"
  | "network"
  | "aborted"
  | "language-not-supported"
  | "unknown";

export const DICTATION_WAVE_BAR_COUNT_DESKTOP = 28;
export const DICTATION_WAVE_MIN_HEIGHT = 4;
export const DICTATION_WAVE_MAX_HEIGHT = 28;

const SINHALA_CHAR_RE = /[\u0D80-\u0DFF]/;

/** The saved choice wins, then Sinhala text already in the draft, then the phone's language. */
export function detectDefaultDictationLang(
  navigatorLang?: string,
  existingText?: string,
  savedLang?: string | null
): SpeechDictationLang {
  const saved = findDictationLanguage(savedLang);
  if (saved) return saved;
  if (existingText && SINHALA_CHAR_RE.test(existingText)) return "si-LK";
  return matchDictationLanguage(navigatorLang) ?? "en-US";
}

export function getDictationLangShortLabel(lang: SpeechDictationLang): string {
  return lang === "si-LK" ? "සිං" : lang.split("-")[0].toUpperCase();
}

export function joinTranscriptChunks(chunks: string[]): string {
  let out = "";
  for (const raw of chunks) {
    const part = raw.trim();
    if (!part) continue;
    if (!out) {
      out = part;
    } else if (/^[,.;:!?%)}\]]/.test(part)) {
      out += part;
    } else {
      out += ` ${part}`;
    }
  }
  return out;
}

export function mergeDictationTranscript(
  baseText: string,
  finalTranscript: string,
  interimTranscript = ""
): string {
  const spoken = joinTranscriptChunks([finalTranscript, interimTranscript]);
  if (!spoken) return baseText;
  if (!baseText) return spoken;
  const needsSpace = !/\s$/.test(baseText);
  return needsSpace ? `${baseText} ${spoken}` : `${baseText}${spoken}`;
}

export function formatDictationTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function mapSpeechErrorKind(errorCode?: string): SpeechDictationErrorKind {
  switch (errorCode) {
    case "not-allowed":
    case "service-not-allowed":
      return "not-allowed";
    case "no-speech":
      return "no-speech";
    case "audio-capture":
      return "audio-capture";
    case "network":
      return "network";
    case "aborted":
      return "aborted";
    case "unsupported":
      return "unsupported";
    case "language-not-supported":
      return "language-not-supported";
    default:
      return "unknown";
  }
}

export function isRecoverableSpeechError(kind: SpeechDictationErrorKind): boolean {
  return kind === "no-speech" || kind === "network" || kind === "audio-capture" || kind === "unknown";
}

const ERROR_TEXT_KEY: Record<SpeechDictationErrorKind, keyof DictationText> = {
  unsupported: "unsupported",
  "not-allowed": "notAllowed",
  "audio-capture": "noMic",
  network: "network",
  "no-speech": "noSpeech",
  aborted: "aborted",
  "language-not-supported": "language",
  unknown: "unknown",
};

export function getSpeechErrorMessage(kind: SpeechDictationErrorKind, lang: SpeechDictationLang): string {
  return getDictationText(lang)[ERROR_TEXT_KEY[kind]];
}

export function getDictationStatusText(
  status: SpeechDictationStatus,
  lang: SpeechDictationLang,
  hasTranscript: boolean
): string {
  const text = getDictationText(lang);
  if (status === "starting") return text.starting;
  return hasTranscript ? text.listening : text.speakNow;
}

/**
 * Maps raw frequency bins (0..255) into a symmetrical, center-weighted waveform
 * where louder vocal energy peaks near the middle bars and tapers smoothly outward.
 */
export function computeWaveBarHeights(
  frequencyData: ArrayLike<number>,
  barCount: number,
  minHeight = DICTATION_WAVE_MIN_HEIGHT,
  maxHeight = DICTATION_WAVE_MAX_HEIGHT
): number[] {
  const safeCount = Math.max(1, Math.floor(barCount));
  const half = (safeCount - 1) / 2;
  const binLen = frequencyData.length;

  return Array.from({ length: safeCount }, (_, i) => {
    const distFromCenter = half === 0 ? 0 : Math.abs(i - half) / half;
    const envelope = Math.pow(Math.max(0.18, 1 - distFromCenter * 0.72), 1.15);

    if (binLen === 0) return minHeight;

    // Sample lower/mid vocal bands more densely near center
    const binIdx = Math.min(binLen - 1, Math.floor(distFromCenter * Math.min(binLen - 1, Math.max(1, Math.floor(binLen * 0.78)))));
    const neighborIdx = Math.min(binLen - 1, binIdx + 1);
    const avgBin = ((frequencyData[binIdx] ?? 0) + (frequencyData[neighborIdx] ?? 0)) / 2;
    const normalized = Math.min(1, Math.max(0, avgBin / 215));
    const curved = Math.pow(normalized, 0.85) * envelope;

    return Math.round((minHeight + curved * (maxHeight - minHeight)) * 10) / 10;
  });
}

/**
 * Generates an organic, center-weighted breathing / speech-reactive waveform
 * when direct AudioContext sampling is unavailable or intentionally skipped (e.g., mobile Safari).
 */
export function computeFallbackWaveLevels(
  phase: number,
  barCount: number,
  minHeight = DICTATION_WAVE_MIN_HEIGHT,
  maxHeight = DICTATION_WAVE_MAX_HEIGHT,
  energy = 0.25
): number[] {
  const safeCount = Math.max(1, Math.floor(barCount));
  const half = (safeCount - 1) / 2;
  const clampedEnergy = Math.min(1, Math.max(0.12, energy));

  return Array.from({ length: safeCount }, (_, i) => {
    const distFromCenter = half === 0 ? 0 : Math.abs(i - half) / half;
    const envelope = Math.pow(Math.max(0.2, 1 - distFromCenter * 0.76), 1.1);

    const w1 = Math.sin(phase * 3.1 + i * 0.62) * 0.5 + 0.5;
    const w2 = Math.sin(phase * 5.2 - i * 0.41) * 0.5 + 0.5;
    const w3 = Math.cos(phase * 2.1 + i * 0.95) * 0.5 + 0.5;
    const wave = w1 * 0.48 + w2 * 0.32 + w3 * 0.2;

    const amplitude = wave * clampedEnergy * envelope;
    const height = minHeight + amplitude * (maxHeight - minHeight);
    return Math.round(height * 10) / 10;
  });
}
