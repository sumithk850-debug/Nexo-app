export type SpeechDictationLang = "en-US" | "si-LK";

export type SpeechDictationStatus = "idle" | "starting" | "listening" | "error";

export type SpeechDictationErrorKind =
  | "unsupported"
  | "not-allowed"
  | "no-speech"
  | "audio-capture"
  | "network"
  | "aborted"
  | "unknown";

export const DICTATION_WAVE_BAR_COUNT_DESKTOP = 28;
export const DICTATION_WAVE_MIN_HEIGHT = 4;
export const DICTATION_WAVE_MAX_HEIGHT = 28;

const SINHALA_CHAR_RE = /[\u0D80-\u0DFF]/;

export function detectDefaultDictationLang(
  navigatorLang?: string,
  existingText?: string
): SpeechDictationLang {
  if (existingText && SINHALA_CHAR_RE.test(existingText)) {
    return "si-LK";
  }
  if (navigatorLang && navigatorLang.toLowerCase().startsWith("si")) {
    return "si-LK";
  }
  return "en-US";
}

export function getNextDictationLang(current: SpeechDictationLang): SpeechDictationLang {
  return current === "si-LK" ? "en-US" : "si-LK";
}

export function getDictationLangShortLabel(lang: SpeechDictationLang): string {
  return lang === "si-LK" ? "සිං" : "EN";
}

export function getDictationLangName(lang: SpeechDictationLang): string {
  return lang === "si-LK" ? "Sinhala" : "English";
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
    default:
      return "unknown";
  }
}

export function isRecoverableSpeechError(kind: SpeechDictationErrorKind): boolean {
  return kind === "no-speech" || kind === "network" || kind === "audio-capture" || kind === "unknown";
}

export function getSpeechErrorMessage(
  kind: SpeechDictationErrorKind,
  lang: SpeechDictationLang
): string {
  if (lang === "si-LK") {
    switch (kind) {
      case "unsupported":
        return "මෙම බ්‍රවුසරය Speech-to-Text සඳහා සහය නොදක්වයි. Chrome, Edge හෝ Safari භාවිත කරන්න.";
      case "not-allowed":
        return "මයික්‍රොෆෝන් අවසරය ලබා දී නැත. බ්‍රවුසර් සැකසුම් වලින් මයික් අවසරය ලබා දී නැවත උත්සාහ කරන්න.";
      case "audio-capture":
        return "මයික්‍රොෆෝනය හඳුනාගත නොහැක. එය සම්බන්ධ කර ඇත්දැයි පරීක්ෂා කරන්න.";
      case "network":
        return "කථන හඳුනාගැනීමේ සේවාවට සම්බන්ධ වීමට නොහැකි විය. අන්තර්ජාල සම්බන්ධතාවය පරීක්ෂා කරන්න.";
      case "no-speech":
        return "කථනයක් හඳුනා නොගැණිනි. නැවත උත්සාහ කර පැහැදිලිව කතා කරන්න.";
      case "aborted":
        return "හඬ පටිගත කිරීම නතර විය.";
      default:
        return "හඬ හඳුනාගැනීමේ ගැටලුවක් ඇති විය. කරුණාකර නැවත උත්සාහ කරන්න.";
    }
  }

  switch (kind) {
    case "unsupported":
      return "Speech-to-text isn't supported in this browser. Try Chrome, Edge, or Safari.";
    case "not-allowed":
      return "Microphone permission was blocked. Allow microphone access in your browser settings and try again.";
    case "audio-capture":
      return "No microphone was detected. Check your audio input device and retry.";
    case "network":
      return "Couldn't reach the speech recognition service. Check your connection and retry.";
    case "no-speech":
      return "Didn't catch any speech. Tap retry and speak closer to your microphone.";
    case "aborted":
      return "Voice dictation was interrupted.";
    default:
      return "Something went wrong with voice dictation. Please try again.";
  }
}

export function getDictationStatusText(
  status: SpeechDictationStatus,
  lang: SpeechDictationLang,
  hasTranscript: boolean
): string {
  if (lang === "si-LK") {
    if (status === "starting") return "මයික් සූදානම් වෙමින්…";
    return hasTranscript ? "සවන් දෙමින්…" : "සවන් දෙමින්… දැන් කතා කරන්න";
  }
  if (status === "starting") return "Starting microphone…";
  return hasTranscript ? "Listening…" : "Listening… speak now";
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
