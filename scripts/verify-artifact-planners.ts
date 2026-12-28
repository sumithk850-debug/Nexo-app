import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  defaultExcelPlan,
  defaultPresentationPlan,
  parseExcelPlan,
  parsePresentationPlan,
} from "../lib/artifactPlanner";

// 1. Excel planner parses fenced JSON and validates currency/types/amounts
const excel = parseExcelPlan(`\`\`\`json
{
  "title": "Coffee Shop Cashflow",
  "currency": "usd",
  "rows": [
    { "month": "March", "type": "income", "category": "Espresso sales", "amount": 4200.556 },
    { "month": "BadMonth", "type": "Expense", "category": "Beans", "amount": 800 },
    { "month": "April", "type": "Invalid", "category": "Skip me", "amount": 100 },
    { "month": "April", "type": "Expense", "category": "Negative", "amount": -50 }
  ]
}
\`\`\``);
assert.ok(excel);
assert.equal(excel.title, "Coffee Shop Cashflow");
assert.equal(excel.currency, "USD");
assert.equal(excel.rows.length, 2);
assert.deepEqual(excel.rows[0], ["March", "Income", "Espresso sales", 4200.56]);
assert.equal(excel.rows[1][1], "Expense");
assert.equal(parseExcelPlan("not json"), null);
assert.equal(defaultExcelPlan().currency, "LKR");

// 2. Presentation planner enforces title/closing layouts and safe slide count
const deck = parsePresentationPlan(`{
  "title": "ලංකාවේ සූර්ය බලශක්තිය",
  "slides": [
    { "title": "Intro", "body": ["Subtitle"], "layout": "two-column" },
    { "title": "Problem", "body": ["Rising cost", "Grid pressure"], "layout": "kpi" },
    { "title": "Solution", "body": ["Rooftop solar", "Battery backup"], "layout": "timeline" },
    { "title": "Outcome", "body": ["Lower bills", "Cleaner power"], "layout": "two-column" }
  ]
}`);
assert.ok(deck);
assert.equal(deck.title, "ලංකාවේ සූර්ය බලශක්තිය");
assert.equal(deck.slides.length, 5);
assert.equal(deck.slides[0].layout, "title");
assert.equal(deck.slides[deck.slides.length - 1].layout, "closing");
assert.equal(parsePresentationPlan("{}"), null);
assert.equal(defaultPresentationPlan("Solar roadmap").slides.length, 8);

// 3. Ensure keyword/regex guessing was completely removed from both builders
const excelSrc = readFileSync(resolve(process.cwd(), "lib/excelBuilder.server.ts"), "utf8");
assert.doesNotMatch(excelSrc, /includes\("budget"\)|includes\("expense"\)|includes\("invoice"\)|බජට්|වියදම්|ඉන්වොයිස්/);
assert.match(excelSrc, /planExcelWorkbook/);

const presSrc = readFileSync(resolve(process.cwd(), "lib/presentationBuilder.server.ts"), "utf8");
assert.doesNotMatch(presSrc, /about\|on\|for|ගැන\|සඳහා|slides\?\|pages\?\|ස්ලයිඩ්/);
assert.match(presSrc, /planPresentationDeck/);

console.log("PASS: verify-artifact-planners.ts");
