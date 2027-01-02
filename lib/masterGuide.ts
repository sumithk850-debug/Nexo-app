// KYVORIX AI — pure helpers for the modular Master Documentation Library (docs/master-guide/).
// Zero "server-only" or "@/" imports so server routes and Node verification scripts share one contract.
// Zero keyword/intent guessing: the model chooses which doc, heading anchor, or offset to read next.

export type MasterGuideStatus =
  | "Implemented"
  | "Partially Implemented"
  | "Planned"
  | "Deprecated"
  | "Reference";

export const MASTER_GUIDE_DOCS = [
  {
    id: "index",
    filename: "index.md",
    title: "Master Index & Navigation",
    status: "Implemented",
    summary: "Navigation map for all 21 chapters, status legend, progressive-loading protocol, and system diagram.",
  },
  {
    id: "00-overview",
    filename: "00-overview.md",
    title: "System Overview & Core 8 Systems",
    status: "Partially Implemented",
    summary: "Vision, 8 core autonomous intelligence systems, $0/month hybrid principle, and real repo maturity.",
  },
  {
    id: "01-architecture",
    filename: "01-architecture.md",
    title: "System Architecture",
    status: "Implemented",
    summary: "Next.js/Vercel runtime layers, hybrid Supabase + Agent Engine design, and module boundaries.",
  },
  {
    id: "02-ai-engine",
    filename: "02-ai-engine.md",
    title: "AI Engine & Model Modes",
    status: "Implemented",
    summary: "Low/Medium/Light/Max chat modes, Coder Mode profiles, model capabilities, and confidentiality rules.",
  },
  {
    id: "03-orchestration",
    filename: "03-orchestration.md",
    title: "Agent Orchestration & AI SDK 7.1 Blueprint",
    status: "Partially Implemented",
    summary: "ToolLoopAgent/WorkflowAgent decisions, planning, steering, concurrency, deferred tools, and sub-agents.",
  },
  {
    id: "04-tools",
    filename: "04-tools.md",
    title: "Tool Registry & Guarded Execution",
    status: "Implemented",
    summary: "Full table of 30 catalogued native tools, risk levels, timeouts, evidence rules, and MCP allowlisting.",
  },
  {
    id: "05-skills",
    filename: "05-skills.md",
    title: "Skills & Intelligent Skill Loader",
    status: "Implemented",
    summary: "SKILL.md, Runbooks A-G, two-level lazy loading, pagination contract, and zero-keyword-routing rule.",
  },
  {
    id: "06-permissions",
    filename: "06-permissions.md",
    title: "Dynamic Permission Engine & Consent",
    status: "Partially Implemented",
    summary: "6-gate authorization model: entitlement, consent, scope, policy, approval, and result verification.",
  },
  {
    id: "07-subscription-tiers",
    filename: "07-subscription-tiers.md",
    title: "Subscription Tiers & Token Quotas",
    status: "Implemented",
    summary: "Free/Pro/Ultra entitlements, 5h rolling Credits, Light 1.5x weight, Coder Mode & Craft V5 limits.",
  },
  {
    id: "08-command-execution",
    filename: "08-command-execution.md",
    title: "Command Execution & Isolated Runner",
    status: "Implemented",
    summary: "Ephemeral GitHub Actions runner, approval flow, live browser mode, and screenshot vision.",
  },
  {
    id: "09-error-recovery",
    filename: "09-error-recovery.md",
    title: "Error Handling & Autonomous Recovery Engine",
    status: "Partially Implemented",
    summary: "4-stage recovery architecture, error classification, idempotency, and planned retry guard/registry.",
  },
  {
    id: "10-security",
    filename: "10-security.md",
    title: "Security, Confidentiality & Safety Guards",
    status: "Implemented",
    summary: "Secret redaction, ephemeral user tokens, SQL/SSRF/framing guards, and RLS isolation rules.",
  },
  {
    id: "11-integrations",
    filename: "11-integrations.md",
    title: "Integrations & MCP Ecosystem",
    status: "Implemented",
    summary: "GitHub OAuth/App/MCP, Vercel, Supabase, Tavily, Wikipedia, Browser Automation, and Extension.",
  },
  {
    id: "12-testing",
    filename: "12-testing.md",
    title: "Testing System & Verification Lab",
    status: "Partially Implemented",
    summary: "Automated CI/build gates, 78 verify scripts by domain, and Autonomous Verification Lab roadmap.",
  },
  {
    id: "13-deployment",
    filename: "13-deployment.md",
    title: "Deployment & Production Operations",
    status: "Implemented",
    summary: "Vercel build/tracing config, outputFileTracingIncludes, scheduled crons, and rollout checklist.",
  },
  {
    id: "14-missions",
    filename: "14-missions.md",
    title: "Durable Background Missions",
    status: "Implemented",
    summary: "Supabase mission queue, lease fencing, task graphs, steering queue, and evidence verification.",
  },
  {
    id: "15-checkpoints",
    filename: "15-checkpoints.md",
    title: "Long-Running Tasks, Checkpoints & Resume",
    status: "Partially Implemented",
    summary: "P1-P8 decomposition, checkpoint store/supervisor, timeout resume, and mid-flight task steering.",
  },
  {
    id: "16-storage",
    filename: "16-storage.md",
    title: "Persistence, Storage & Self-Learning Design",
    status: "Partially Implemented",
    summary: "Supabase tables, migrations, RLS hygiene, caching, and planned approval-gated Self-Learning store.",
  },
  {
    id: "17-ui-activity",
    filename: "17-ui-activity.md",
    title: "Live Activity, Reconnection & UI Contracts",
    status: "Implemented",
    summary: "Action lifecycle, live tool events, progress streaming, clarification cards, and Context Bridge.",
  },
  {
    id: "18-api-reference",
    filename: "18-api-reference.md",
    title: "API Route Reference",
    status: "Reference",
    summary: "Complete directory map of server API routes grouped by domain with auth and side-effect notes.",
  },
  {
    id: "19-workflows",
    filename: "19-workflows.md",
    title: "End-to-End Workflows",
    status: "Reference",
    summary: "Mermaid diagrams for GitHub audits, Vercel debugging, Supabase SQL, recovery, and mission resume.",
  },
  {
    id: "20-testing-scenarios",
    filename: "20-testing-scenarios.md",
    title: "Test Scenarios, Acceptance Criteria & Roadmap",
    status: "Reference",
    summary: "Acceptance matrix, recovery/permission test scenarios, and the 8-phase implementation roadmap.",
  },
  {
    id: "21-github-edit-supervision",
    filename: "21-github-edit-supervision.md",
    title: "GitHub Edit Supervision & Targeted Patch Protocol",
    status: "Implemented",
    summary: "Targeted SEARCH/REPLACE edits, server-side full-file reconstruction, SHA freshness, and error recovery.",
  },
] as const;

