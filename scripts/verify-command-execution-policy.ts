import assert from "node:assert/strict";
import {
  COMMAND_EXECUTION_MAX_MINUTES,
  COMMAND_EXECUTION_MAX_TASKS,
  COMMAND_TASKS,
  ENVIRONMENT_ACCESS_DISABLED_MESSAGE,
  getCommandDeadline,
  isCommandDeadlineExceeded,
  isEnvironmentAccessEnabled,
  normalizeCommandTasks,
  normalizeRepositoryFullName,
} from "../lib/commandExecutionPolicy";

assert.equal(COMMAND_EXECUTION_MAX_MINUTES, 240);
assert.equal(COMMAND_EXECUTION_MAX_TASKS, 10);
assert.equal(isEnvironmentAccessEnabled(false), false);
assert.equal(isEnvironmentAccessEnabled(undefined), false);
assert.equal(isEnvironmentAccessEnabled("true"), false);
assert.equal(isEnvironmentAccessEnabled(true), true);
assert.ok(ENVIRONMENT_ACCESS_DISABLED_MESSAGE.includes("Settings → Environment Access"));

assert.deepEqual(normalizeCommandTasks(["clone", "install", "build"]), ["clone", "install", "build"]);
assert.deepEqual(normalizeCommandTasks(["inspect", "test"]), ["inspect", "test"]);
assert.deepEqual(normalizeCommandTasks(["clone", "audit"]), ["clone", "audit"]);
assert.equal(normalizeCommandTasks([]), null);
assert.equal(normalizeCommandTasks(["build", "build"]), null);
assert.equal(normalizeCommandTasks(["build; rm -rf /"]), null);
assert.equal(normalizeCommandTasks(["unknown"]), null);
assert.equal(normalizeCommandTasks(Array(11).fill("build")), null);

for (const [id, task] of Object.entries(COMMAND_TASKS)) {
  assert.ok(task.label.length > 0, `${id} must have a display label`);
  assert.ok(task.command.length > 0, `${id} must map to a fixed operation`);
}
assert.equal(normalizeRepositoryFullName("owner/repo"), "owner/repo");
assert.equal(normalizeRepositoryFullName("owner/repo/subdir"), null);
assert.equal(normalizeRepositoryFullName("../repo"), null);
assert.equal(normalizeRepositoryFullName("owner/.."), null);
assert.equal(normalizeRepositoryFullName("https://github.com/owner/repo"), null);
assert.equal(normalizeRepositoryFullName("owner/repo\n"), "owner/repo");

const start = new Date("2026-11-29T12:00:00.000Z");
const deadline = getCommandDeadline(start);
assert.equal(deadline.toISOString(), "2026-11-29T16:00:00.000Z");
assert.equal(isCommandDeadlineExceeded("2026-11-29T15:59:59.999Z", deadline), false);
assert.equal(isCommandDeadlineExceeded(deadline, deadline), true);
assert.equal(isCommandDeadlineExceeded("not-a-date", deadline), true);
console.log("Universal command execution policy checks passed.");
