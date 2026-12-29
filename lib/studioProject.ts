// KYVORIX AI — rules for saved AI Studio projects.
// Pure (no server or browser imports) so scripts/verify-app-project.ts runs the exact production code.

import { safeProjectPath, type ProjectFile } from "./appProject";

export const OPEN_PROJECTS_EVENT = "kyvorix:open-projects";
export const EXPORT_PROJECT_EVENT = "kyvorix:export-project";
export const MAX_PROJECT_BYTES = 400_000;
/** Saved names per user and versions per name, so free storage cannot be filled by one account. */
export const MAX_PROJECTS = 30;
export const MAX_VERSIONS = 10;

export function cleanProjectName(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 80) : "";
}

export function cleanProjectFiles(value: unknown): ProjectFile[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 40) return null;
  const files = new Map<string, string>();
  for (const item of value) {
    const path = typeof item?.path === "string" && item.path.length <= 120 ? safeProjectPath(item.path) : null;
    if (!path || typeof item.content !== "string") return null;
    files.set(path, item.content);
  }
  const list = [...files].map(([path, content]) => ({ path, content }));
  return new TextEncoder().encode(JSON.stringify(list)).length <= MAX_PROJECT_BYTES ? list : null;
}

export function defaultProjectName(files: ProjectFile[]): string {
  const page = files.find((f) => /\.html?$/i.test(f.path));
  return cleanProjectName(/<title>([^<]*)<\/title>/i.exec(page?.content ?? "")?.[1]) || "My app";
}

/** Each app gets its own folder, so an export never overwrites the repository's own files. */
export function projectFolder(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  // Letters outside English cannot go in the folder name, so a short code of the full name keeps folders apart.
  if (!/[^\x00-\x7f]/.test(name)) return `apps/${slug || "my-app"}`;
  let hash = 2166136261;
  for (const char of name) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619) >>> 0;
  return `apps/${slug || "my-app"}-${hash.toString(36)}`;
}
