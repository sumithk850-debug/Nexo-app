import assert from "node:assert/strict";
import { parseCards, parseSteps, parseToneHref, speakableRichBlocks } from "../lib/richBlocks";

assert.deepEqual(parseToneHref("#kvx-red"), { kind: "badge", tone: "red" });
assert.deepEqual(parseToneHref("#kvx-text-green"), { kind: "text", tone: "green" });
assert.equal(parseToneHref("#kvx-pink"), null);
assert.equal(parseToneHref("https://example.com/#kvx-red"), null);
assert.deepEqual(parseCards("green | 12 | Tests passed\nbad line\npink | 1 | x"), [{ tone: "green", value: "12", label: "Tests passed" }]);
const steps = parseSteps("done | Clone | ok\nprogress 140 | Build | a | b\nconstructor | x\npending | Deploy");
assert.deepEqual(steps.map((step) => [step.state, step.percent, step.detail]), [["done", null, "ok"], ["progress", 100, "a | b"], ["pending", null, ""]]);
assert.equal(speakableRichBlocks("```kvx-cards\nred | 2 | Errors\n```").trim(), "red, 2, Errors");
console.log("Rich block checks passed.");
