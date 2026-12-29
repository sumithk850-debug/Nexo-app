import assert from "node:assert/strict";
import {
  CONNECT_REQUEST_HEADER,
  createConnectRequestBlock,
  parseConnectRequestBlocks,
  parseConnectRequestsHeader,
  stripConnectRequestBlocks,
} from "../lib/integrationConnectBlock";
import {
  CONNECTABLE_INTEGRATIONS,
  DEFAULT_INTENT_DECISION,
  INTENT_ROUTER_SYSTEM_PROMPT,
  parseIntentDecision,
} from "../lib/intentRouter";

assert.equal(CONNECT_REQUEST_HEADER, "X-Kyvorix-Connect-Requests");

// Roundtrip header parsing, dedupe, validation, max 3 cap
const header = encodeURIComponent(
  JSON.stringify([
    { integration: "github", state: "disconnected", reason: "Connect\nGitHub   account." },
    { integration: "github", state: "disabled", reason: "Duplicate ignored" },
    { integration: "unknown_service", state: "disconnected" },
    { integration: "vercel", state: "disconnected" },
    { integration: "browser", state: "disabled", reason: "Turn it back on." },
    { integration: "supabase", state: "disconnected" }, // capped at 3
  ])
);
const parsedHeader = parseConnectRequestsHeader(header);
assert.equal(parsedHeader.length, 3);
assert.deepEqual(parsedHeader[0], {
  integration: "github",
  state: "disconnected",
  reason: "Connect GitHub account.",
});
assert.deepEqual(parsedHeader[1], { integration: "vercel", state: "disconnected" });
assert.deepEqual(parsedHeader[2], {
  integration: "browser",
  state: "disabled",
  reason: "Turn it back on.",
});
assert.deepEqual(parseConnectRequestsHeader("not-json"), []);
assert.deepEqual(parseConnectRequestsHeader(null), []);

// Block roundtrip + strip
const block1 = createConnectRequestBlock({
  integration: "wikipedia",
  state: "disabled",
  reason: "Turn on Wikipedia to fetch summaries.",
});
const block2 = createConnectRequestBlock({
  integration: "supabase",
  state: "disconnected",
});
const message = `${block1}\n\n${block2}\n\nHello, please connect these first!`;
const parsedBlocks = parseConnectRequestBlocks(message);
assert.equal(parsedBlocks.length, 2);
assert.equal(parsedBlocks[0].integration, "wikipedia");
assert.equal(parsedBlocks[0].state, "disabled");
assert.equal(parsedBlocks[1].integration, "supabase");
assert.equal(parsedBlocks[1].state, "disconnected");
assert.equal(stripConnectRequestBlocks(message), "Hello, please connect these first!");

// Invalid block is ignored
assert.deepEqual(
  parseConnectRequestBlocks("```kyvorix-connect-request\n{\"integration\":\"evil\"}\n```"),
  []
);

// Intent router schema checks (deep model-only understanding, no spurious defaults)
assert.deepEqual(DEFAULT_INTENT_DECISION.needsIntegrations, []);
assert.ok(INTENT_ROUTER_SYSTEM_PROMPT.includes("ANY language"));
assert.ok(INTENT_ROUTER_SYSTEM_PROMPT.includes("Never rely on specific keywords"));

const fullDecision = parseIntentDecision(
  JSON.stringify({
    route: "chat",
    parallel: false,
    tools: true,
    domains: ["github"],
    needsIntegrations: ["github", "fake", "wikipedia"],
    actionKind: "inspect",
    goal: "Check the user's private repository errors",
  })
);
assert.ok(fullDecision);
assert.deepEqual(fullDecision.needsIntegrations, ["github", "wikipedia"]);
assert.equal(fullDecision.actionKind, "inspect");
assert.equal(fullDecision.goal, "Check the user's private repository errors");

// Legacy JSON without new fields remains valid and defaults cleanly
const legacyDecision = parseIntentDecision(
  JSON.stringify({ route: "chat", parallel: false, tools: false, domains: [] })
);
assert.ok(legacyDecision);
assert.deepEqual(legacyDecision.needsIntegrations, []);
assert.equal(legacyDecision.actionKind, "answer");

// Ensure every connectable integration is accepted
for (const name of CONNECTABLE_INTEGRATIONS) {
  const res = parseIntentDecision(
    JSON.stringify({
      route: "chat",
      parallel: false,
      tools: true,
      domains: [],
      needsIntegrations: [name],
      actionKind: "inspect",
    })
  );
  assert.ok(res && res.needsIntegrations.includes(name));
}

console.log("PASS: verify-integration-connect");
