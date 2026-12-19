import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { generateKeyPairSync } from "node:crypto";

/**
 * Behavioral test for POST /api/github/commit.
 *
 * The real compiled route and the real GitHub helpers run end to end. Only the
 * outside world is replaced: Supabase (in-memory) and GitHub (a strict fake
 * that answers ONLY the exact URLs the GitHub REST API accepts). Because the
 * fake rejects anything else, a malformed URL such as a repository read with a
 * trailing slash fails the test instead of passing silently.
 */

const root = path.resolve(__dirname, "..");
const REPO = "sumithk850-debug/nexo-app";
const API = `https://api.github.com/repos/${REPO}`;
const PROPOSAL_ID = "11111111-2222-3333-4444-555555555555";
const USER_ID = "user-1";
const INSTALL_TOKEN = "inst-token";
const OAUTH_TOKEN = "oauth-token-abc";
const TOKEN_EXCHANGE_URL = "https://api.github.com/app/installations/555/access_tokens";

const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
process.env.GITHUB_APP_ID = "123";
process.env.GITHUB_APP_PRIVATE_KEY = privateKey;
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-secret";

type Call = { method: string; url: string; token: string };
type Result = { status: number; body: unknown };
type Handler = (call: Call) => Result;

const state: {
  connection: Record<string, unknown> | null;
  proposal: Record<string, unknown> | null;
  consumed: Record<string, unknown> | null;
  calls: Call[];
  handler: Handler;
} = { connection: null, proposal: null, consumed: null, calls: [], handler: () => ({ status: 599, body: {} }) };

function builder(table: string) {
  let op: "select" | "update" = "select";
  let patch: Record<string, unknown> | null = null;
  const b: any = {
    select: () => b,
    update: (p: Record<string, unknown>) => {
      op = "update";
      patch = p;
      return b;
    },
    eq: () => b,
    is: () => b,
    maybeSingle: async () => ({
      data: table === "github_write_proposals" ? state.proposal : state.connection,
      error: null,
    }),
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => {
      if (op === "update") state.consumed = patch;
      return Promise.resolve({ error: null }).then(resolve, reject);
    },
  };
  return b;
}

const stubs: Record<string, unknown> = {
  "server-only": {},
  "next/server": {},
  "@supabase/supabase-js": { createClient: () => ({ from: (table: string) => builder(table) }) },
  "@/lib/requestAuth.server": {
    requireVerifiedUser: async (_req: unknown, claimedUserId: string) => ({ user: { id: claimedUserId } }),
  },
};

const moduleInternals = Module as unknown as {
  _load: (request: string, parent: unknown, isMain: boolean) => unknown;
};
const originalLoad = moduleInternals._load;
moduleInternals._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request in stubs) return stubs[request];
  if (request.startsWith("@/")) {
    return originalLoad.call(Module, path.join(root, request.slice(2)), parent, isMain);
  }
  return originalLoad.call(Module, request, parent, isMain);
};

globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  const url = String(input);
  const method = (init?.method ?? "GET").toUpperCase();
  const auth = new Headers(init?.headers as HeadersInit | undefined).get("authorization") ?? "";
  const call: Call = { method, url, token: auth.replace(/^Bearer\s+/i, "") };
  state.calls.push(call);
  const result = state.handler(call);
  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers: { "Content-Type": "application/json" },
  });
}) as typeof fetch;

/** A GitHub that accepts only exact, well-formed URLs for a successful commit. */
function happy(call: Call): Result {
  const { method, url } = call;
  if (method === "POST" && url === TOKEN_EXCHANGE_URL) {
    return { status: 201, body: { token: INSTALL_TOKEN, expires_at: "2099-01-01T00:00:00Z" } };
  }
  if (method === "GET" && url === API) {
    return { status: 200, body: { default_branch: "main", permissions: { push: true } } };
  }
  if (method === "GET" && url === `${API}/git/ref/heads/main`) return { status: 200, body: { object: { sha: "base1" } } };
  if (method === "GET" && url === `${API}/git/commits/base1`) return { status: 200, body: { tree: { sha: "tree1" } } };
  if (method === "GET" && url === `${API}/git/trees/tree1?recursive=1`) {
    return { status: 200, body: { truncated: false, tree: [{ path: "README.md", mode: "100644", type: "blob", sha: "b0" }] } };
  }
  if (method === "POST" && url === `${API}/git/blobs`) return { status: 201, body: { sha: "blob1" } };
  if (method === "POST" && url === `${API}/git/trees`) return { status: 201, body: { sha: "tree2" } };
  if (method === "POST" && url === `${API}/git/commits`) return { status: 201, body: { sha: "commit2" } };
  if (method === "POST" && url === `${API}/git/refs`) return { status: 201, body: { ref: "refs/heads/kyvorix/test" } };
  if (method === "POST" && url === `${API}/pulls`) return { status: 201, body: { html_url: "https://github.com/acme/project/pull/7" } };
  return { status: 599, body: { message: `unexpected ${method} ${url}` } };
}

