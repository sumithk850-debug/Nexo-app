// KYVORIX AI — live preview of a single-file web app written in a reply.
// The page runs in a sandboxed frame with no access to KYVORIX cookies, storage or session.
// Pure (no browser imports) so scripts/verify-app-preview.ts runs the exact production code.

export const PREVIEW_MESSAGE_SOURCE = "kyvorix-preview";
export const FIX_PREVIEW_EVENT = "kyvorix:fix-preview";
const MAX_ERRORS = 5;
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
})();</script>`;

/** Puts the bridge first, so it also catches errors from the app's earliest scripts. */
export function buildPreviewDocument(code: string): string {
  const head = /<head[^>]*>/i.exec(code) ?? /<html[^>]*>/i.exec(code) ?? /<!doctype[^>]*>/i.exec(code);
  if (!head) return BRIDGE + code;
  const at = head.index + head[0].length;
  return code.slice(0, at) + BRIDGE + code.slice(at);
}

export function addPreviewError(errors: string[], text: unknown): string[] {
  const value = typeof text === "string" ? text.trim().slice(0, MAX_ERROR_LENGTH) : "";
  if (!value || errors.length >= MAX_ERRORS || errors.includes(value)) return errors;
  return [...errors, value];
}

export function previewFixPrompt(fileName: string, errors: string[]): string {
  return `The preview of ${fileName} shows these errors:\n\n${errors.map((e) => `- ${e}`).join("\n")}\n\nFix them and send the complete updated HTML file.`;
}
