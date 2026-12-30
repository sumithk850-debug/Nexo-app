import assert from "node:assert";
import { detectStuckLoop, gateBrowserAction, isPublicWebUrl, parseBrowserAction, parseUserInput, type PageElement } from "../lib/browserActions";
import { detectFrameMime } from "../lib/commandImages";

const elements: PageElement[] = [
  { i: 0, tag: "input", type: "text", label: "Name", submits: false, secret: false },
  { i: 1, tag: "input", type: "password", label: "Password", submits: false, secret: true },
  { i: 2, tag: "button", type: "submit", label: "Go", submits: true, secret: false },
  { i: 3, tag: "select", type: "", label: "Country", submits: false, secret: false, options: ["Sri Lanka", "Japan"] },
];
const action = (raw: object) => parseBrowserAction(JSON.stringify(raw), elements)!;
assert.strictEqual(gateBrowserAction(action({ action: "type", index: 0, text: "a" }), elements), "allow");
assert.strictEqual(gateBrowserAction(action({ action: "type", index: 1, text: "a" }), elements), "refuse", "passwords are never typed");
assert.strictEqual(gateBrowserAction(action({ action: "click", index: 2 }), elements), "ask", "sending a form needs approval");
assert.strictEqual(gateBrowserAction(action({ action: "click", index: 0, sensitive: true }), elements), "ask");
assert.strictEqual(parseBrowserAction('{"action":"click","index":9}', elements), null);
assert.strictEqual(parseBrowserAction('{"action":"evaluate","code":"x"}', elements), null);
for (const url of ["http://localhost:3000", "http://169.254.169.254/latest", "http://10.0.0.5", "file:///etc/passwd", "http://[::1]/", "https://user:pw@example.com"]) {
  assert.strictEqual(isPublicWebUrl(url), false, url);
}
assert.strictEqual(isPublicWebUrl("https://example.com/a"), true);
const tools = [{ name: "buy", description: "", schema: "" }];
const tool = parseBrowserAction('{"action":"tool","name":"buy","args":{}}', elements, tools)!;
assert.strictEqual(gateBrowserAction(tool, elements), "ask", "a page tool always needs approval");
assert.strictEqual(parseBrowserAction('{"action":"tool","name":"other"}', elements, tools), null, "only tools the page offers");
assert.strictEqual(parseBrowserAction('{"action":"handoff"}', elements)!.action, "handoff");
assert.deepStrictEqual(parseUserInput({ type: "tap", x: 0.5, y: 1 }), { type: "tap", x: 0.5, y: 1 });
for (const input of [{ type: "tap", x: 2, y: 0 }, { type: "text", text: "a".repeat(501) }, { type: "key", key: "F12" }, { type: "goto", url: "http://127.0.0.1" }, { type: "evaluate" }]) {
  assert.strictEqual(parseUserInput(input), null, input.type);
}
assert.deepStrictEqual(parseUserInput({ type: "viewport", mode: "desktop" }), { type: "viewport", mode: "desktop" });
assert.deepStrictEqual(parseUserInput({ type: "viewport", mode: "mobile" }), { type: "viewport", mode: "mobile" });
assert.strictEqual(parseUserInput({ type: "viewport", mode: "tablet" }), null);
assert.strictEqual(detectStuckLoop(["Click Go", "Click Go"], "https://example.com").stuck, true);
assert.strictEqual(detectStuckLoop(["Scroll down", "Scroll up", "Scroll down", "Scroll up"], "https://example.com").stuck, true);
assert.strictEqual(detectStuckLoop(["Open home", "Click search", "Type phone"], "https://example.com").stuck, false);
assert.deepStrictEqual(parseBrowserAction('{"action":"select","index":3,"value":"Sri Lanka"}', elements), { action: "select", index: 3, value: "Sri Lanka", note: "", sensitive: false });
assert.strictEqual(parseBrowserAction('{"action":"select","index":0,"value":"x"}', elements), null, "select only targets select elements");
assert.deepStrictEqual(parseBrowserAction('{"action":"tab","index":1}', elements), { action: "tab", index: 1, note: "", sensitive: false });
assert.strictEqual(gateBrowserAction(action({ action: "tab", index: 1 }), elements), "allow");
assert.deepStrictEqual(parseUserInput({ type: "tab", index: 2 }), { type: "tab", index: 2 });
assert.deepStrictEqual(parseUserInput({ type: "save_login" }), { type: "save_login" });
assert.strictEqual(detectFrameMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
assert.strictEqual(detectFrameMime(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0])), "image/webp");
assert.strictEqual(detectFrameMime(new Uint8Array([0x00, 0x01, 0x02, 0x03])), null);
console.log("Browser agent checks passed: approvals, refused fields, select/tab, save_login, WebP magic bytes, viewport toggle, stuck-loop detection.");