function setup(options: { installationId: string | null; accessToken: string | null; handler: Handler }) {
  state.calls = [];
  state.consumed = null;
  state.handler = options.handler;
  state.connection = {
    selected_repo: REPO,
    installation_id: options.installationId,
    access_token: options.accessToken,
  };
  state.proposal = {
    id: PROPOSAL_ID,
    repo_full_name: REPO,
    base_commit_sha: "base1",
    default_branch: "main",
    commit_message: "test commit",
    files: [{ filePath: "README.md", content: "new content", type: "editing" }],
    target_mode: "pr",
    target_branch: "kyvorix/test",
    expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    consumed_at: null,
  };
}

async function run(approvalMessage = "Yes, push it"): Promise<{ status: number; body: any }> {
  const { POST } = require(path.join(root, "app/api/github/commit/route.js"));
  const request = new Request("https://app.test/api/github/commit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId: USER_ID, proposalId: PROPOSAL_ID, approvalMessage }),
  });
  const response: Response = await POST(request);
  return { status: response.status, body: await response.json() };
}

function writeCalls() {
  return state.calls.filter((c) => c.method !== "GET" && c.url !== TOKEN_EXCHANGE_URL);
}

async function silenced<T>(work: () => Promise<T>): Promise<T> {
  const original = console.error;
  console.error = () => {};
  try {
    return await work();
  } finally {
    console.error = original;
  }
}

