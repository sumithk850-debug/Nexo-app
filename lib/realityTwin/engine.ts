export type TwinValue = string | number | boolean | null;
export type TwinState = Record<string, TwinValue>;

export type TwinInvariant = {
  id: string;
  path: string;
  operator: "eq" | "gte" | "lte" | "truthy";
  value?: TwinValue;
  description: string;
};

export type TwinModel = {
  id: string;
  name: string;
  initialState: TwinState;
  invariants?: TwinInvariant[];
};

export type TwinEvent =
  | { id: string; at: number; type: "set"; path: string; value: TwinValue; note?: string }
  | { id: string; at: number; type: "increment"; path: string; value: number; note?: string }
  | { id: string; at: number; type: "assert"; path: string; operator: "eq" | "gte" | "lte" | "truthy"; value?: TwinValue; note?: string }
  | { id: string; at: number; type: "failure"; note: string; severity?: "low" | "medium" | "high" }
  | { id: string; at: number; type: "random-integer"; path: string; min: number; max: number; note?: string };

export type TwinScenario = {
  id: string;
  name: string;
  seed: number;
  events: TwinEvent[];
};

export type TwinTimelineEntry = {
  eventId: string;
  at: number;
  status: "applied" | "passed" | "failed" | "error";
  message: string;
  stateSnapshot: TwinState;
};

export type TwinInvariantResult = {
  id: string;
  description: string;
  passed: boolean;
  actual: TwinValue | undefined;
};

export type TwinSimulationResult = {
  modelId: string;
  scenarioId: string;
  seed: number;
  status: "passed" | "attention" | "blocked";
  finalState: TwinState;
  timeline: TwinTimelineEntry[];
  invariants: TwinInvariantResult[];
  metrics: {
    eventsTotal: number;
    eventsApplied: number;
    assertionsPassed: number;
    assertionsFailed: number;
    failuresInjected: number;
    duration: number;
  };
};

const MAX_EVENTS = 500;
const SAFE_PATH = /^[a-zA-Z][a-zA-Z0-9_.-]{0,99}$/;

function cloneState(state: TwinState): TwinState {
  return { ...state };
}

function readPath(state: TwinState, path: string): TwinValue | undefined {
  if (!SAFE_PATH.test(path)) return undefined;
  return state[path];
}

function writePath(state: TwinState, path: string, value: TwinValue): void {
  if (!SAFE_PATH.test(path)) throw new Error("Unsafe or invalid state path.");
  state[path] = value;
}

function compare(actual: TwinValue | undefined, operator: "eq" | "gte" | "lte" | "truthy", expected?: TwinValue): boolean {
  if (operator === "eq") return actual === expected;
  if (operator === "truthy") return Boolean(actual);
  if (typeof actual !== "number" || typeof expected !== "number" || !Number.isFinite(actual) || !Number.isFinite(expected)) return false;
  return operator === "gte" ? actual >= expected : actual <= expected;
}

function createRandom(seed: number): () => number {
  let state = (Math.trunc(seed) >>> 0) || 1;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function validate(model: TwinModel, scenario: TwinScenario): void {
  if (!model.id || !model.name) throw new Error("A model id and name are required.");
  if (!scenario.id || !scenario.name) throw new Error("A scenario id and name are required.");
  if (!Number.isSafeInteger(scenario.seed)) throw new Error("The scenario seed must be a safe integer.");
  if (!Array.isArray(scenario.events) || scenario.events.length > MAX_EVENTS) throw new Error(`A scenario may contain at most ${MAX_EVENTS} events.`);
  const ids = new Set<string>();
  let previousAt = -1;
  for (const event of scenario.events) {
    if (!event.id || ids.has(event.id)) throw new Error("Event ids must be present and unique.");
    ids.add(event.id);
    if (!Number.isFinite(event.at) || event.at < 0 || event.at < previousAt) throw new Error("Events must use non-negative, non-decreasing virtual timestamps.");
    previousAt = event.at;
    if ("path" in event && !SAFE_PATH.test(event.path)) throw new Error(`Invalid state path: ${event.path}`);
    if (event.type === "increment" && !Number.isFinite(event.value)) throw new Error("Increment values must be finite numbers.");
    if (event.type === "random-integer" && (!Number.isSafeInteger(event.min) || !Number.isSafeInteger(event.max) || event.max < event.min)) {
      throw new Error("Random integer bounds must be safe integers with max >= min.");
    }
  }
}

export function runTwinSimulation(model: TwinModel, scenario: TwinScenario): TwinSimulationResult {
  validate(model, scenario);
  const state = cloneState(model.initialState);
  const random = createRandom(scenario.seed);
  const timeline: TwinTimelineEntry[] = [];
  let assertionsPassed = 0;
  let assertionsFailed = 0;
  let failuresInjected = 0;
  let eventsApplied = 0;

  for (const event of scenario.events) {
    let status: TwinTimelineEntry["status"] = "applied";
    let message = event.note || event.type;

    try {
      if (event.type === "set") {
        writePath(state, event.path, event.value);
      } else if (event.type === "increment") {
        const current = readPath(state, event.path);
        if (typeof current !== "number" || !Number.isFinite(current)) throw new Error(`State ${event.path} is not numeric.`);
        writePath(state, event.path, current + event.value);
      } else if (event.type === "assert") {
        const passed = compare(readPath(state, event.path), event.operator, event.value);
        status = passed ? "passed" : "failed";
        message = message || (passed ? "Assertion passed." : `Assertion failed for ${event.path}.`);
        if (passed) assertionsPassed += 1;
        else assertionsFailed += 1;
      } else if (event.type === "failure") {
        failuresInjected += 1;
        status = "failed";
        message = event.note;
      } else {
        const value = event.min + Math.floor(random() * (event.max - event.min + 1));
        writePath(state, event.path, value);
      }
      if (status === "applied" || status === "passed") eventsApplied += 1;
    } catch (error) {
      status = "error";
      message = error instanceof Error ? error.message : "Simulation event failed.";
    }

    timeline.push({ eventId: event.id, at: event.at, status, message, stateSnapshot: cloneState(state) });
  }

  const invariants = (model.invariants || []).map((invariant) => {
    const actual = readPath(state, invariant.path);
    return {
      id: invariant.id,
      description: invariant.description,
      passed: compare(actual, invariant.operator, invariant.value),
      actual,
    };
  });
  const invariantFailures = invariants.filter((item) => !item.passed).length;
  const hasErrors = timeline.some((item) => item.status === "error");
  const status: TwinSimulationResult["status"] = hasErrors
    ? "blocked"
    : assertionsFailed > 0 || failuresInjected > 0 || invariantFailures > 0
      ? "attention"
      : "passed";

  return {
    modelId: model.id,
    scenarioId: scenario.id,
    seed: scenario.seed,
    status,
    finalState: cloneState(state),
    timeline,
    invariants,
    metrics: {
      eventsTotal: scenario.events.length,
      eventsApplied,
      assertionsPassed,
      assertionsFailed,
      failuresInjected,
      duration: scenario.events.length ? scenario.events[scenario.events.length - 1].at : 0,
    },
  };
}
