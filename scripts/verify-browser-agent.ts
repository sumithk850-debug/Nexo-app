import assert from "node:assert";
import { gateBrowserAction, isPublicWebUrl, parseBrowserAction, type PageElement } from "../lib/browserActions";

const elements: PageElement[] = [
  { i: 0, tag: "input", type: "text", label: "Name", submits: false, secret: false },
  { i: 1, tag: "input", type: "password", label: "Password", submits: false, secret: true },
  { i: 2, tag: "button", type: "submit", label: "Go", submits: true, secret: false },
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
console.log("Browser agent checks passed: approvals, refused fields, action parsing, private addresses.");
