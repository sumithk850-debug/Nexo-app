import assert from "node:assert/strict";
import { runTwinSimulation, type TwinModel, type TwinScenario } from "../lib/realityTwin/engine";

const model: TwinModel = {
  id: "web-app",
  name: "Sample web application",
  initialState: { users: 0, requests: 0, healthy: true },
  invariants: [
    { id: "users-nonnegative", path: "users", operator: "gte", value: 0, description: "User count never becomes negative" },
    { id: "service-healthy", path: "healthy", operator: "truthy", description: "Service remains healthy" },
  ],
};
const scenario: TwinScenario = {
  id: "signup-flow",
  name: "Signup workflow",
  seed: 42,
  events: [
    { id: "signup", at: 1, type: "increment", path: "users", value: 1 },
    { id: "request", at: 2, type: "increment", path: "requests", value: 1 },
    { id: "check", at: 3, type: "assert", path: "users", operator: "gte", value: 1 },
  ],
};
const first = runTwinSimulation(model, scenario);
const second = runTwinSimulation(model, scenario);
assert.deepEqual(first, second, "same model and seed must produce identical results");
assert.equal(first.status, "passed");
assert.equal(first.finalState.users, 1);
assert.equal(first.metrics.assertionsPassed, 1);
assert.ok(first.invariants.every((item) => item.passed));

const failure = runTwinSimulation(model, {
  ...scenario,
  id: "failure-case",
  events: [{ id: "outage", at: 1, type: "failure", note: "Simulated service outage", severity: "high" }],
});
assert.equal(failure.status, "attention");
assert.equal(failure.metrics.failuresInjected, 1);

assert.throws(() => runTwinSimulation(model, {
  ...scenario,
  events: [{ id: "unsafe", at: 1, type: "set", path: "__proto__", value: "blocked" }],
}), /Invalid state path/);
assert.throws(() => runTwinSimulation(model, {
  ...scenario,
  events: [
    { id: "later", at: 2, type: "set", path: "users", value: 1 },
    { id: "earlier", at: 1, type: "set", path: "users", value: 2 },
  ],
}), /non-decreasing/);
assert.throws(() => runTwinSimulation(model, {
  ...scenario,
  events: Array.from({ length: 501 }, (_, index) => ({ id: String(index), at: index, type: "set" as const, path: "users", value: index })),
}), /at most 500/);

console.log("Reality Twin deterministic runtime checks passed.");
