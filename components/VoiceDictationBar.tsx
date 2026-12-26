"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, Check, Globe, Mic, RotateCcw, X } from "lucide-react";
import {
  formatDictationTimer,
  getDictationLangShortLabel,
  getDictationStatusText,
  getSpeechErrorMessage,
  isRecoverableSpeechError,
  type SpeechDictationErrorKind,
  type SpeechDictationLang,
  type SpeechDictationStatus,
} from "@/lib/speechDictation";
import { DICTATION_LANGUAGES, searchDictationLanguages } from "@/lib/dictationLanguages";
import { getDictationText } from "@/lib/dictationText";

interface VoiceDictationBarProps {
  status: SpeechDictationStatus;
  lang: SpeechDictationLang;
  finalTranscript: string;
  interimTranscript: string;
  elapsedSeconds: number;
  errorKind: SpeechDictationErrorKind | null;
  waveLevels: number[];
  onCancel: () => void;
  onDone: () => void;
  onRetry: () => void;
  onSelectLang: (lang: SpeechDictationLang) => void;
  onDismissError: () => void;
  onOpenLiveTalk?: () => void;
}

export function VoiceDictationBar({
  status,
  lang,
  finalTranscript,
  interimTranscript,
  elapsedSeconds,
  errorKind,
  waveLevels,
  onCancel,
  onDone,
  onRetry,
  onSelectLang,
  onDismissError,
  onOpenLiveTalk,
}: VoiceDictationBarProps) {
  const transcriptBoxRef = useRef<HTMLDivElement>(null);
  const hasTranscript = Boolean(finalTranscript || interimTranscript);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState("");
  const text = getDictationText(lang);
  const langName = DICTATION_LANGUAGES.find(([code]) => code === lang)?.[1] ?? lang;

  const languageButton = (
    <button
      type="button"
      onClick={() => {
        setQuery("");
        setPickerOpen((open) => !open);
      }}
      aria-expanded={pickerOpen}
      aria-label={`${text.choose}: ${langName}`}
      title={`${text.choose}: ${langName}`}
      className="inline-flex min-h-8 flex-shrink-0 items-center gap-1 rounded-full border border-edge bg-panel/90 px-2.5 text-[11px] font-bold tracking-wide text-ink-muted transition hover:border-cyan/50 hover:text-cyan active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60 sm:min-h-7 sm:px-2.5"
    >
      <Globe className="h-3 w-3 text-cyan" aria-hidden="true" />
      <span>{getDictationLangShortLabel(lang)}</span>
    </button>
  );

  const picker = pickerOpen ? (
    <div className="w-full rounded-xl border border-edge bg-panel/95 p-2">
      <input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={text.search}
        aria-label={text.search}
        className="mb-1.5 w-full rounded-lg border border-edge bg-void/60 px-2.5 py-1.5 text-sm text-ink placeholder:text-ink-faint focus:border-cyan/50 focus:outline-none"
      />
      <ul role="listbox" aria-label={text.choose} className="custom-scrollbar max-h-48 overflow-y-auto">
        {searchDictationLanguages(query).map(([code, name]) => (
          <li key={code}>
            <button
              type="button"
              role="option"
              aria-selected={code === lang}
              onClick={() => {
                setPickerOpen(false);
                onSelectLang(code);
              }}
              className={`flex min-h-10 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-sm transition hover:bg-cyan/10 ${code === lang ? "font-semibold text-cyan" : "text-ink"}`}
            >
              <span dir="auto">{name}</span>
              {code === lang && <Check className="h-4 w-4 flex-shrink-0" aria-hidden="true" />}
            </button>
          </li>
        ))}
      </ul>
    </div>
  ) : null;

  useEffect(() => {
    const el = transcriptBoxRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [finalTranscript, interimTranscript]);

  if (status === "error" && errorKind) {
    const recoverable = isRecoverableSpeechError(errorKind);
    const errorMessage = getSpeechErrorMessage(errorKind, lang);
    const showLiveFallback = errorKind === "unsupported" && Boolean(onOpenLiveTalk);

    return (
      <div
        role="alert"
        aria-live="polite"
        className="flex flex-col gap-2.5 rounded-2xl border border-rose-400/30 bg-rose-500/[0.08] px-3 py-2.5 motion-safe:animate-[kvx-dictation-in_0.2s_cubic-bezier(0.16,1,0.3,1)] sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
      >
        <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
          <span className="mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-xl border border-rose-400/25 bg-rose-500/15 text-rose-400 sm:mt-0">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
          </span>
          <p className="min-w-0 text-xs font-medium leading-relaxed text-ink">
            {errorMessage}
          </p>
        </div>

        <div className="flex flex-shrink-0 items-center justify-end gap-1.5">
          {errorKind !== "unsupported" && languageButton}
          {showLiveFallback && (
            <button
              type="button"
              onClick={() => {
                onDismissError();
                onOpenLiveTalk?.();
              }}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-cyan/35 bg-cyan/10 px-3 text-xs font-semibold text-cyan transition hover:bg-cyan/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60"
            >
              <Mic className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Live Talk</span>
            </button>
          )}
          {recoverable && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-edge bg-panel px-3 text-xs font-semibold text-ink transition hover:border-cyan/45 hover:text-cyan focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{text.retry}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onDismissError}
            aria-label="Dismiss voice error"
            className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl border border-edge bg-panel/80 text-ink-muted transition hover:border-rose-400/40 hover:text-rose-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        {picker}
      </div>
    );
  }

  const statusText = getDictationStatusText(status, lang, hasTranscript);
  const formattedTime = formatDictationTimer(elapsedSeconds);
  const barCount = waveLevels.length;

  return (
    <div
      role="region"
      aria-label="Voice dictation"
      className="flex flex-col gap-2.5 rounded-2xl border border-cyan/30 bg-void/50 p-2.5 shadow-[inset_0_1px_0_rgb(var(--color-cyan)/0.08)] motion-safe:animate-[kvx-dictation-in_0.22s_cubic-bezier(0.16,1,0.3,1)] sm:gap-2 sm:p-3"
    >
      {/* Top row: Live transcript / status prompt */}
      <div className="flex items-start justify-between gap-2">
        <div
          ref={transcriptBoxRef}
          aria-live="polite"
          className="min-h-[1.75rem] max-h-24 flex-1 overflow-y-auto px-0.5 py-0.5 text-sm leading-relaxed custom-scrollbar sm:max-h-28"
        >
          {hasTranscript ? (
            <p dir="auto" className="whitespace-pre-wrap break-words font-medium text-ink">
              {finalTranscript && <span>{finalTranscript}</span>}
              {finalTranscript && interimTranscript && " "}
              {interimTranscript && (
                <span className="italic text-cyan/90">{interimTranscript}</span>
              )}
              <span
                aria-hidden="true"
                className="ml-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] rounded-full bg-cyan motion-safe:animate-[kvx-dictation-caret_0.9s_steps(2,start)_infinite]"
              />
            </p>
          ) : (
            <div className="flex items-center gap-2 text-xs font-medium text-ink-muted sm:text-[13px]">
              <span className="relative flex h-2.5 w-2.5 flex-shrink-0 items-center justify-center">
                <span className="absolute inline-flex h-full w-full rounded-full bg-cyan/60 motion-safe:animate-[kvx-dictation-ring_1.4s_ease-out_infinite]" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-cyan shadow-[0_0_8px_rgb(var(--color-cyan)/0.8)]" />
              </span>
              <span className="truncate">{statusText}</span>
            </div>
          )}
        </div>

        {languageButton}
      </div>

      {picker}

      {/* Bottom row: Cancel | Live Wave Capsule + Timer | Done */}
      <div className="flex items-center gap-2 sm:gap-2.5">
        <button
          type="button"
          onClick={onCancel}
          aria-label="Cancel voice dictation"
          title="Cancel (Esc)"
          className="inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-edge bg-panel/90 text-ink-muted transition hover:border-rose-400/45 hover:bg-rose-500/10 hover:text-rose-400 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60 sm:h-9 sm:w-9"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="flex h-11 min-w-0 flex-1 items-center justify-between gap-2.5 overflow-hidden rounded-full border border-cyan/25 bg-gradient-to-r from-cyan/[0.04] via-cyan/[0.11] to-cyan/[0.04] px-3 shadow-[0_0_20px_rgb(var(--color-cyan)/0.08)] sm:h-9 sm:gap-3 sm:px-4">
          {/* Animated waveform bars */}
          <div
            aria-hidden="true"
            className="flex h-full min-w-0 flex-1 items-center justify-center gap-[2.5px] sm:gap-[3px]"
          >
            {waveLevels.map((height, index) => {
              // Hide the outermost 4 bars on very narrow mobile screens so spacing stays airy and crisp.
              const isOuter = index < 4 || index >= barCount - 4;
              return (
                <span
                  key={index}
                  className={`w-[3px] flex-shrink-0 rounded-full bg-gradient-to-t from-cyan-dim via-cyan to-cyan-glow shadow-[0_0_6px_rgb(var(--color-cyan)/0.45)] transition-[height,opacity] duration-75 ease-out ${
                    isOuter ? "hidden min-[400px]:inline-block" : "inline-block"
                  }`}
                  style={{
                    height: `${Math.max(4, Math.min(28, height))}px`,
                    opacity: height > 7 ? 1 : 0.62,
                  }}
                />
              );
            })}
          </div>

          {/* Elapsed recording timer */}
          <span
            aria-label={`Recording time ${formattedTime}`}
            className="flex-shrink-0 font-mono text-[11px] font-semibold tabular-nums tracking-tight text-cyan"
          >
            {formattedTime}
          </span>
        </div>

        <button
          type="button"
          onClick={onDone}
          aria-label="Done dictating and keep text"
          title="Insert text"
          className="inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-cyan text-void shadow-[0_0_16px_rgb(var(--color-cyan)/0.3)] transition hover:scale-[1.04] hover:shadow-[0_0_20px_rgb(var(--color-cyan)/0.45)] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60 sm:h-9 sm:w-9"
        >
          <Check className="h-4 w-4" strokeWidth={2.75} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
