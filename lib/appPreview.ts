// KYVORIX AI — live preview of a single-file web app written in a reply.
// The page runs in a sandboxed frame with no access to KYVORIX cookies, storage or session.
// Pure (no browser imports) so scripts/verify-app-preview.ts runs the exact production code.

export const PREVIEW_MESSAGE_SOURCE = "kyvorix-preview";
export const FIX_PREVIEW_EVENT = "kyvorix:fix-preview";
const MAX_ERRORS = 5;
export const CHECK_MESSAGE_SOURCE = "kyvorix-check";
export const CHECK_WIDTHS = [360, 1280] as const;
const MAX_TAPS = 15;
const MAX_LOGS = 30;
const MAX_ERROR_LENGTH = 300;

/** A whole page can be previewed; an HTML fragment or another language cannot. */
export function isPreviewableApp(lang: string, code: string): boolean {
  if (lang !== "html" && lang !== "markup") return false;
  return /<!doctype html|<html[\s>]|<body[\s>]/i.test(code);
}

// Runs inside the frame before the app: reports errors, and gives apps a throwaway localStorage
// (the real one is blocked in a sandbox and would crash them).
const BRIDGE = `<script>(function(){
var send=function(text){parent.postMessage({source:"${PREVIEW_MESSAGE_SOURCE}",text:String(text).slice(0,${MAX_ERROR_LENGTH})},"*")};
addEventListener("error",function(e){var t=e.target;if(t&&t!==window&&(t.src||t.href)){send("Failed to load "+(t.src||t.href));return}send(e.message+(e.lineno?" (line "+e.lineno+")":""))},true);
addEventListener("unhandledrejection",function(e){send("Unhandled promise: "+((e.reason&&e.reason.message)||e.reason))});
var log=console.error;console.error=function(){send([].slice.call(arguments).join(" "));log.apply(console,arguments)};
["localStorage","sessionStorage"].forEach(function(name){var data={};var store={getItem:function(k){return k in data?data[k]:null},setItem:function(k,v){data[k]=String(v)},removeItem:function(k){delete data[k]},clear:function(){data={}},key:function(i){return Object.keys(data)[i]||null},get length(){return Object.keys(data).length}};try{Object.defineProperty(window,name,{configurable:true,value:store})}catch(e){}});
var out=console.log;console.log=function(){parent.postMessage({source:"${PREVIEW_MESSAGE_SOURCE}",kind:"log",text:[].slice.call(arguments).join(" ").slice(0,${MAX_ERROR_LENGTH})},"*");out.apply(console,arguments)};
addEventListener("message",function(e){if(e.source!==parent||!e.data||e.data.source!=="${CHECK_MESSAGE_SOURCE}")return;
window.alert=window.print=function(){};window.confirm=function(){return false};window.prompt=function(){return null};
var problems=[];var body=document.body;var width=document.documentElement.scrollWidth;
if(!body||(!body.innerText.trim()&&!body.querySelector("canvas,img,svg,input,video")))problems.push("The page is blank");
if(width>innerWidth+2)problems.push("Content is wider than the "+innerWidth+"px screen ("+width+"px), so it scrolls sideways");
[].forEach.call(document.images,function(i){if(i.complete&&!i.naturalWidth)problems.push("Broken image: "+String(i.getAttribute("src")).slice(0,80))});
var buttons=[].slice.call(document.querySelectorAll("button,[role=button],input[type=button]"));
var unnamed=buttons.filter(function(b){return!(b.innerText||b.value||b.getAttribute("aria-label")||b.title||"").trim()}).length;
if(unnamed)problems.push(unnamed+" button(s) have no visible or accessible name");
var tapped=0;buttons.slice(0,${MAX_TAPS}).forEach(function(b){if(b.isConnected&&!b.disabled){tapped++;try{b.click()}catch(x){send(x.message)}}});
setTimeout(function(){parent.postMessage({source:"${PREVIEW_MESSAGE_SOURCE}",kind:"report",problems:problems,tapped:tapped},"*")},500)});
})();</script>`;

/** Puts the bridge first, so it also catches errors from the app's earliest scripts. */
export function buildPreviewDocument(code: string): string {
  const head = /<head(\s[^>]*)?>/i.exec(code) ?? /<html(\s[^>]*)?>/i.exec(code) ?? /<!doctype[^>]*>/i.exec(code);
  if (!head) return BRIDGE + code;
  const at = head.index + head[0].length;
  return code.slice(0, at) + BRIDGE + code.slice(at);
}

export function addPreviewError(errors: string[], text: unknown): string[] {
  const value = typeof text === "string" ? text.trim().slice(0, MAX_ERROR_LENGTH) : "";
  if (!value || errors.length >= MAX_ERRORS || errors.includes(value)) return errors;
  return [...errors, value];
}

export function addPreviewLog(logs: string[], text: unknown): string[] {
  return typeof text === "string" ? [...logs, text.slice(0, MAX_ERROR_LENGTH)].slice(-MAX_LOGS) : logs;
}

export interface CheckReport {
  width: number;
  problems: string[];
  errors: string[];
  tapped: number;
}

/** One line per distinct problem, saying at which screen widths it happens. */
export function summarizeChecks(reports: CheckReport[]): string[] {
  const found = new Map<string, number[]>();
  for (const report of reports) {
    for (const problem of [...report.errors, ...report.problems]) found.set(problem, [...(found.get(problem) ?? []), report.width]);
  }
  return [...found].map(([problem, widths]) => (widths.length === reports.length ? problem : `${problem} (at ${widths.join(", ")}px)`));
}

export function previewFixPrompt(fileName: string, errors: string[]): string {
  return `The preview of ${fileName} shows these problems:\n\n${errors.map((e) => `- ${e}`).join("\n")}\n\nFix them and send every file of the app again, complete.`;
}
