import assert from "node:assert/strict";
import { finishLiveToolCall, safeEmit, startLiveToolCall } from "../lib/liveToolEvents";
import type { ActionEvent } from "../lib/actionEngine";

const seen: ActionEvent[] = [];
const emit = (e: ActionEvent) => { seen.push(e); };
const base = { emit, id: "plan-0-0-github_read_file", provider: "github" as const, operation: "github_read_file", target: "owner/repo:README.md" };

// success: running -> verifying -> succeeded (verified), never invalid
const call = startLiveToolCall(base);
assert.ok(call);
assert.deepEqual(seen.map((e) => e.phase), ["running"]);
finishLiveToolCall({ emit, call, failed: false, summary: "Read README.md." });
assert.deepEqual(seen.map((e) => e.phase), ["running", "verifying", "succeeded"]);
assert.equal(seen.at(-1)?.verification, "result_checked");
assert.equal(new Set(seen.map((e) => e.id)).size, 3);

// failure: running -> failed
seen.length = 0;
const failing = startLiveToolCall({ ...base, id: "plan-0-1-x" });
finishLiveToolCall({ emit, call: failing, failed: true, summary: "Not Found" });
assert.deepEqual(seen.map((e) => e.phase), ["running", "failed"]);

// a throwing listener never breaks the tool
const bad = () => { throw new Error("closed stream"); };
const c3 = startLiveToolCall({ ...base, id: "plan-0-2-x", emit: bad });
assert.ok(c3);
finishLiveToolCall({ emit: bad, call: c3, failed: false, summary: "ok" });
safeEmit(bad, seen[0]);

// no listener: no-op
assert.equal(startLiveToolCall({ ...base, emit: undefined }), null);
console.log("live tool events: ok");
