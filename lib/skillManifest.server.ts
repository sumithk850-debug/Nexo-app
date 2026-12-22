import "server-only";

import fs from "node:fs";
import path from "node:path";
import { buildSkillContextFromMarkdown } from "@/lib/skillManifest";

let cachedMarkdown: string | null = null;

/**
 * Reads `/SKILL.md` once per server instance and caches it in memory.
 * Falls back gracefully to an empty string so chat never fails if the file
 * is unavailable in a custom runtime environment.
 */
export function loadSkillMarkdown(): string {
  if (cachedMarkdown !== null) return cachedMarkdown;
  try {
    const filePath = path.join(process.cwd(), "SKILL.md");
    cachedMarkdown = fs.readFileSync(filePath, "utf8");
  } catch {
    cachedMarkdown = "";
  }
  return cachedMarkdown;
}

/** The always-on compact capability summary. */
export function buildSkillPromptContext(): string {
  return buildSkillContextFromMarkdown();
}
