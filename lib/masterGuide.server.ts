import "server-only";

import fs from "node:fs";
import path from "node:path";
import { getMasterGuideMeta, type MasterGuideDocId } from "@/lib/masterGuide";

const docCache = new Map<MasterGuideDocId, string>();

/**
 * Reads a whitelisted Markdown document from `/docs/master-guide/` once per server instance
 * and caches it in memory. Strict whitelist lookup prevents any path traversal.
 * Returns "" gracefully if a file is unavailable in a custom runtime environment.
 */
export function loadMasterGuideDoc(docId: MasterGuideDocId): string {
  const cached = docCache.get(docId);
  if (cached !== undefined) return cached;
  const meta = getMasterGuideMeta(docId);
  if (!meta) return "";
  try {
    const filePath = path.join(process.cwd(), "docs", "master-guide", meta.filename);
    const contents = fs.readFileSync(filePath, "utf8");
    docCache.set(docId, contents);
    return contents;
  } catch {
    docCache.set(docId, "");
    return "";
  }
}