export type MasterGuideDocId = (typeof MASTER_GUIDE_DOCS)[number]["id"];

export interface MasterGuideMeta {
  id: MasterGuideDocId;
  filename: string;
  title: string;
  status: MasterGuideStatus;
  summary: string;
}

export interface MasterGuideHeading {
  anchor: string;
  level: number;
  heading: string;
}

export interface GuideChunkResult {
  text: string;
  offset: number;
  returned_chars: number;
  total_chars: number;
  next_offset: number | null;
  remaining_chars: number;
  has_more: boolean;
  truncated: boolean;
  chunk_index: number;
  total_chunks: number;
}

export const DEFAULT_GUIDE_CHUNK_CHARS = 5_500;
export const MIN_GUIDE_CHUNK_CHARS = 1_000;
export const MAX_GUIDE_CHUNK_CHARS = 7_000;

const DOC_MAP = new Map<string, MasterGuideMeta>(
  MASTER_GUIDE_DOCS.map((doc) => [doc.id, doc]),
);

export function getMasterGuideMeta(rawId: unknown): MasterGuideMeta | null {
  if (typeof rawId !== "string") return null;
  const cleaned = rawId.trim().replace(/\.md$/i, "");
  return DOC_MAP.get(cleaned) ?? null;
}

export function isMasterGuideDocId(rawId: unknown): rawId is MasterGuideDocId {
  return getMasterGuideMeta(rawId) !== null;
}

export function clampGuideMaxChars(rawMaxChars: unknown, budgetCap?: number): number {
  const requested =
    typeof rawMaxChars === "number" && Number.isFinite(rawMaxChars)
      ? Math.floor(rawMaxChars)
      : DEFAULT_GUIDE_CHUNK_CHARS;
  const upper =
    typeof budgetCap === "number" && Number.isFinite(budgetCap)
      ? Math.max(MIN_GUIDE_CHUNK_CHARS, Math.min(MAX_GUIDE_CHUNK_CHARS, Math.floor(budgetCap)))
      : MAX_GUIDE_CHUNK_CHARS;
  return Math.max(MIN_GUIDE_CHUNK_CHARS, Math.min(upper, requested));
}

export function normalizeGuideOffset(rawOffset: unknown): number {
  if (typeof rawOffset !== "number" || !Number.isFinite(rawOffset) || rawOffset < 0) return 0;
  return Math.floor(rawOffset);
}

