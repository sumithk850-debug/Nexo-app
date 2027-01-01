// KYVORIX AI — coloured labels, metric cards and step lists written in plain Markdown. Pure and dependency-free.

export const TONES = ["red", "green", "yellow", "blue", "purple", "grey"] as const;
export type Tone = (typeof TONES)[number];

const isTone = (value: string): value is Tone => (TONES as readonly string[]).includes(value);

/** `[Critical](#kvx-red)` is a badge, `[Critical](#kvx-text-red)` is coloured text. */
export function parseToneHref(href: unknown): { kind: "badge" | "text"; tone: Tone } | null {
  const match = typeof href === "string" ? /^#kvx-(text-)?([a-z]+)$/.exec(href) : null;
  return match && isTone(match[2]) ? { kind: match[1] ? "text" : "badge", tone: match[2] } : null;
}

export interface MetricCard { tone: Tone; value: string; label: string }

/** One card per line: `tone | value | label`. */
export function parseCards(source: string): MetricCard[] {
  return source.split("\n").flatMap((line) => {
    const [tone = "", value = "", label = ""] = line.split("|").map((part) => part.trim());
    return isTone(tone.toLowerCase()) && value && label ? [{ tone: tone.toLowerCase() as Tone, value, label }] : [];
  }).slice(0, 8);
}

const STEP_STATES = { done: "green", progress: "blue", warning: "yellow", error: "red", pending: "grey" } as const;
export type StepKind = keyof typeof STEP_STATES;
export interface RichStep { state: StepKind; tone: Tone; percent: number | null; title: string; detail: string }

/** One step per line: `state | title | detail`; a running one may carry a percentage: `progress 60 | …`. */
export function parseSteps(source: string): RichStep[] {
  return source.split("\n").flatMap((line) => {
    const [head = "", title = "", ...rest] = line.split("|").map((part) => part.trim());
    const match = /^([a-z]+)(?:\s+(\d{1,3})\s*%?)?$/i.exec(head);
    const state = match?.[1].toLowerCase() as StepKind | undefined;
    if (!state || !Object.prototype.hasOwnProperty.call(STEP_STATES, state) || !title) return [];
    const percent = state === "progress" && match?.[2] ? Math.min(100, Number(match[2])) : null;
    return [{ state, tone: STEP_STATES[state], percent, title, detail: rest.join(" | ") }];
  }).slice(0, 20);
}

/** What a read-aloud voice should say for a card or step block. */
export function speakableRichBlocks(content: string): string {
  return content.replace(/```kvx-(?:cards|steps)\n([\s\S]*?)```/g, (_, body: string) => body.replace(/[ \t]*\|[ \t]*/g, ", "));
}

export const RICH_PRESENTATION_GUIDE = `
RICH PRESENTATION (the KYVORIX chat renders these; use them only when they make the answer easier to scan):
- Callout boxes, for something the user must not miss: a blockquote starting with [!ERROR] (danger, data loss, failure), [!WARNING] (risk, check first), [!SUCCESS] (verified as done), [!INFO] (useful context) or [!AI] (your own recommendation). Example: > [!WARNING] This deletes the table.
- Coloured badge: [Failed](#kvx-red). Coloured text: [irreversible](#kvx-text-red). Colours: red, green, yellow, blue, purple, grey. Red = danger or failure, green = success or safe, yellow = caution, blue = information, purple = AI, grey = neutral.
- Metric cards for 2-6 real headline figures, one "colour | value | label" per line inside a \`\`\`kvx-cards fence.
- Step or status list, one "state | title | detail" per line inside a \`\`\`kvx-steps fence. States: done, progress (optionally "progress 60"), warning, error, pending.
RESTRAINT: short and conversational answers stay plain. At most two or three of these in one reply, never one for decoration, and never colour whole paragraphs.
HONESTY: every figure, percentage and status shown must come from the conversation or a verified tool result. Never invent health scores, counts or progress to fill a card.`;
