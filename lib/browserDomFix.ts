export interface BrowserDomFixCapture {
  url: string;
  title: string;
  selector: string;
  tagName: string;
  id?: string;
  classList: string[];
  textPreview: string;
  outerHtmlSnippet: string;
  computedStyles: Record<string, string>;
  boundingBox?: {
    width: number;
    height: number;
    top: number;
    left: number;
    viewportWidth: number;
    viewportHeight: number;
    overflowsViewportX: boolean;
  };
  componentHints: string[];
  consoleErrors: string[];
  capturedAt?: string;
}

const SENSITIVE_ATTR_RE = /\b(value|data-token|data-secret)=("[^"]*"|'[^']*')/gi;

export function sanitizeDomFixCapture(raw: unknown): BrowserDomFixCapture | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const url = typeof r.url === "string" ? r.url.slice(0, 500) : "";
  const selector = typeof r.selector === "string" ? r.selector.trim().slice(0, 260) : "";
  const tagName = typeof r.tagName === "string" ? r.tagName.trim().toLowerCase().slice(0, 32) : "";
  if (!url || !selector || !tagName) return null;

  const classList = Array.isArray(r.classList)
    ? r.classList.filter((c): c is string => typeof c === "string").map((c) => c.slice(0, 80)).slice(0, 20)
    : [];
  const componentHints = Array.isArray(r.componentHints)
    ? r.componentHints.filter((c): c is string => typeof c === "string").map((c) => c.slice(0, 80)).slice(0, 12)
    : [];
  const consoleErrors = Array.isArray(r.consoleErrors)
    ? r.consoleErrors.filter((c): c is string => typeof c === "string").map((c) => c.slice(0, 400)).slice(0, 15)
    : [];

  const rawStyles = r.computedStyles && typeof r.computedStyles === "object" && !Array.isArray(r.computedStyles)
    ? (r.computedStyles as Record<string, unknown>)
    : {};
  const computedStyles: Record<string, string> = {};
  for (const [key, val] of Object.entries(rawStyles).slice(0, 24)) {
    if (typeof val === "string" && val.trim()) computedStyles[key.slice(0, 40)] = val.slice(0, 120);
  }

  const rawBox = r.boundingBox && typeof r.boundingBox === "object" ? (r.boundingBox as Record<string, unknown>) : null;
  const boundingBox = rawBox
    ? {
        width: Number(rawBox.width) || 0,
        height: Number(rawBox.height) || 0,
        top: Number(rawBox.top) || 0,
        left: Number(rawBox.left) || 0,
        viewportWidth: Number(rawBox.viewportWidth) || 0,
        viewportHeight: Number(rawBox.viewportHeight) || 0,
        overflowsViewportX: Boolean(rawBox.overflowsViewportX),
      }
    : undefined;

  return {
    url,
    title: typeof r.title === "string" ? r.title.slice(0, 160) : "",
    selector,
    tagName,
    id: typeof r.id === "string" ? r.id.slice(0, 80) : undefined,
    classList,
    textPreview: typeof r.textPreview === "string" ? r.textPreview.slice(0, 300) : "",
    outerHtmlSnippet: typeof r.outerHtmlSnippet === "string"
      ? r.outerHtmlSnippet.replace(SENSITIVE_ATTR_RE, "$1=\"[redacted]\"").slice(0, 3_200)
      : "",
    computedStyles,
    boundingBox,
    componentHints,
    consoleErrors,
    capturedAt: typeof r.capturedAt === "string" ? r.capturedAt : new Date().toISOString(),
  };
}

export function extractDomSearchTerms(capture: BrowserDomFixCapture): string[] {
  const terms = new Set<string>();
  for (const hint of capture.componentHints) {
    if (hint.length >= 3) terms.add(hint);
  }
  if (capture.id && capture.id.length >= 3) terms.add(capture.id);
  for (const cls of capture.classList) {
    if (cls.length >= 4 && !/^(flex|grid|text|bg-|px-|py-|mt-|mb-|w-|h-|items-|justify-)/.test(cls)) {
      terms.add(cls);
    }
  }
  for (const word of capture.textPreview.match(/[A-Za-z][A-Za-z0-9_-]{3,}/g) ?? []) {
    terms.add(word);
  }
  return [...terms].slice(0, 10);
}

export function formatDomFixPrompt(capture: BrowserDomFixCapture, candidateFiles: string[] = []): string {
  return [
    `Fix the UI / runtime issue captured live from ${capture.url}:`,
    `- Selected element: \`${capture.selector}\` (<${capture.tagName}>${capture.id ? ` #${capture.id}` : ""})`,
    capture.componentHints.length ? `- Component hints: ${capture.componentHints.join(", ")}` : "",
    capture.boundingBox
      ? `- Layout box: ${Math.round(capture.boundingBox.width)}x${Math.round(capture.boundingBox.height)}px on ${capture.boundingBox.viewportWidth}x${capture.boundingBox.viewportHeight} viewport${capture.boundingBox.overflowsViewportX ? " (HORIZONTAL OVERFLOW DETECTED)" : ""}`
      : "",
    Object.keys(capture.computedStyles).length
      ? `- Key computed styles: ${Object.entries(capture.computedStyles).map(([k, v]) => `${k}: ${v}`).join("; ")}`
      : "",
    capture.consoleErrors.length
      ? `- Captured page console/runtime errors:\n${capture.consoleErrors.map((e) => `  • ${e}`).join("\n")}`
      : "- No console errors captured on this tab.",
    candidateFiles.length
      ? `- Matching candidate files in repository: ${candidateFiles.join(", ")}`
      : "",
    capture.outerHtmlSnippet ? `\nCaptured DOM snippet:\n\`\`\`html\n${capture.outerHtmlSnippet}\n\`\`\`` : "",
    "\nInspect the matching source file(s), identify the exact cause, and prepare a clean, verified diff with an AI Diff Review.",
  ]
    .filter(Boolean)
    .join("\n");
}
