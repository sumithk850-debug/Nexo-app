import assert from "node:assert/strict";
import {
  COMMAND_EXECUTION_MAX_MINUTES,
  COMMAND_TASKS,
  ENVIRONMENT_ACCESS_DISABLED_MESSAGE,
  getCommandDeadline,
  isCommandDeadlineExceeded,
  isEnvironmentAccessEnabled,
  normalizeCommandTasks,
} from "../lib/commandExecutionPolicy";

assert.equal(COMMAND_EXECUTION_MAX_MINUTES, 240, "A task must never exceed four hours.");
assert.equal(isEnvironmentAccessEnabled(false), false, "Environment Access defaults off.");
assert.equal(isEnvironmentAccessEnabled(undefined), false, "Missing settings must fail closed.");
assert.equal(isEnvironmentAccessEnabled("true"), false, "Only a literal boolean true enables access.");
assert.equal(isEnvironmentAccessEnabled(true), true);
assert.ok(ENVIRONMENT_ACCESS_DISABLED_MESSAGE.includes("Settings → Environment Access"));
assert.deepEqual(normalizeCommandTasks(["build", "lint"]), ["build", "lint"]);
assert.equal(normalizeCommandTasks([]), null);
assert.equal(normalizeCommandTasks(["build", "build"]), null);
assert.equal(normalizeCommandTasks(["build; rm -rf /"]), null, "Arbitrary shell strings must be rejected.");
assert.equal(normalizeCommandTasks(["unknown"]), null);
assert.equal(normalizeCommandTasks(["build", "lint", "live-progress", "action-engine", "durable-missions", "git-status", "diff-check", "extra"]), null);
for (const [id, task] of Object.entries(COMMAND_TASKS)) {
  assert.ok(task.label.length > 0, `${id} must have a display label`);
  assert.ok(task.command.length > 0, `${id} must map to a fixed command`);
  assert.doesNotMatch(task.command, /[;&|<>\n]/, `${id} must not contain shell chaining`);
}
const start = new Date("2026-11-29T12:00:00.000Z");
const deadline = getCommandDeadline(start);
assert.equal(deadline.toISOString(), "2026-11-29T16:00:00.000Z");
assert.equal(isCommandDeadlineExceeded("2026-11-29T15:59:59.999Z", deadline), false);
assert.equal(isCommandDeadlineExceeded(deadline, deadline), true);
assert.equal(isCommandDeadlineExceeded("not-a-date", deadline), true);
console.log("Command execution policy regression checks passed.");
