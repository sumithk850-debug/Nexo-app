"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_module_1 = __importDefault(require("node:module"));
const node_path_1 = __importDefault(require("node:path"));
/** Checks the 30-day token rule, the secure-panel chat marker and the token route. */
const root = node_path_1.default.resolve(__dirname, "..");
const moduleInternals = node_module_1.default;
const originalLoad = moduleInternals._load;
let upsertResult = { error: null };
const upserts = [];
moduleInternals._load = function (request, parent, isMain) {
    if (request === "server-only")
        return {};
    if (request === "next/server")
        return { NextResponse: { json: (body, init) => Response.json(body, init) } };
    if (request === "@/lib/requestAuth.server")
        return { requireVerifiedUser: async () => ({ user: { id: "u1" }, response: null }) };
    if (request === "@/lib/githubApp.server")
        return { githubApiHeaders: (token) => ({ Authorization: `Bearer ${token}` }) };
    if (request === "@/lib/githubToken.server")
        return { encryptGithubToken: (t) => "enc-" + Buffer.from(t).toString("base64").padEnd(24, "="), decryptGithubToken: (t) => Buffer.from(t.slice(4), "base64").toString() };
    if (request === "@/lib/supabaseAdmin.server") {
        return { getSupabaseAdmin: () => ({ from: () => ({ upsert: async (row) => { upserts.push(row); return upsertResult; } }) }) };
    }
    if (request.startsWith("@/"))
        return originalLoad.call(node_module_1.default, node_path_1.default.join(root, request.slice(2)), parent, isMain);
    return originalLoad.call(node_module_1.default, request, parent, isMain);
};
async function main() {
    const { parseTokenExpiration } = require(node_path_1.default.join(root, "lib/githubRepoTokens.server.js"));
    const blocks = require(node_path_1.default.join(root, "lib/tokenRequestBlock.js"));
    const route = require(node_path_1.default.join(root, "app/api/github/repo-token/route.js"));
    // ---- 30-day rule ----
    const now = Date.parse("2026-12-04T00:00:00Z");
    const iso = (days) => new Date(now + days * 86400000).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
    strict_1.default.ok(parseTokenExpiration(iso(30), now), "30 days is accepted");
    strict_1.default.ok(parseTokenExpiration(iso(7), now), "shorter is accepted");
    strict_1.default.equal(parseTokenExpiration(iso(45), now), null, "longer than ~30 days is refused");
    strict_1.default.equal(parseTokenExpiration(iso(-1), now), null, "already expired is refused");
    strict_1.default.equal(parseTokenExpiration(null, now), null, "no expiry header (classic / non-expiring) is refused");
    strict_1.default.equal(parseTokenExpiration("garbage", now), null);
    // ---- chat marker ----
    const marker = blocks.createTokenRequestBlock({ repository: "acme/secret" });
    strict_1.default.deepEqual(blocks.parseTokenRequestBlocks(`hi\n\n${marker}\n\ntext`), [{ repository: "acme/secret" }]);
    strict_1.default.equal(blocks.stripTokenRequestBlocks(`hi\n\n${marker}\n\ntext`), "hi\n\ntext");
    strict_1.default.deepEqual(blocks.parseTokenRequestBlocks("```kyvorix-token-request\n{\"repository\":\"../../etc\"}\n```"), []);
    strict_1.default.deepEqual(blocks.parseTokenRequestBlocks("```kyvorix-token-request\nnot json\n```"), []);
    strict_1.default.deepEqual(blocks.parseTokenRequestsHeader(encodeURIComponent(JSON.stringify(["a/b", "A/B", "bad repo", { repository: "c/d" }]))), [{ repository: "a/b" }, { repository: "c/d" }]);
    strict_1.default.deepEqual(blocks.parseTokenRequestsHeader("%E0%A4%A"), []);
    strict_1.default.ok(!marker.includes("github_pat"), "the marker never carries a token");
    // ---- route ----
    const realFetch = globalThis.fetch;
    let expiry = iso(30);
    let repoStatus = 200;
    let userStatus = 200;
    globalThis.fetch = (async (input) => {
        const url = String(input);
        if (url.endsWith("/user"))
            return new Response("{}", { status: userStatus, headers: expiry ? { "github-authentication-token-expiration": expiry.replace("2026", "2026") } : {} });
        return new Response("{}", { status: repoStatus });
    });
    const post = (body) => route.POST({ json: async () => body, headers: new Headers() });
    const token = "github_pat_11AAAA_secretValue123";
    // The mocked "now" differs from the real clock, so build expiry relative to real time.
    const realIso = (days) => new Date(Date.now() + days * 86400000).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
    expiry = realIso(29);
    let response = await post({ repository: "acme/secret", token });
    strict_1.default.equal(response.status, 200);
    let payload = await response.json();
    strict_1.default.equal(payload.saved, true);
    strict_1.default.ok(!JSON.stringify(payload).includes(token), "the token is never echoed back");
    strict_1.default.equal(upserts.length, 1);
    strict_1.default.ok(!String(upserts[0].encrypted_token).includes(token), "stored encrypted");
    strict_1.default.equal(upserts[0].repo_full_name, "acme/secret");
    expiry = null;
    response = await post({ repository: "acme/secret", token });
    strict_1.default.equal(response.status, 400);
    strict_1.default.equal((await response.json()).code, "token_expiry_invalid");
    expiry = realIso(90);
    response = await post({ repository: "acme/secret", token });
    strict_1.default.equal(response.status, 400, "a 90-day token is refused");
    expiry = realIso(10);
    repoStatus = 404;
    response = await post({ repository: "acme/secret", token });
    strict_1.default.equal(response.status, 403);
    strict_1.default.equal((await response.json()).code, "token_no_access");
    repoStatus = 200;
    userStatus = 401;
    response = await post({ repository: "acme/secret", token });
    strict_1.default.equal(response.status, 401);
    userStatus = 200;
    for (const bad of [{ repository: "nope", token }, { repository: "a/b", token: "short" }, { repository: "a/b", token: "has space github_pat_x" }, { repository: "a/b" }]) {
        response = await post(bad);
        strict_1.default.equal(response.status, 400);
    }
    const before = upserts.length;
    upsertResult = { error: { code: "42P01", message: 'relation "github_repo_tokens" does not exist' } };
    response = await post({ repository: "acme/secret", token });
    strict_1.default.equal(response.status, 503);
    strict_1.default.equal((await response.json()).code, "table_missing");
    strict_1.default.equal(upserts.length, before + 1);
    globalThis.fetch = realFetch;
    console.log("Repository token checks passed: 30-day rule, marker parsing, route validation, missing-table handling.");
}
main().catch((error) => { console.error(error); process.exit(1); });
