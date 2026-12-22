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
import { buildLiveCapabilityContext } from "@/lib/liveCapabilityStatus.server";
import { buildCommandCapabilityContext } from "@/lib/commandCapability.server";

const MAX_SECTIONS = 4;

function isSection(value: unknown): value is CapabilityGuideSection {
  return typeof value === "string" && (CAPABILITY_GUIDE_SECTIONS as readonly string[]).includes(value);
}

/**
 * kyvorix_capability_guide: read-only. Returns the requested SKILL.md sections and/or the user's live
 * status. The model decides which sections it needs; nothing here looks at the user's message.
 */
export async function runCapabilityGuide(rawSections: unknown, userId: string | undefined): Promise<unknown> {
  const requested = Array.isArray(rawSections) ? rawSections : typeof rawSections === "string" ? [rawSections] : [];
  const sections = [...new Set(requested.filter(isSection))].slice(0, MAX_SECTIONS);
  if (sections.length === 0) {
    return { ok: false, error: "Choose one or more sections.", available_sections: [...CAPABILITY_GUIDE_SECTIONS] };
  }
  const markdown = loadSkillMarkdown();
  const out: Array<{ section: string; text: string }> = [];
  for (const section of sections) {
    let text = "";
    if (section === "full_manifest") text = extractFullManifest(markdown);
    else if (section === "live_status") text = (await buildLiveCapabilityContext(userId)).trim();
    else if (section === "command_runner_status") text = (await buildCommandCapabilityContext(userId)).trim();
    else {
      const key = section.slice("runbook_".length) as RunbookKey;
      if ((RUNBOOK_KEYS as readonly string[]).includes(key)) text = extractRunbook(markdown, key);
    }
    out.push({ section, text: text || "This section is not available right now." });
  }
  return { ok: true, sections: out };
}
