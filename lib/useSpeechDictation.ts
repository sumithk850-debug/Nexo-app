"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  DICTATION_WAVE_BAR_COUNT_DESKTOP,
  DICTATION_WAVE_MIN_HEIGHT,
  computeFallbackWaveLevels,
  computeWaveBarHeights,
  detectDefaultDictationLang,
  joinTranscriptChunks,
  mapSpeechErrorKind,
  mergeDictationTranscript,
  type SpeechDictationErrorKind,
  type SpeechDictationLang,
  type SpeechDictationStatus,
} from "./speechDictation";

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: BrowserSpeechRecognitionResult;
  };
}

interface BrowserSpeechRecognitionErrorEvent {
  error?: string;
  message?: string;
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onsoundstart: (() => void) | null;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognition;

interface SpeechWindow extends Window {
  SpeechRecognition?: BrowserSpeechRecognitionCtor;
  webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
  webkitAudioContext?: typeof AudioContext;
}

const MAX_SILENT_RESTARTS = 4;
const EMPTY_WAVE = Array<number>(DICTATION_WAVE_BAR_COUNT_DESKTOP).fill(DICTATION_WAVE_MIN_HEIGHT);

function getSpeechRecognitionCtor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as SpeechWindow;
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function isMobileBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent);
}

export interface UseSpeechDictationOptions {
  onTranscriptChange: (nextValue: string) => void;
  onCommit?: (committedText: string) => void;
}

export interface SpeechDictationController {
  status: SpeechDictationStatus;
  isOpen: boolean;
  isListening: boolean;
  lang: SpeechDictationLang;
  finalTranscript: string;
  interimTranscript: string;
  elapsedSeconds: number;
  errorKind: SpeechDictationErrorKind | null;
  waveLevels: number[];
  start: (initialDraft: string) => void;
  stop: () => string;
  cancel: () => void;
  retry: () => void;
  selectLang: (lang: SpeechDictationLang) => void;
  dismissError: () => void;
}

const SAVED_LANG_KEY = "kyvorix:dictationLang";

function readSavedLang(): string | null {
  try {
    return window.localStorage.getItem(SAVED_LANG_KEY);
  } catch {
    return null;
  }
}

