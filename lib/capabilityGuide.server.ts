import "server-only";

import {
  CAPABILITY_GUIDE_SECTIONS,
  RUNBOOK_KEYS,
  extractFullManifest,
  extractRunbook,
  type CapabilityGuideSection,
  type RunbookKey,
} from "@/lib/skillManifest";
import { loadSkillMarkdown } from "@/lib/skillManifest.server";
import {
  DEFAULT_GUIDE_CHUNK_CHARS,
  MASTER_GUIDE_DOCS,
  MIN_GUIDE_CHUNK_CHARS,
  clampGuideMaxChars,
  extractMasterGuideSection,
  formatMasterGuideIndex,
  getMasterGuideMeta,
  listMasterGuideHeadings,
  normalizeGuideOffset,
  sliceGuideChunk,
} from "@/lib/masterGuide";
import { loadMasterGuideDoc } from "@/lib/masterGuide.server";
import { buildLiveCapabilityContext } from "@/lib/liveCapabilityStatus.server";
import { buildCommandCapabilityContext } from "@/lib/commandCapability.server";

const MAX_SECTIONS = 4;

export interface CapabilityGuideRequest {
  sections?: unknown;
  master_doc?: unknown;
  anchor?: unknown;
  headings_only?: unknown;
  offset?: unknown;
  max_chars?: unknown;
}

export interface CapabilityGuideChunkEntry {
  section: string;
  text: string;
  doc?: string;
  title?: string;
  status?: string;
  anchor?: string | null;
  headings_only?: boolean;
  offset?: number;
  returned_chars?: number;
  total_chars?: number;
  next_offset?: number | null;
  remaining_chars?: number;
  chunk_index?: number;
  total_chunks?: number;
  has_more?: boolean;
  truncated?: boolean;
  continue_hint?: string;
}

function isSection(value: unknown): value is CapabilityGuideSection {
  return typeof value === "string" && (CAPABILITY_GUIDE_SECTIONS as readonly string[]).includes(value);
}