export function slugifyGuideHeading(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[`*_~]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 80);
}

export function listMasterGuideHeadings(markdown: string): MasterGuideHeading[] {
  if (!markdown) return [];
  const headings: MasterGuideHeading[] = [];
  let inFence = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^(#{1,4})\s+(.+?)\s*$/.exec(line);
    if (!match) continue;
    const level = match[1].length;
    const heading = match[2].trim();
    const anchor = slugifyGuideHeading(heading);
    if (anchor) headings.push({ anchor, level, heading });
  }
  return headings;
}

/**
 * Extracts a single markdown section matching the requested anchor slug (or heading substring).
 * Stops at the next heading of the same or higher level. Returns "" if no heading matches.
 */
export function extractMasterGuideSection(markdown: string, rawAnchor: string): string {
  const target = slugifyGuideHeading(rawAnchor);
  if (!markdown || !target) return "";
  const lines = markdown.split(/\r?\n/);
  let inFence = false;
  let startIdx = -1;
  let startLevel = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^(#{1,4})\s+(.+?)\s*$/.exec(line);
    if (!match) continue;
    const level = match[1].length;
    const slug = slugifyGuideHeading(match[2]);
    if (startIdx < 0) {
      if (slug === target || slug.startsWith(target) || slug.includes(target)) {
        startIdx = i;
        startLevel = level;
      }
    } else if (level <= startLevel) {
      return lines.slice(startIdx, i).join("\n").trim();
    }
  }
  return startIdx >= 0 ? lines.slice(startIdx).join("\n").trim() : "";
}

function avoidSplitSurrogate(text: string, index: number): number {
  if (index <= 0 || index >= text.length) return index;
  const code = text.charCodeAt(index - 1);
  if (code >= 0xd800 && code <= 0xdbff) return index - 1;
  return index;
}

/**
 * Splits markdown into clean, bounded chunks so the model can read long chapters across multiple
 * tool calls without wasting tokens or cutting words/UTF-16 surrogate pairs in half.
 */
export function sliceGuideChunk(
  rawText: string,
  rawOffset: number,
  rawMaxChars: number,
): GuideChunkResult {
  const text = rawText.trim();
  const totalChars = text.length;
  const maxChars = Math.max(MIN_GUIDE_CHUNK_CHARS, Math.min(MAX_GUIDE_CHUNK_CHARS, Math.floor(rawMaxChars)));
  const offset = Math.min(Math.max(0, Math.floor(rawOffset)), totalChars);

  if (totalChars === 0 || offset >= totalChars) {
    return {
      text: "",
      offset,
      returned_chars: 0,
      total_chars: totalChars,
      next_offset: null,
      remaining_chars: 0,
      has_more: false,
      truncated: false,
      chunk_index: totalChars === 0 ? 1 : Math.max(1, Math.ceil(totalChars / maxChars)),
      total_chunks: Math.max(1, Math.ceil(totalChars / maxChars)),
    };
  }

  let end = Math.min(totalChars, offset + maxChars);
  if (end < totalChars) {
    const windowStart = offset + Math.floor(maxChars * 0.5);
    const paraBreak = text.lastIndexOf("\n\n", end);
    if (paraBreak > windowStart) {
      end = paraBreak + 2;
    } else {
      const lineBreak = text.lastIndexOf("\n", end);
      if (lineBreak > windowStart) {
        end = lineBreak + 1;
      } else {
        const spaceBreak = text.lastIndexOf(" ", end);
        if (spaceBreak > windowStart) end = spaceBreak + 1;
      }
    }
  }
  end = avoidSplitSurrogate(text, end);
  if (end <= offset) end = avoidSplitSurrogate(text, Math.min(totalChars, offset + maxChars));

  const slice = text.slice(offset, end);
  const remaining = Math.max(0, totalChars - end);
  const hasMore = remaining > 0;
  const totalChunks = Math.max(1, Math.ceil(totalChars / maxChars));
  const chunkIndex = Math.min(totalChunks, Math.floor(offset / maxChars) + 1);

  return {
    text: slice,
    offset,
    returned_chars: slice.length,
    total_chars: totalChars,
    next_offset: hasMore ? end : null,
    remaining_chars: remaining,
    has_more: hasMore,
    truncated: hasMore || offset > 0,
    chunk_index: chunkIndex,
    total_chunks: totalChunks,
  };
}

export function formatMasterGuideIndex(): string {
  const rows = MASTER_GUIDE_DOCS.map(
    (doc) => `| \`${doc.id}\` | ${doc.title} | ${doc.status} | ${doc.summary} |`,
  );
  return [
    "KYVORIX MASTER DOCUMENTATION LIBRARY INDEX (docs/master-guide/)",
    "Read only what you need with kyvorix_capability_guide:",
    "- Table of contents for one doc: { master_doc: \"09-error-recovery\", headings_only: true }",
    "- One subsection only: { master_doc: \"09-error-recovery\", anchor: \"4-stage-recovery-architecture\" }",
    "- Full doc paged safely: { master_doc: \"09-error-recovery\", offset: 0 } -> if has_more is true, call again with offset: next_offset",
    "",
    "| doc_id | Chapter | Status | Summary |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
    "Status legend: Implemented (live in repo) | Partially Implemented (foundation live, extensions pending) | Planned (not yet built) | Deprecated (retired) | Reference (index/map/scenarios).",
  ].join("\n");
}
