// Checks for pasted GitHub/Vercel tokens: removal from text, private header, read-only use, revoke reminder.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  containsSecretToken, detectSecretTokens, encodeEphemeralTokens, ephemeralKinds, ephemeralTokenPrompt,
  parseEphemeralTokens, parseUsedKinds, revokeReminder, stripSecretTokens,
} from "../lib/ephemeralTokens";

const gh = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
const pat = "github_pat_" + "11ABCDEFG0abcdefghij_klmnopqrstuvwxyz0123456789ABCDEF";
const vc = "vcp_" + "Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56Qr78St90";

// 1. Detection and stripping: only real tokens, each removed everywhere.
assert.deepEqual(detectSecretTokens(`look ${gh} and ${vc} and ${gh}`).map((t) => t.kind), ["github", "vercel"]);
assert.equal(detectSecretTokens(pat)[0].kind, "github");
assert.equal(detectSecretTokens("ghp_short vcp_x hello").length, 0);
assert.ok(containsSecretToken(`x ${vc}`) && !containsSecretToken("no secrets here"));
const stripped = stripSecretTokens(`check ${gh} then ${vc} please ${pat}`);
assert.ok(!stripped.includes(gh) && !stripped.includes(vc) && !stripped.includes(pat), "no token may survive stripping");
assert.match(stripped, /\[GitHub token held privately\]/);
assert.match(stripped, /\[Vercel token held privately\]/);

// 2. Header round trip: only valid tokens, never garbage, and no plain token text in the header value.
const encoded = encodeEphemeralTokens({ github: gh, vercel: vc })!;
assert.ok(encoded && !encoded.includes(gh) && /^[A-Za-z0-9_-]+$/.test(encoded));
assert.deepEqual(parseEphemeralTokens(encoded), { github: gh, vercel: vc });
assert.equal(encodeEphemeralTokens({}), null);
assert.equal(encodeEphemeralTokens({ github: "not-a-token" }), null);
assert.deepEqual(parseEphemeralTokens(null), {});
assert.deepEqual(parseEphemeralTokens("%%%"), {});
assert.deepEqual(parseEphemeralTokens("A".repeat(2_000)), {});
assert.deepEqual(parseEphemeralTokens(Buffer.from(JSON.stringify({ github: "evil", extra: gh })).toString("base64url")), {});
assert.deepEqual(parseEphemeralTokens(Buffer.from(JSON.stringify([gh])).toString("base64url")), {});
assert.deepEqual(ephemeralKinds({ vercel: vc }), ["vercel"]);
assert.deepEqual(parseUsedKinds("vercel, github, x"), ["vercel", "github"]);

// 3. The revoke reminder and the model prompt never contain a token value and name the right service.
for (const text of [revokeReminder(["github", "vercel"], "en"), revokeReminder(["vercel"], "si"), ephemeralTokenPrompt(["vercel"])]) {
  assert.ok(!detectSecretTokens(text).length && text.length > 0);
}
assert.match(revokeReminder(["vercel"], "en"), /revoke/i);
assert.match(revokeReminder(["vercel"], "si"), /revoke/);
assert.equal(revokeReminder([], "en"), "");
assert.match(ephemeralTokenPrompt(["github"]), /READ-ONLY/);

// 4. Wiring (source level): header read server-side, text scrubbed, read-only tools, reminder shown, memory-only storage.
const route = readFileSync("app/api/chat/route.ts", "utf8");
const toolsRoute = readFileSync("app/api/native-tools/route.ts", "utf8");
const native = readFileSync("lib/nativeTools.server.ts", "utf8");
const page = readFileSync("app/page.tsx", "utf8");
const store = readFileSync("lib/ephemeralTokenStore.ts", "utf8").split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");
const composer = readFileSync("components/ChatInput.tsx", "utf8");
for (const source of [route, toolsRoute]) {
  assert.match(source, /parseEphemeralTokens\(/);
  assert.match(source, /stripSecretTokens\(/);
  assert.match(source, /ephemeralTokens/);
}
assert.match(route, /EPHEMERAL_TOKEN_USED_HEADER/);
assert.match(native, /ephemeral\.vercel/);
assert.match(native, /ephemeral\.github/);
// Pasted tokens never open MCP write tools or approval-gated command tools.
const defsBlock = native.slice(native.indexOf("export async function getNativeToolDefinitions"), native.indexOf("async function githubConnection"));
assert.match(defsBlock, /if \(!githubReady && ephemeral\.github\) definitions\.push\(\.\.\.GITHUB_TOOLS, GITHUB_BATCH_TOOL\);/);
assert.ok(!/ephemeral[^\n]*getGitHubMcpToolDefinitions|ephemeral[^\n]*COMMAND_EXECUTION_TOOL/.test(defsBlock));
// An unconnected GitHub token must name one exact repository.
assert.match(native, /Give the exact owner\/repository/);
assert.equal(page.split("heldEphemeralTokenHeaders()").length - 1, 4, "every request site, including the turn guard, must send the held-token header");
assert.match(page, /releaseHeldEphemeralTokens\(\)/);
assert.match(page, /revokeReminder\(usedTokenKinds/);
assert.match(composer, /detectSecretTokens/);
for (const forbidden of ["localStorage", "sessionStorage", "document.cookie", "indexedDB", "fetch("]) {
  assert.ok(!store.includes(forbidden), `token store must not use ${forbidden}`);
}
// The retired save-to-database path is no longer used for pasted tokens.
assert.ok(!/personal-token/.test(page), "pasted tokens must not be sent to a save endpoint");
// No token-looking literal anywhere in the changed files.
for (const [name, text] of Object.entries({ route, toolsRoute, native, page, store, composer })) {
  assert.ok(!/ghp_[A-Za-z0-9]{20,}|vcp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}/.test(text), `${name} must not contain a token literal`);
}

console.log("verify-ephemeral-tokens: all checks passed");