function isPlainRequestObject(value: unknown): value is CapabilityGuideRequest {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function buildSectionEntry(
  section: string,
  fullText: string,
  offset: number,
  perSectionBudget: number,
  extra: Partial<CapabilityGuideChunkEntry>,
  continueTarget: string,
): CapabilityGuideChunkEntry {
  const chunk = sliceGuideChunk(fullText, offset, perSectionBudget);
  const entry: CapabilityGuideChunkEntry = {
    section,
    text: chunk.text || "This section is not available right now.",
    ...extra,
  };
  if (chunk.truncated || offset > 0) {
    entry.offset = chunk.offset;
    entry.returned_chars = chunk.returned_chars;
    entry.total_chars = chunk.total_chars;
    entry.next_offset = chunk.next_offset;
    entry.remaining_chars = chunk.remaining_chars;
    entry.chunk_index = chunk.chunk_index;
    entry.total_chunks = chunk.total_chunks;
    entry.has_more = chunk.has_more;
    entry.truncated = chunk.truncated;
    if (chunk.has_more && chunk.next_offset !== null) {
      entry.continue_hint = `Call kyvorix_capability_guide again with ${continueTarget} and offset=${chunk.next_offset} to read the next part (${chunk.remaining_chars} chars remaining).`;
    }
  }
  return entry;
}

/**
 * kyvorix_capability_guide: read-only progressive-disclosure reader for SKILL.md, live status, and
 * the modular docs/master-guide/ library. Keeps every response strictly token-bounded while letting
 * the model read larger chapters across multiple calls via offset/next_offset pagination.
 * The model alone decides what to load; nothing here inspects the user's message.
 */
export async function runCapabilityGuide(
  rawInput: unknown,
  userId: string | undefined,
  maxResultChars?: number,
): Promise<unknown> {
  const req: CapabilityGuideRequest = isPlainRequestObject(rawInput)
    ? rawInput
    : { sections: rawInput };

  const requestedSections = Array.isArray(req.sections)
    ? req.sections
    : typeof req.sections === "string"
      ? [req.sections]
      : [];
  const sections = [...new Set(requestedSections.filter(isSection))].slice(0, MAX_SECTIONS);
  const hasMasterDocArg = typeof req.master_doc === "string" && req.master_doc.trim().length > 0;

  if (sections.length === 0 && !hasMasterDocArg) {
    return {
      ok: false,
      error: "Choose one or more sections or a master_doc ID.",
      available_sections: [...CAPABILITY_GUIDE_SECTIONS],
      available_master_docs: MASTER_GUIDE_DOCS.map((doc) => doc.id),
    };
  }

  // Reserve room for JSON wrapper fields inside maxResultChars so capResult never silently cuts chunks.
  const envelopeBudget =
    typeof maxResultChars === "number" && Number.isFinite(maxResultChars)
      ? Math.max(MIN_GUIDE_CHUNK_CHARS, Math.floor(maxResultChars - 1_400))
      : DEFAULT_GUIDE_CHUNK_CHARS;
  const totalBudget = clampGuideMaxChars(req.max_chars, envelopeBudget);
  const itemCount = sections.length + (hasMasterDocArg ? 1 : 0);
  const perItemBudget = Math.max(
    MIN_GUIDE_CHUNK_CHARS,
    Math.floor(totalBudget / Math.max(1, itemCount)),
  );
  const offset = normalizeGuideOffset(req.offset);
  const headingsOnly = req.headings_only === true;
  const rawAnchor = typeof req.anchor === "string" ? req.anchor.trim().slice(0, 120) : "";

  const out: CapabilityGuideChunkEntry[] = [];
  let anyHasMore = false;
  let anyTruncated = false;

  if (sections.length > 0) {
    const markdown = loadSkillMarkdown();
    for (const section of sections) {
      let fullText = "";
      let shouldPaginate = false;
      if (section === "full_manifest") {
        fullText = extractFullManifest(markdown);
        shouldPaginate = true;
      } else if (section === "master_index") {
        fullText = formatMasterGuideIndex();
        shouldPaginate = fullText.length > perItemBudget || offset > 0;
      } else if (section === "live_status") {
        fullText = (await buildLiveCapabilityContext(userId)).trim();
      } else if (section === "command_runner_status") {
        fullText = (await buildCommandCapabilityContext(userId)).trim();
      } else {
        const key = section.slice("runbook_".length) as RunbookKey;
        if ((RUNBOOK_KEYS as readonly string[]).includes(key)) {
          fullText = extractRunbook(markdown, key);
          shouldPaginate = fullText.length > perItemBudget || offset > 0;
        }
      }

      if (shouldPaginate) {
        const entry = buildSectionEntry(
          section,
          fullText,
          offset,
          perItemBudget,
          {},
          `sections=["${section}"]`,
        );
        if (entry.has_more) anyHasMore = true;
        if (entry.truncated) anyTruncated = true;
        out.push(entry);
      } else {
        out.push({ section, text: fullText || "This section is not available right now." });
      }
    }
  }

  if (hasMasterDocArg) {
    const meta = getMasterGuideMeta(req.master_doc);
    if (!meta) {
      return {
        ok: false,
        error: "Unknown master_doc ID. Load master_index first to see valid IDs.",
        available_master_docs: MASTER_GUIDE_DOCS.map((doc) => doc.id),
      };
    }
    const markdown = loadMasterGuideDoc(meta.id);
    if (!markdown.trim()) {
      out.push({
        section: `master_doc:${meta.id}`,
        doc: meta.id,
        title: meta.title,
        status: meta.status,
        text: "This Master Guide document is not available right now.",
      });
    } else if (headingsOnly) {
      const headings = listMasterGuideHeadings(markdown);
      const tocLines = [
        `# ${meta.title} (\`${meta.id}\`) — Status: ${meta.status}`,
        meta.summary,
        "",
        "Available heading anchors (pass `anchor` to load only one section):",
        ...headings.map((h) => `${"  ".repeat(Math.max(0, h.level - 1))}- \`${h.anchor}\` — ${h.heading}`),
      ].join("\n");
      const entry = buildSectionEntry(
        `master_doc:${meta.id}#headings`,
        tocLines,
        offset,
        perItemBudget,
        { doc: meta.id, title: meta.title, status: meta.status, headings_only: true },
        `master_doc="${meta.id}", headings_only=true`,
      );
      if (entry.has_more) anyHasMore = true;
      if (entry.truncated) anyTruncated = true;
      out.push(entry);
    } else if (rawAnchor) {
      const sectionText = extractMasterGuideSection(markdown, rawAnchor);
      if (!sectionText) {
        const headings = listMasterGuideHeadings(markdown).map((h) => `\`${h.anchor}\``).join(", ");
        out.push({
          section: `master_doc:${meta.id}#${rawAnchor}`,
          doc: meta.id,
          title: meta.title,
          status: meta.status,
          anchor: rawAnchor,
          text: `No heading matched anchor "${rawAnchor}" in ${meta.id}. Available anchors: ${headings}`,
        });
      } else {
        const entry = buildSectionEntry(
          `master_doc:${meta.id}#${rawAnchor}`,
          sectionText,
          offset,
          perItemBudget,
          { doc: meta.id, title: meta.title, status: meta.status, anchor: rawAnchor },
          `master_doc="${meta.id}", anchor="${rawAnchor}"`,
        );
        if (entry.has_more) anyHasMore = true;
        if (entry.truncated) anyTruncated = true;
        out.push(entry);
      }
    } else {
      const entry = buildSectionEntry(
        `master_doc:${meta.id}`,
        markdown,
        offset,
        perItemBudget,
        { doc: meta.id, title: meta.title, status: meta.status, anchor: null },
        `master_doc="${meta.id}"`,
      );
      if (entry.has_more) anyHasMore = true;
      if (entry.truncated) anyTruncated = true;
      out.push(entry);
    }
  }

  return {
    ok: true,
    sections: out,
    ...(anyHasMore ? { hasMore: true, truncated: true } : anyTruncated ? { truncated: true } : {}),
  };
}
