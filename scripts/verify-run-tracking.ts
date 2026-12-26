import assert from "node:assert/strict";
import { hasFailedRun, runStates, runVerdict, withRunFollowUp } from "../lib/runTracking";

const run = (status: string, name = "kyvorix_get_development_task_status", extra: object = {}) => ({ name, result: { ok: true, job: { id: "j1", status }, ...extra } });
const queued = [run("queued", "kyvorix_run_development_tasks")];
assert.equal(runStates(queued)[0].finished, false);
assert.match(runVerdict(queued), /NOT FINISHED/);
assert.equal(hasFailedRun(queued), false);

const open = withRunFollowUp([], queued);
assert.equal(open.length, 1);
assert.equal(open[0].status, "in_progress");
assert.equal(withRunFollowUp(open, queued).length, 1);
assert.equal(withRunFollowUp([], [run("running")]).length, 0, "a status question does not keep the task open");

const failed = [...queued, run("failed", undefined, { failedStep: { name: "build" } })];
assert.equal(hasFailedRun(failed), true);
assert.match(runVerdict(failed), /DID NOT PASS \(failed, failed step: build\)/);
assert.equal(withRunFollowUp(open, failed)[0].status, "done");
assert.match(runVerdict([...queued, run("completed")]), /run j1: PASSED/);
for (const status of ["cancelled", "timed_out"]) assert.match(runVerdict([run(status)]), /DID NOT PASS/);
assert.equal(runVerdict([{ name: "kyvorix_run_development_tasks", result: { ok: false, code: "approval_required" } }]), "");
assert.deepEqual(withRunFollowUp([{ title: "a", status: "done" }], []), [{ title: "a", status: "done" }]);
console.log("run tracking tests passed");
