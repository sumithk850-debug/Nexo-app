import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";

/** Checks the 30-day token rule, the secure-panel chat marker and the token route. */
const root = path.resolve(__dirname, "..");
const moduleInternals = Module as unknown as { _load: (request: string, parent: unknown, isMain: boolean) => unknown };
const originalLoad = moduleInternals._load;

let upsertResult: { error: null | { code?: string; message?: string } } = { error: null };
const upserts: Array<Record<string, unknown>> = [];
moduleInternals._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === "server-only") return {};
  if (request === "next/server") return { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } };
  if (request === "@/lib/requestAuth.server") return { requireVerifiedUser: async () => ({ user: { id: "u1" }, response: null }) };
  if (request === "@/lib/githubApp.server") return { githubApiHeaders: (token: string) => ({ Authorization: `Bearer ${token}` }) };
  if (request === "@/lib/githubToken.server") return { encryptGithubToken: (t: string) => "enc-" + Buffer.from(t).toString("base64").padEnd(24, "="), decryptGithubToken: (t: string) => Buffer.from(t.slice(4), "base64").toString() };
  if (request === "@/lib/supabaseAdmin.server") {
    return { getSupabaseAdmin: () => ({ from: () => ({ upsert: async (row: Record<string, unknown>) => { upserts.push(row); return upsertResult; } }) }) };
  }
  if (request.startsWith("@/")) return originalLoad.call(Module, path.join(root, request.slice(2)), parent, isMain);
  return originalLoad.call(Module, request, parent, isMain);
};

async function main() {
  const { parseTokenExpiration } = require(path.join(root, "lib/githubRepoTokens.server.js"));
  const blocks = require(path.join(root, "lib/tokenRequestBlock.js"));
  const route = require(path.join(root, "app/api/github/repo-token/route.js"));

  // ---- 30-day rule ----
  const now = Date.parse("2026-12-04T00:00:00Z");
  const iso = (days: number) => new Date(now + days * 86_400_000).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
  assert.ok(parseTokenExpiration(iso(30), now), "30 days is accepted");
  assert.ok(parseTokenExpiration(iso(7), now), "shorter is accepted");
  assert.equal(parseTokenExpiration(iso(45), now), null, "longer than ~30 days is refused");
  assert.equal(parseTokenExpiration(iso(-1), now), null, "already expired is refused");
  assert.equal(parseTokenExpiration(null, now), null, "no expiry header (classic / non-expiring) is refused");
  assert.equal(parseTokenExpiration("garbage", now), null);

  // ---- chat marker ----
  const marker = blocks.createTokenRequestBlock({ repository: "acme/secret" });
  assert.deepEqual(blocks.parseTokenRequestBlocks(`hi\n\n${marker}\n\ntext`), [{ repository: "acme/secret" }]);
  assert.equal(blocks.stripTokenRequestBlocks(`hi\n\n${marker}\n\ntext`), "hi\n\ntext");
  assert.deepEqual(blocks.parseTokenRequestBlocks("```kyvorix-token-request\n{\"repository\":\"../../etc\"}\n```"), []);
  assert.deepEqual(blocks.parseTokenRequestBlocks("```kyvorix-token-request\nnot json\n```"), []);
  assert.deepEqual(blocks.parseTokenRequestsHeader(encodeURIComponent(JSON.stringify(["a/b", "A/B", "bad repo", { repository: "c/d" }]))), [{ repository: "a/b" }, { repository: "c/d" }]);
  assert.deepEqual(blocks.parseTokenRequestsHeader("%E0%A4%A"), []);
  assert.ok(!marker.includes("github_pat"), "the marker never carries a token");

  // ---- route ----
  const realFetch = globalThis.fetch;
  let expiry: string | null = iso(30);
  let repoStatus = 200;
  let userStatus = 200;
  globalThis.fetch = (async (input: unknown) => {
    const url = String(input);
    if (url.endsWith("/user")) return new Response("{}", { status: userStatus, headers: expiry ? { "github-authentication-token-expiration": expiry.replace("2026", "2026") } : {} });
    return new Response("{}", { status: repoStatus });
  }) as typeof fetch;
  const post = (body: unknown) => route.POST({ json: async () => body, headers: new Headers() });
  const token = "github_pat_11AAAA_secretValue123";

  // The mocked "now" differs from the real clock, so build expiry relative to real time.
  const realIso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
  expiry = realIso(29);
  let response = await post({ repository: "acme/secret", token });
  assert.equal(response.status, 200);
  let payload = await response.json();
  assert.equal(payload.saved, true);
  assert.ok(!JSON.stringify(payload).includes(token), "the token is never echoed back");
  assert.equal(upserts.length, 1);
  assert.ok(!String(upserts[0].encrypted_token).includes(token), "stored encrypted");
  assert.equal(upserts[0].repo_full_name, "acme/secret");

  expiry = null;
  response = await post({ repository: "acme/secret", token });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, "token_expiry_invalid");

  expiry = realIso(90);
  response = await post({ repository: "acme/secret", token });
  assert.equal(response.status, 400, "a 90-day token is refused");

  expiry = realIso(10);
  repoStatus = 404;
  response = await post({ repository: "acme/secret", token });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).code, "token_no_access");
  repoStatus = 200;

  userStatus = 401;
  response = await post({ repository: "acme/secret", token });
  assert.equal(response.status, 401);
  userStatus = 200;

  for (const bad of [{ repository: "nope", token }, { repository: "a/b", token: "short" }, { repository: "a/b", token: "has space github_pat_x" }, { repository: "a/b" }]) {
    response = await post(bad);
    assert.equal(response.status, 400);
  }

  const before = upserts.length;
  upsertResult = { error: { code: "42P01", message: 'relation "github_repo_tokens" does not exist' } };
  response = await post({ repository: "acme/secret", token });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, "table_missing");
  assert.equal(upserts.length, before + 1);
  globalThis.fetch = realFetch;

  console.log("Repository token checks passed: 30-day rule, marker parsing, route validation, missing-table handling.");
}

main().catch((error) => { console.error(error); process.exit(1); });
