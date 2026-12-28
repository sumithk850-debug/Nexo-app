import type { ArtifactPreviewRow } from "./artifactTypes";
import type { PresentationLayout } from "./presentationTypes";

const ALLOWED_LAYOUTS = new Set<PresentationLayout>(["title", "two-column", "kpi", "timeline", "closing"]);
const VALID_MONTHS = new Set([
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
]);
const DEFAULT_MONTHS = ["January", "February", "March", "April", "May", "June"];

export interface ExcelWorkbookPlan {
  title: string;
  currency: string;
  rows: ArtifactPreviewRow[];
}

export interface PresentationPlannedSlide {
  title: string;
  body: string[];
  layout: PresentationLayout;
}

export interface PresentationDeckPlan {
  title: string;
  slides: PresentationPlannedSlide[];
}

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) return trimmed.slice(firstBrace, lastBrace + 1);
  return trimmed;
}

function parseJsonObject(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(stripJsonFences(raw));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

export function defaultExcelPlan(): ExcelWorkbookPlan {
  return {
    title: "KYVORIX Workbook",
    currency: "LKR",
    rows: [
      ["January", "Income", "Example income", 0],
      ["January", "Expense", "Example expense", 0],
    ],
  };
}

export function parseExcelPlan(raw: string | null): ExcelWorkbookPlan | null {
  const obj = parseJsonObject(raw);
  if (!obj) return null;
  const title = cleanText(obj.title, 60) || "KYVORIX Workbook";
  const rawCurrency = cleanText(obj.currency, 3).toUpperCase();
  const currency = /^[A-Z]{3}$/.test(rawCurrency) ? rawCurrency : "LKR";
  const rawRows = Array.isArray(obj.rows) ? obj.rows : [];
  const rows: ArtifactPreviewRow[] = [];
  for (const item of rawRows.slice(0, 24)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const rawMonth = cleanText(rec.month, 16);
    const month = VALID_MONTHS.has(rawMonth) ? rawMonth : DEFAULT_MONTHS[rows.length % DEFAULT_MONTHS.length];
    const rawType = cleanText(rec.type, 16).toLowerCase();
    const type = rawType === "income" ? "Income" : rawType === "expense" ? "Expense" : null;
    const category = cleanText(rec.category, 60);
    const amountNum = typeof rec.amount === "number" ? rec.amount : Number(rec.amount);
    if (!type || !category || !Number.isFinite(amountNum) || amountNum < 0) continue;
    rows.push([month, type, category, Math.round(amountNum * 100) / 100]);
  }
  if (rows.length === 0) return null;
  return { title, currency, rows };
}

export function defaultPresentationPlan(prompt: string): PresentationDeckPlan {
  const title = cleanText(prompt, 80) || "KYVORIX Presentation";
  return {
    title,
    slides: [
      { title, body: ["A concise, decision-ready presentation created from your brief."], layout: "title" },
      { title: "Executive summary", body: ["The core opportunity", "The main challenge to solve", "The outcome this plan is designed to achieve"], layout: "two-column" },
      { title: "Current landscape", body: ["What is changing now", "Who is affected", "The signal that makes this timely"], layout: "kpi" },
      { title: "Key opportunities", body: ["Opportunity one", "Opportunity two", "Opportunity three"], layout: "two-column" },
      { title: "Recommended approach", body: ["Start with a focused pilot", "Measure the leading indicators", "Scale only after validation"], layout: "timeline" },
      { title: "Success metrics", body: ["Adoption", "Efficiency", "Quality and customer impact"], layout: "kpi" },
      { title: "Risks and mitigations", body: ["Make assumptions explicit", "Protect sensitive data", "Keep a rollback path"], layout: "two-column" },
      { title: "Next steps", body: ["Confirm scope", "Assign owners", "Set the first review checkpoint"], layout: "closing" },
    ],
  };
}

export function parsePresentationPlan(raw: string | null, fallbackPrompt = ""): PresentationDeckPlan | null {
  const obj = parseJsonObject(raw);
  if (!obj) return null;
  const title = cleanText(obj.title, 80) || cleanText(fallbackPrompt, 80) || "KYVORIX Presentation";
  const rawSlides = Array.isArray(obj.slides) ? obj.slides : [];
  const slides: PresentationPlannedSlide[] = [];
  for (const item of rawSlides.slice(0, 12)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const slideTitle = cleanText(rec.title, 90);
    const rawBody = Array.isArray(rec.body) ? rec.body : [];
    const body = rawBody
      .map((line) => cleanText(line, 140))
      .filter(Boolean)
      .slice(0, 5);
    const rawLayout = cleanText(rec.layout, 20) as PresentationLayout;
    const layout: PresentationLayout = ALLOWED_LAYOUTS.has(rawLayout) ? rawLayout : "two-column";
    if (!slideTitle || body.length === 0) continue;
    slides.push({ title: slideTitle, body, layout });
  }
  if (slides.length < 2) return null;
  slides[0] = { ...slides[0], layout: "title" };
  slides[slides.length - 1] = { ...slides[slides.length - 1], layout: "closing" };
  const targetCount = Math.min(12, Math.max(5, slides.length));
  while (slides.length < targetCount) {
    slides.splice(slides.length - 1, 0, {
      title: `Key detail ${slides.length}`,
      body: ["Supporting insight", "Evidence to confirm", "Recommended action"],
      layout: "two-column",
    });
  }
  return { title, slides: slides.slice(0, 12) };
}
