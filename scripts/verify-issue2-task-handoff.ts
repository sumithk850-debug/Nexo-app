import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { containsLeakedToolCallText, stripRawToolCallText } from "../lib/toolTextGuard";

// 1. Exact leaked fence from Screenshot 2 must be detected and stripped (closed & streaming).
const leakedClosed = 'Starting audit.\n\n```tool_call\nkyvorix_run_development_tasks(tasks=["audit"])\n```\n\nDone.';
assert.equal(containsLeakedToolCallText(leakedClosed), true, "closed ```tool_call fence must be detected");
assert.equal(
  stripRawToolCallText(leakedClosed, { streaming: false }),
  "Starting audit.\n\nDone.",
  "closed ```tool_call fence must be stripped cleanly"
);

const leakedStreaming = 'Starting audit.\n\n```tool_call\nkyvorix_run_development_tasks(tasks=["audit';
assert.equal(containsLeakedToolCallText(leakedStreaming), true, "unclosed ```tool_call fence must be detected");
assert.equal(
  stripRawToolCallText(leakedStreaming, { streaming: true }).trim(),
  "Starting audit.",
  "unclosed ```tool_call fence must be hidden while streaming"
);

// 2. Untagged fence with bare known tool call must also be detected and stripped.
const untaggedLeak = 'Running now.\n\n```\nkyvorix_run_development_tasks(tasks=["clone", "audit"])\n```';
assert.equal(containsLeakedToolCallText(untaggedLeak), true);
assert.equal(stripRawToolCallText(untaggedLeak, { streaming: false }).trim(), "Running now.");

// 3. Normal code/doc fences must remain intact.
const normalJs = 'Example:\n\n```js\nconsole.log("hello");\n```';
assert.equal(containsLeakedToolCallText(normalJs), false);
assert.equal(stripRawToolCallText(normalJs, { streaming: false }), normalJs);

const normalXml = 'Docs:\n\n```xml\n<tool_call>example</tool_call>\n```';
assert.equal(containsLeakedToolCallText(normalXml), false);
assert.equal(stripRawToolCallText(normalXml, { streaming: false }), normalXml);

// 4. Native tool loop must tie idempotency to turnStartedAt and NOT count failed validation or status reads as acted.
const nativeTools = readFileSync("lib/nativeTools.server.ts", "utf8");
assert.match(nativeTools, /turn:\$\{Math\.trunc\(turnStartedAt\)\}/);
assert.match(nativeTools, /idempotencyKey:\s*commandIdempotencyKey\(userId,\s*args,\s*context\.userMessage,\s*context\.turnStartedAt\)/);
assert.match(nativeTools, /const isRealRunOutcome =/);
assert.match(nativeTools, /const acted = \(\) => executed\.some\(isRealRunOutcome\);/);
assert.match(nativeTools, /runInputRetried = true;/);
assert.match(nativeTools, /if \(allowed\.has\(RUN_TOOL_NAME\)\) loadedGroups\.add\("command"\);/);

// 5. commandRunContext must explicitly distinguish earlier runs from a new task request.
const reportSrc = readFileSync("lib/commandReport.server.ts", "utf8");
assert.match(reportSrc, /earlier runs already shown in this chat/);
assert.match(reportSrc, /call kyvorix_run_development_tasks fresh for the new task/);

// 6. MissionControlHeader must never stay stuck on WORKING once streaming ends.
const mcSrc = readFileSync("components/MissionControlHeader.tsx", "utf8");
assert.match(mcSrc, /const isWorking = streaming \|\| attachmentState === "preparing";/);
assert.match(mcSrc, /const runningTool = streaming \? \[\.\.\.toolEvents\]\.reverse\(\)\.find/);
assert.doesNotMatch(mcSrc, /streaming \|\| runningTool \? "WORKING"/);

console.log("PASS: verify-issue2-task-handoff");
