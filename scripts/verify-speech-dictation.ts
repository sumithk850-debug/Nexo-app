import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  DICTATION_WAVE_BAR_COUNT_DESKTOP,
  DICTATION_WAVE_MAX_HEIGHT,
  DICTATION_WAVE_MIN_HEIGHT,
  computeFallbackWaveLevels,
  computeWaveBarHeights,
  detectDefaultDictationLang,
  formatDictationTimer,
  getDictationLangShortLabel,
  getNextDictationLang,
  getSpeechErrorMessage,
  isRecoverableSpeechError,
  joinTranscriptChunks,
  mapSpeechErrorKind,
  mergeDictationTranscript,
} from "../lib/speechDictation";

// 1. Default language detection
assert.equal(detectDefaultDictationLang("en-US", ""), "en-US");
assert.equal(detectDefaultDictationLang("si-LK", ""), "si-LK");
assert.equal(detectDefaultDictationLang("si", "hello"), "si-LK");
assert.equal(detectDefaultDictationLang("en-US", "මට උදව් කරන්න"), "si-LK");
assert.equal(getNextDictationLang("en-US"), "si-LK");
assert.equal(getNextDictationLang("si-LK"), "en-US");
assert.equal(getDictationLangShortLabel("en-US"), "EN");
assert.equal(getDictationLangShortLabel("si-LK"), "සිං");

// 2. Transcript joining & merging without clobbering or double spacing
assert.equal(joinTranscriptChunks(["hello", " world ", "!"]), "hello world!");
assert.equal(joinTranscriptChunks(["", "   ", "test"]), "test");
assert.equal(mergeDictationTranscript("", "hello", "world"), "hello world");
assert.equal(mergeDictationTranscript("Existing draft", "new words", ""), "Existing draft new words");
assert.equal(mergeDictationTranscript("Trailing space ", "words", "here"), "Trailing space words here");
assert.equal(mergeDictationTranscript("Keep me", "", ""), "Keep me");

// 3. Timer formatting
assert.equal(formatDictationTimer(0), "0:00");
assert.equal(formatDictationTimer(9), "0:09");
assert.equal(formatDictationTimer(65), "1:05");
assert.equal(formatDictationTimer(-5), "0:00");
assert.equal(formatDictationTimer(Number.NaN), "0:00");

// 4. Error mapping & localized messages
assert.equal(mapSpeechErrorKind("not-allowed"), "not-allowed");
assert.equal(mapSpeechErrorKind("service-not-allowed"), "not-allowed");
assert.equal(mapSpeechErrorKind("no-speech"), "no-speech");
assert.equal(mapSpeechErrorKind("audio-capture"), "audio-capture");
assert.equal(mapSpeechErrorKind("network"), "network");
assert.equal(mapSpeechErrorKind("aborted"), "aborted");
assert.equal(mapSpeechErrorKind("unsupported"), "unsupported");
assert.equal(mapSpeechErrorKind("weird-code"), "unknown");

assert.equal(isRecoverableSpeechError("not-allowed"), false);
assert.equal(isRecoverableSpeechError("unsupported"), false);
assert.equal(isRecoverableSpeechError("network"), true);
assert.equal(isRecoverableSpeechError("no-speech"), true);

assert.ok(getSpeechErrorMessage("not-allowed", "en-US").toLowerCase().includes("microphone"));
assert.ok(getSpeechErrorMessage("not-allowed", "si-LK").includes("මයික්‍රොෆෝන්"));
assert.ok(getSpeechErrorMessage("unsupported", "en-US").includes("Speech-to-text"));

// 5. Waveform calculations (bounded & symmetric center weighting)
const silent = computeWaveBarHeights(new Uint8Array(32), DICTATION_WAVE_BAR_COUNT_DESKTOP);
assert.equal(silent.length, DICTATION_WAVE_BAR_COUNT_DESKTOP);
assert.ok(silent.every((h) => h === DICTATION_WAVE_MIN_HEIGHT));

const loud = new Uint8Array(32).fill(200);
const loudBars = computeWaveBarHeights(loud, DICTATION_WAVE_BAR_COUNT_DESKTOP);
assert.equal(loudBars.length, DICTATION_WAVE_BAR_COUNT_DESKTOP);
assert.ok(
  loudBars.every((h) => h >= DICTATION_WAVE_MIN_HEIGHT && h <= DICTATION_WAVE_MAX_HEIGHT),
  "All frequency bars must stay inside min/max bounds."
);
const mid = Math.floor(DICTATION_WAVE_BAR_COUNT_DESKTOP / 2);
assert.ok(
  loudBars[mid] > loudBars[0],
  "Center bars must peak higher than outer bars for a balanced waveform."
);

const fallbackBars = computeFallbackWaveLevels(1.7, DICTATION_WAVE_BAR_COUNT_DESKTOP, DICTATION_WAVE_MIN_HEIGHT, DICTATION_WAVE_MAX_HEIGHT, 0.8);
assert.equal(fallbackBars.length, DICTATION_WAVE_BAR_COUNT_DESKTOP);
assert.ok(fallbackBars.every((h) => h >= DICTATION_WAVE_MIN_HEIGHT && h <= DICTATION_WAVE_MAX_HEIGHT));

// 6. Contract checks across composer & dictation UI
const root = process.cwd();
const chatInput = fs.readFileSync(path.join(root, "components/ChatInput.tsx"), "utf8");
const dictationBar = fs.readFileSync(path.join(root, "components/VoiceDictationBar.tsx"), "utf8");
const hook = fs.readFileSync(path.join(root, "lib/useSpeechDictation.ts"), "utf8");

assert.ok(chatInput.includes("useSpeechDictation"), "ChatInput must use useSpeechDictation.");
assert.ok(chatInput.includes("<VoiceDictationBar"), "ChatInput must render VoiceDictationBar.");
assert.ok(chatInput.includes("startDictation(value)"), "Microphone button must launch speech-to-text dictation.");
assert.ok(chatInput.includes("onOpenLiveTalk={() => onOpenLiveTalk?.()}"), "Live Talk must remain accessible from the tools menu.");
assert.ok(hook.includes("SpeechRecognition") && hook.includes("webkitSpeechRecognition"), "Hook must use Web Speech API.");
assert.ok(hook.includes("interimResults = true") && hook.includes("continuous = true"), "Hook must stream live interim results.");
assert.ok(!/Gemini|GEMINI_|OpenRouter|Groq|Cerebras/i.test(dictationBar + hook), "Voice dictation files must not expose provider names.");
assert.ok(dictationBar.includes("onCancel") && dictationBar.includes("onDone") && !dictationBar.includes("onToggleLang"), "Dictation bar must include cancel and done without a manual language toggle.");

console.log("Speech dictation checks passed: EN/SI detection, safe merging, timer, errors, symmetric waves, and composer wiring.");
