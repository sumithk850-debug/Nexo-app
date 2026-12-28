import assert from "node:assert/strict";
import { fitTurnBody, leaseProgress, readLease, TURN_STALE_MS, watcherAction } from "../lib/turnGuard";

const now = 1_000_000;
const browser = leaseProgress("si", { owner: "browser", beat: now, runId: "r" });
assert.equal(watcherAction(browser, now + 1_000), "wait");
assert.equal(watcherAction(browser, now + TURN_STALE_MS + 1), "take_over");
assert.equal(watcherAction(leaseProgress("en", { owner: "server", beat: now, runId: "r" }), now + 999_999), "exit");
// Any ordinary write of the reply (chat request, Stop button) drops the lease and ends the watch.
assert.equal(watcherAction({ lang: "en", steps: [], backgroundStatus: "running" }, now), "exit");
assert.equal(readLease(null), null);

const history = Array.from({ length: 40 }, (_, i) => ({ role: "user" as const, content: `${i}:` + "අ".repeat(5_000) }));
const fitted = fitTurnBody({ history });
assert.equal(fitted.keepalive, true);
assert.ok(fitted.body.history.at(-1)!.content.startsWith("39:"));
assert.equal(fitTurnBody({ history: [{ role: "user", content: "x".repeat(90_000) }] }).keepalive, false);
console.log("turn guard checks passed");
