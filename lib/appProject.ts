// KYVORIX AI — several files from one reply treated as one small web project.
// Pure (no browser imports) so scripts/verify-app-project.ts runs the exact production code.

import { codeFileName } from "./codeCard";

export interface ProjectFile {
  path: string;
  content: string;
}

const MAX_FILES = 40;
const FENCE = /^(`{3,}|~{3,})[ \t]*([\w+-]*)[ \t]*([^\n]*)\n([\s\S]*?)^\1[ \t]*$/gm;

/** A relative path that stays inside the project. */
export function safeProjectPath(path: string): string | null {
  const clean = path.replace(/^(\.\/)+/, "").replace(/^\/+/, "");
  if (!clean || clean.includes("\\") || clean.split("/").some((part) => part === "" || part === "." || part === "..")) return null;
  return clean;
}

/** Files named on the fence or in a first-line comment. A whole HTML page without a name is index.html. */
export function extractProjectFiles(markdown: string): ProjectFile[] {
  const files = new Map<string, string>();
  for (const match of markdown.matchAll(FENCE)) {
    const lang = match[2].toLowerCase();
    const content = match[4].replace(/\n$/, "");
    let name = codeFileName(content, lang, match[3]);
    if (name.startsWith("code.")) {
      if (lang !== "html" || !/<!doctype html|<html[\s>]/i.test(content)) continue;
      name = "index.html";
    }
    const path = safeProjectPath(name);
    if (path && (files.has(path) || files.size < MAX_FILES)) files.set(path, content);
  }
  return [...files].map(([path, content]) => ({ path, content }));
}

export function entryPage(files: ProjectFile[]): ProjectFile | null {
  return files.find((f) => f.path === "index.html") ?? files.find((f) => f.path.endsWith("/index.html")) ?? files.find((f) => /\.html?$/i.test(f.path)) ?? null;
}

export function isProject(files: ProjectFile[]): boolean {
  return files.length >= 2 && entryPage(files) !== null;
}

function resolve(from: string, reference: string): string | null {
  if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(reference)) return null;
  const parts = reference.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const part of reference.split(/[?#]/)[0].split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

const attribute = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1];

/** The entry page with the project's own stylesheets and scripts written into it, so one frame can run it. */
export function buildProjectPage(files: ProjectFile[]): string {
  const entry = entryPage(files);
  if (!entry) return "";
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  const local = (reference: string | undefined) => {
    const path = reference ? resolve(entry.path, reference) : null;
    return path ? byPath.get(path) : undefined;
  };
  const deferred: string[] = [];
  let page = entry.content.replace(/<link\b[^>]*>/gi, (tag) => {
    if (!/\srel\s*=\s*["']?stylesheet/i.test(tag)) return tag;
    const css = local(attribute(tag, "href"));
    return css === undefined ? tag : `<style>\n${css.replace(/<\/style/gi, "<\\/style")}\n</style>`;
  });
  page = page.replace(/<script\b([^>]*)>\s*<\/script>/gi, (tag, attributes: string) => {
    const js = local(attribute(tag, "src"));
    if (js === undefined) return tag;
    const module = /\stype\s*=\s*["']module["']/i.test(attributes);
    const script = `<script${module ? ' type="module"' : ""}>\n${js.replace(/<\/script/gi, "<\\/script")}\n</script>`;
    // A deferred script expects the page to exist; inline scripts cannot defer, so it moves to the end.
    if (!module && /\sdefer(\s|=|$)/i.test(attributes)) {
      deferred.push(script);
      return "";
    }
    return script;
  });
  if (!deferred.length) return page;
  const end = page.toLowerCase().lastIndexOf("</body>");
  return end < 0 ? page + deferred.join("\n") : page.slice(0, end) + deferred.join("\n") + page.slice(end);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** An uncompressed ZIP with UTF-8 names: enough for a few text files, with no extra library. */
export function zipFiles(files: ProjectFile[]): Uint8Array {
  const encoder = new TextEncoder();
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const record = (size: number, fields: Array<[number, number, 2 | 4]>) => {
    const bytes = new Uint8Array(size);
    const view = new DataView(bytes.buffer);
    for (const [at, value, width] of fields) width === 2 ? view.setUint16(at, value, true) : view.setUint32(at, value, true);
    return bytes;
  };
  for (const file of files) {
    const name = encoder.encode(file.path);
    const data = encoder.encode(file.content + "\n");
    const crc = crc32(data);
    // 0x0800 marks the name as UTF-8; 0x21 is 1 January 1980, the earliest ZIP date.
    const header = record(30, [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [12, 0x21, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length, 2]]);
    local.push(header, name, data);
    central.push(record(46, [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [14, 0x21, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, name.length, 2], [42, offset, 4]]), name);
    offset += header.length + name.length + data.length;
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = record(22, [[0, 0x06054b50, 4], [8, files.length, 2], [10, files.length, 2], [12, centralSize, 4], [16, offset, 4]]);
  const parts = [...local, ...central, end];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