export function useSpeechDictation({
  onTranscriptChange,
  onCommit,
}: UseSpeechDictationOptions): SpeechDictationController {
  const [status, setStatus] = useState<SpeechDictationStatus>("idle");
  const [lang, setLang] = useState<SpeechDictationLang>("en-US");
  const [finalTranscript, setFinalTranscript] = useState("");
  const [interimTranscript, setInterimTranscript] = useState("");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [errorKind, setErrorKind] = useState<SpeechDictationErrorKind | null>(null);
  const [waveLevels, setWaveLevels] = useState<number[]>(EMPTY_WAVE);

  const onTranscriptChangeRef = useRef(onTranscriptChange);
  const onCommitRef = useRef(onCommit);
  onTranscriptChangeRef.current = onTranscriptChange;
  onCommitRef.current = onCommit;

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);
  const timerRef = useRef<number | null>(null);
  const restartTimeoutRef = useRef<number | null>(null);

  const shouldRunRef = useRef(false);
  const langRef = useRef<SpeechDictationLang>("en-US");
  const baseDraftRef = useRef("");
  const committedFinalRef = useRef("");
  const sessionFinalRef = useRef("");
  const sessionInterimRef = useRef("");
  const silentRestartsRef = useRef(0);
  const speechEnergyRef = useRef(0.22);
  const phaseRef = useRef(0);
  const hasRealAudioRef = useRef(false);
  const lastFrameTimeRef = useRef(0);
  const lastWavePushRef = useRef(0);
  const sessionIdRef = useRef(0);

  const stopWaveLoop = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    hasRealAudioRef.current = false;
    analyserRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {}
      });
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setWaveLevels(EMPTY_WAVE);
  }, []);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const clearRestartTimeout = useCallback(() => {
    if (restartTimeoutRef.current !== null) {
      window.clearTimeout(restartTimeoutRef.current);
      restartTimeoutRef.current = null;
    }
  }, []);

  const detachAndStopRecognition = useCallback((mode: "stop" | "abort") => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (!rec) return;
    rec.onstart = null;
    rec.onspeechstart = null;
    rec.onsoundstart = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    try {
      if (mode === "abort") rec.abort();
      else rec.stop();
    } catch {}
  }, []);

  const startWaveLoop = useCallback((activeSessionId: number) => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    lastFrameTimeRef.current = performance.now();
    lastWavePushRef.current = 0;

    const freqData = new Uint8Array(32);

    const tick = (now: number) => {
      if (sessionIdRef.current !== activeSessionId || !shouldRunRef.current) {
        rafRef.current = 0;
        return;
      }

      const dt = Math.min(0.1, Math.max(0.008, (now - lastFrameTimeRef.current) / 1000));
      lastFrameTimeRef.current = now;
      phaseRef.current += dt * (1.5 + speechEnergyRef.current * 2.2);

      // Smoothly decay speech impulse so waves swell while speaking and relax between words
      speechEnergyRef.current = Math.max(0.22, speechEnergyRef.current - dt * 0.95);

      // Cap React updates to ~24fps for silky animation without excessive re-renders on mobile
      if (now - lastWavePushRef.current >= 42) {
        lastWavePushRef.current = now;
        const analyser = analyserRef.current;
        if (hasRealAudioRef.current && analyser) {
          analyser.getByteFrequencyData(freqData);
          const avg =
            freqData.reduce((sum, v) => sum + v, 0) / Math.max(1, freqData.length);
          if (avg > 4) {
            speechEnergyRef.current = Math.max(speechEnergyRef.current, Math.min(1, avg / 95));
            setWaveLevels(computeWaveBarHeights(freqData, DICTATION_WAVE_BAR_COUNT_DESKTOP));
          } else {
            setWaveLevels(
              computeFallbackWaveLevels(
                phaseRef.current,
                DICTATION_WAVE_BAR_COUNT_DESKTOP,
                undefined,
                undefined,
                speechEnergyRef.current
              )
            );
          }
        } else {
          setWaveLevels(
            computeFallbackWaveLevels(
              phaseRef.current,
              DICTATION_WAVE_BAR_COUNT_DESKTOP,
              undefined,
              undefined,
              speechEnergyRef.current
            )
          );
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }, []);

  const attachDesktopMicAnalyser = useCallback(async (activeSessionId: number) => {
    // Skip competing getUserMedia on mobile browsers where concurrent capture can abort SpeechRecognition.
    if (isMobileBrowser()) return;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return;
    if (streamRef.current || audioCtxRef.current) return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (sessionIdRef.current !== activeSessionId || !shouldRunRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const win = window as SpeechWindow;
      const AudioCtx = window.AudioContext || win.webkitAudioContext;
      if (!AudioCtx) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const audioCtx = new AudioCtx();
      if (audioCtx.state === "suspended") {
        await audioCtx.resume().catch(() => {});
      }
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);

      streamRef.current = stream;
      audioCtxRef.current = audioCtx;
      analyserRef.current = analyser;
      hasRealAudioRef.current = true;
    } catch {
      // Fallback organic wave animation continues seamlessly if audio analyser isn't available.
      hasRealAudioRef.current = false;
    }
  }, []);

  const emitCombinedTranscript = useCallback((finalPart: string, interimPart: string) => {
    setFinalTranscript(finalPart);
    setInterimTranscript(interimPart);
    const merged = mergeDictationTranscript(baseDraftRef.current, finalPart, interimPart);
    onTranscriptChangeRef.current(merged);
    return merged;
  }, []);

  const launchRecognition = useCallback(
    (activeSessionId: number, targetLang: SpeechDictationLang) => {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        shouldRunRef.current = false;
        stopTimer();
        stopWaveLoop();
        setErrorKind("unsupported");
        setStatus("error");
        return;
      }

      detachAndStopRecognition("abort");

      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.lang = targetLang;
      sessionFinalRef.current = "";
      sessionInterimRef.current = "";

      rec.onstart = () => {
        if (sessionIdRef.current !== activeSessionId || !shouldRunRef.current) return;
        setStatus("listening");
        setErrorKind(null);
        void attachDesktopMicAnalyser(activeSessionId);
      };

      rec.onsoundstart = () => {
        speechEnergyRef.current = Math.max(speechEnergyRef.current, 0.55);
      };

      rec.onspeechstart = () => {
        silentRestartsRef.current = 0;
        speechEnergyRef.current = Math.max(speechEnergyRef.current, 0.85);
      };

      rec.onresult = (event) => {
        if (sessionIdRef.current !== activeSessionId || !shouldRunRef.current) return;
        silentRestartsRef.current = 0;
        speechEnergyRef.current = Math.min(1, speechEnergyRef.current + 0.42);

        const finalChunks: string[] = [];
        const interimChunks: string[] = [];

        // Rebuild full session final + interim lists from index 0 to avoid Android Chrome duplicate final chunks.
        for (let i = 0; i < event.results.length; i++) {
          const result = event.results[i];
          const text = result?.[0]?.transcript ?? "";
          if (!text) continue;
          if (result.isFinal) finalChunks.push(text);
          else interimChunks.push(text);
        }

        const nextSessionFinal = joinTranscriptChunks(finalChunks);
        const nextSessionInterim = joinTranscriptChunks(interimChunks);
        sessionFinalRef.current = nextSessionFinal;
        sessionInterimRef.current = nextSessionInterim;

        const combinedFinal = joinTranscriptChunks([committedFinalRef.current, nextSessionFinal]);
        emitCombinedTranscript(combinedFinal, nextSessionInterim);
      };

      rec.onerror = (event) => {
        if (sessionIdRef.current !== activeSessionId || !shouldRunRef.current) return;
        const kind = mapSpeechErrorKind(event?.error);

        // Ignore transient no-speech / abort while restarting or switching language.
        if (kind === "no-speech") {
          silentRestartsRef.current += 1;
          if (silentRestartsRef.current >= MAX_SILENT_RESTARTS) {
            shouldRunRef.current = false;
            clearRestartTimeout();
            stopTimer();
            stopWaveLoop();
            detachAndStopRecognition("abort");
            setErrorKind("no-speech");
            setStatus("error");
          }
          return;
        }
        if (kind === "aborted") {
          return;
        }

        shouldRunRef.current = false;
        clearRestartTimeout();
        stopTimer();
        stopWaveLoop();
        detachAndStopRecognition("abort");
        setErrorKind(kind);
        setStatus("error");
      };

      rec.onend = () => {
        if (sessionIdRef.current !== activeSessionId) return;
        // Fold this session's finalized speech cleanly into committedFinal before any restart.
        if (sessionFinalRef.current) {
          committedFinalRef.current = joinTranscriptChunks([
            committedFinalRef.current,
            sessionFinalRef.current,
          ]);
          sessionFinalRef.current = "";
          sessionInterimRef.current = "";
          emitCombinedTranscript(committedFinalRef.current, "");
        }

        if (!shouldRunRef.current) return;

        if (silentRestartsRef.current >= MAX_SILENT_RESTARTS) {
          shouldRunRef.current = false;
          stopTimer();
          stopWaveLoop();
          setErrorKind("no-speech");
          setStatus("error");
          return;
        }

        silentRestartsRef.current += 1;
        clearRestartTimeout();
        restartTimeoutRef.current = window.setTimeout(() => {
          restartTimeoutRef.current = null;
          if (sessionIdRef.current === activeSessionId && shouldRunRef.current) {
            launchRecognition(activeSessionId, langRef.current);
          }
        }, 160);
      };

      recognitionRef.current = rec;
      try {
        rec.start();
      } catch {
        shouldRunRef.current = false;
        stopTimer();
        stopWaveLoop();
        detachAndStopRecognition("abort");
        setErrorKind("unknown");
        setStatus("error");
      }
    },
    [attachDesktopMicAnalyser, clearRestartTimeout, detachAndStopRecognition, emitCombinedTranscript, stopTimer, stopWaveLoop]
  );

  const startTimer = useCallback((activeSessionId: number) => {
    stopTimer();
    const startedAt = Date.now();
    setElapsedSeconds(0);
    timerRef.current = window.setInterval(() => {
      if (sessionIdRef.current !== activeSessionId || !shouldRunRef.current) {
        stopTimer();
        return;
      }
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
  }, [stopTimer]);

  const start = useCallback(
    (initialDraft: string) => {
      clearRestartTimeout();
      const nextSessionId = sessionIdRef.current + 1;
      sessionIdRef.current = nextSessionId;

      const defaultLang = detectDefaultDictationLang(
        typeof navigator !== "undefined" ? navigator.language : undefined,
        initialDraft,
        readSavedLang()
      );
      langRef.current = defaultLang;
      setLang(defaultLang);

      baseDraftRef.current = initialDraft;
      committedFinalRef.current = "";
      sessionFinalRef.current = "";
      sessionInterimRef.current = "";
      silentRestartsRef.current = 0;
      speechEnergyRef.current = 0.34;
      setFinalTranscript("");
      setInterimTranscript("");
      setErrorKind(null);
      setElapsedSeconds(0);

      if (!getSpeechRecognitionCtor()) {
        shouldRunRef.current = false;
        setErrorKind("unsupported");
        setStatus("error");
        return;
      }

      shouldRunRef.current = true;
      setStatus("starting");
      startTimer(nextSessionId);
      startWaveLoop(nextSessionId);
      launchRecognition(nextSessionId, defaultLang);
    },
    [clearRestartTimeout, launchRecognition, startTimer, startWaveLoop]
  );

  const retry = useCallback(() => {
    clearRestartTimeout();
    const nextSessionId = sessionIdRef.current + 1;
    sessionIdRef.current = nextSessionId;

    // Keep any already-spoken words from before the interruption.
    if (sessionFinalRef.current) {
      committedFinalRef.current = joinTranscriptChunks([
        committedFinalRef.current,
        sessionFinalRef.current,
      ]);
      sessionFinalRef.current = "";
    }
    sessionInterimRef.current = "";
    silentRestartsRef.current = 0;
    speechEnergyRef.current = 0.34;
    setErrorKind(null);
    setInterimTranscript("");

    if (!getSpeechRecognitionCtor()) {
      shouldRunRef.current = false;
      setErrorKind("unsupported");
      setStatus("error");
      return;
    }

    shouldRunRef.current = true;
    setStatus("starting");
    startTimer(nextSessionId);
    startWaveLoop(nextSessionId);
    launchRecognition(nextSessionId, langRef.current);
  }, [clearRestartTimeout, launchRecognition, startTimer, startWaveLoop]);

  const stop = useCallback((): string => {
    shouldRunRef.current = false;
    sessionIdRef.current += 1;
    clearRestartTimeout();
    stopTimer();
    stopWaveLoop();

    const finalCombined = joinTranscriptChunks([
      committedFinalRef.current,
      sessionFinalRef.current,
      sessionInterimRef.current,
    ]);
    detachAndStopRecognition("stop");

    const merged = mergeDictationTranscript(baseDraftRef.current, finalCombined, "");
    committedFinalRef.current = "";
    sessionFinalRef.current = "";
    sessionInterimRef.current = "";
    setFinalTranscript("");
    setInterimTranscript("");
    setErrorKind(null);
    setElapsedSeconds(0);
    setStatus("idle");

    onTranscriptChangeRef.current(merged);
    onCommitRef.current?.(merged);
    return merged;
  }, [clearRestartTimeout, detachAndStopRecognition, stopTimer, stopWaveLoop]);

  const cancel = useCallback(() => {
    shouldRunRef.current = false;
    sessionIdRef.current += 1;
    clearRestartTimeout();
    stopTimer();
    stopWaveLoop();
    detachAndStopRecognition("abort");

    const restored = baseDraftRef.current;
    committedFinalRef.current = "";
    sessionFinalRef.current = "";
    sessionInterimRef.current = "";
    setFinalTranscript("");
    setInterimTranscript("");
    setErrorKind(null);
    setElapsedSeconds(0);
    setStatus("idle");

    onTranscriptChangeRef.current(restored);
  }, [clearRestartTimeout, detachAndStopRecognition, stopTimer, stopWaveLoop]);

  const dismissError = useCallback(() => {
    shouldRunRef.current = false;
    sessionIdRef.current += 1;
    clearRestartTimeout();
    stopTimer();
    stopWaveLoop();
    detachAndStopRecognition("abort");

    // Preserve whatever text was successfully transcribed before the error.
    const preserved = joinTranscriptChunks([
      committedFinalRef.current,
      sessionFinalRef.current,
    ]);
    const nextValue = preserved
      ? mergeDictationTranscript(baseDraftRef.current, preserved, "")
      : baseDraftRef.current;

    committedFinalRef.current = "";
    sessionFinalRef.current = "";
    sessionInterimRef.current = "";
    setFinalTranscript("");
    setInterimTranscript("");
    setErrorKind(null);
    setElapsedSeconds(0);
    setStatus("idle");

    onTranscriptChangeRef.current(nextValue);
  }, [clearRestartTimeout, detachAndStopRecognition, stopTimer, stopWaveLoop]);

  const selectLang = useCallback((nextLang: SpeechDictationLang) => {
    try {
      window.localStorage.setItem(SAVED_LANG_KEY, nextLang);
    } catch {
      // Storage can be unavailable; the choice still applies to this recording.
    }
    if (nextLang === langRef.current && shouldRunRef.current) return;
    langRef.current = nextLang;
    setLang(nextLang);

    // Fold any text captured so far before restarting in the new language.
    const captured = joinTranscriptChunks([
      committedFinalRef.current,
      sessionFinalRef.current,
      sessionInterimRef.current,
    ]);
    committedFinalRef.current = captured;
    sessionFinalRef.current = "";
    sessionInterimRef.current = "";
    emitCombinedTranscript(captured, "");

    // After an error, picking another language starts listening again.
    if (!shouldRunRef.current) {
      setErrorKind(null);
      shouldRunRef.current = true;
      startTimer(sessionIdRef.current + 1);
    }

    clearRestartTimeout();
    const nextSessionId = sessionIdRef.current + 1;
    sessionIdRef.current = nextSessionId;
    silentRestartsRef.current = 0;
    speechEnergyRef.current = 0.4;
    setStatus("starting");
    startWaveLoop(nextSessionId);
    launchRecognition(nextSessionId, nextLang);
  }, [clearRestartTimeout, emitCombinedTranscript, launchRecognition, startTimer, startWaveLoop]);

  useEffect(() => {
    return () => {
      shouldRunRef.current = false;
      sessionIdRef.current += 1;
      clearRestartTimeout();
      stopTimer();
      stopWaveLoop();
      detachAndStopRecognition("abort");
    };
  }, [clearRestartTimeout, detachAndStopRecognition, stopTimer, stopWaveLoop]);

  return {
    status,
    isOpen: status !== "idle",
    isListening: status === "starting" || status === "listening",
    lang,
    finalTranscript,
    interimTranscript,
    elapsedSeconds,
    errorKind,
    waveLevels,
    start,
    stop,
    cancel,
    retry,
    selectLang,
    dismissError,
  };
}