async function main() {
  // A0. A question or unclear reply must never authorize a write.
  setup({ installationId: "555", accessToken: OAUTH_TOKEN, handler: happy });
  let result = await run("Could you push this?");
  assert.equal(result.status, 403, "A0: a question is not chat permission");
  assert.equal(writeCalls().length, 0, "A0: no GitHub mutation may occur without a clear yes");
  assert.equal(state.consumed, null, "A0: an unapproved proposal remains unused");

  // A. GitHub App credential, everything healthy: the verified feature branch and PR are created.
  setup({ installationId: "555", accessToken: OAUTH_TOKEN, handler: happy });
  result = await run();
  assert.equal(result.status, 200, `A: expected success, got ${result.status} ${JSON.stringify(result.body)}`);
  assert.equal(result.body.success, true);
  assert.equal(result.body.commitSha, "commit2");
  assert.equal(result.body.branch, "kyvorix/test");
  assert.equal(result.body.prHtmlUrl, "https://github.com/acme/project/pull/7");
  const consumed = state.consumed as Record<string, unknown> | null;
  assert.ok(consumed && typeof consumed.consumed_at === "string", "A: proposal must be consumed after success");
  assert.ok(state.calls.every((c) => !c.url.endsWith("/")), "A: no GitHub URL may end with a trailing slash");
  assert.ok(state.calls.some((c) => c.method === "GET" && c.url === API), "A: the repository must be read at the exact repository URL");

  // B. An App installation denial must not widen access through OAuth.
  setup({
    installationId: "555",
    accessToken: OAUTH_TOKEN,
    handler: (call) =>
      call.method === "GET" && call.url === API && call.token === INSTALL_TOKEN
        ? { status: 404, body: { message: "Not Found" } }
        : happy(call),
  });
  result = await run();
  assert.equal(result.status, 403, "B: App-scoped access denial must be rejected");
  assert.match(result.body.error, /not included in the GitHub App installation/i);
  assert.equal(state.calls.some((call) => call.method === "GET" && call.url === API && call.token === OAUTH_TOKEN), false);
  assert.equal(writeCalls().length, 0, "B: no writes occur outside App installation scope");

  // C. Neither credential can see the repo: a clear 403, and nothing is written.
  setup({
    installationId: "555",
    accessToken: OAUTH_TOKEN,
    handler: (call) =>
      call.method === "GET" && call.url === API ? { status: 404, body: { message: "Not Found" } } : happy(call),
  });
  result = await run();
  assert.equal(result.status, 403, "C: inaccessible repository must be a 403");
  assert.equal(result.body.needsWriteAccess, true);
  assert.match(result.body.error, /not included in the connected GitHub App installation/);
  assert.equal(writeCalls().length, 0, "C: nothing may be written when access is denied");
  assert.equal(state.consumed, null, "C: proposal must stay unused");

  // D. OAuth-only connection whose repository read returns 404: no bare "Not Found".
  let oauthReads = 0;
  setup({
    installationId: null,
    accessToken: OAUTH_TOKEN,
    handler: (call) => {
      if (call.method === "GET" && call.url === API) {
        oauthReads += 1;
        return oauthReads === 1
          ? { status: 200, body: { default_branch: "main", permissions: { push: true } } }
          : { status: 404, body: { message: "Not Found" } };
      }
      return happy(call);
    },
  });
  result = await run();
  assert.equal(result.status, 403, "D: a denied repository read must be a 403");
  assert.equal(result.body.needsWriteAccess, true);
  assert.match(result.body.error, /could not find or access the selected repository/i);
  assert.match(result.body.error, /HTTP 404/);
  assert.doesNotMatch(result.body.error, /^Could not read the selected repository: Not Found$/);

  // E. The installation token exchange fails: the shared resolver falls back to OAuth.
  setup({
    installationId: "555",
    accessToken: OAUTH_TOKEN,
    handler: (call) =>
      call.method === "POST" && call.url === TOKEN_EXCHANGE_URL ? { status: 500, body: { message: "boom" } } : happy(call),
  });
  result = await silenced(run);
  assert.equal(result.status, 200, `E: OAuth fallback after a failed token exchange should succeed, got ${JSON.stringify(result.body)}`);
  assert.equal(state.calls.find((c) => c.method === "POST" && c.url === `${API}/git/blobs`)?.token, OAUTH_TOKEN);

  // F. No usable credential at all: reconnect, with the flag the UI needs.
  setup({ installationId: null, accessToken: null, handler: happy });
  result = await run();
  assert.equal(result.status, 409, "F: missing credentials must be a 409");
  assert.equal(result.body.needsWriteAccess, true);
  assert.equal(writeCalls().length, 0);

  // G. Read-only App token, and the OAuth re-read then fails: the UI must get needsWriteAccess.
  let userReads = 0;
  setup({
    installationId: "555",
    accessToken: OAUTH_TOKEN,
    handler: (call) => {
      if (call.method === "GET" && call.url === API) {
        if (call.token === INSTALL_TOKEN) return { status: 200, body: { default_branch: "main", permissions: { push: false } } };
        userReads += 1;
        return userReads === 1
          ? { status: 200, body: { default_branch: "main", permissions: { push: true } } }
          : { status: 500, body: { message: "Server Error" } };
      }
      return happy(call);
    },
  });
  result = await run();
  assert.equal(result.status, 403, "G: failing to verify write access must be a 403");
  assert.equal(result.body.needsWriteAccess, true, "G: the UI needs needsWriteAccess to offer reconnecting");
  assert.match(result.body.error, /Could not verify GitHub write access/);

  // H. The feature branch creation is rejected: no files are applied and the proposal stays retryable.
  setup({
    installationId: "555",
    accessToken: OAUTH_TOKEN,
    handler: (call) =>
      call.method === "POST" && call.url === `${API}/git/refs`
        ? { status: 422, body: { message: "Reference already exists" } }
        : happy(call),
  });
  result = await run();
  assert.equal(result.status, 409, "H: a rejected branch update must be a 409");
  assert.match(result.body.error, /no changes were applied/);
  assert.doesNotMatch(result.body.error, /commit was created/i, "H: must not claim a commit landed");
  assert.equal(state.consumed, null, "H: the approval must stay valid for a retry");

  console.log("GitHub commit flow checks passed: exact repository URLs, App-to-OAuth fallback, clear access errors, and retry-safe failures.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
