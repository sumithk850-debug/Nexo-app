import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createOAuthState, verifyOAuthState } from "../lib/oauthState.server";
import { isPrivateHost, isSafeUrl } from "../lib/urlReader.server";
import { validateApprovedSql } from "../lib/supabaseSqlSafety";

process.env.INTEGRATION_TOKEN_ENCRYPTION_KEY = "kyvorix-local-security-regression-key";

const urlReaderSource = readFileSync("lib/urlReader.server.ts", "utf8");
assert.match(urlReaderSource, /options\.all === true[\s\S]*callback\(null, addresses\.map\(\(entry\) => \(\{ address: entry\.address, family: entry\.family \}\)\)\)/, "Node DNS lookup must return the all-address callback shape when requested");
assert.match(urlReaderSource, /bodyless = status === 204 \|\| status === 205 \|\| status === 304[\s\S]*new Response\(bodyless \? null/, "bodyless HTTP statuses must construct a Response with a null body");

const userId = "11111111-2222-3333-4444-555555555555";
const state = createOAuthState(userId, "github");
assert.equal(isPrivateHost("127.0.0.1"), true, "loopback IPv4 must be blocked");
assert.equal(isPrivateHost("192.168.1.10"), true, "private IPv4 must be blocked");
assert.equal(isPrivateHost("::ffff:127.0.0.1"), true, "IPv4-mapped IPv6 loopback must be blocked");
assert.equal(isPrivateHost("::ffff:7f00:1"), true, "hex-canonicalized IPv4-mapped IPv6 loopback must be blocked");
assert.equal(isPrivateHost("::ffff:0808:0808"), true, "IPv4-mapped IPv6 literals must be rejected conservatively");
assert.equal(isPrivateHost("fe80::1"), true, "IPv6 link-local must be blocked");
assert.equal(isPrivateHost("ff02::1"), true, "IPv6 multicast must be blocked");
assert.equal(validateApprovedSql("SELECT * FROM public.items WHERE name = 'a;b';").valid, true, "semicolons inside quoted values must not be statement separators");
assert.equal(validateApprovedSql("SELECT 1; DELETE FROM public.items").valid, false, "multiple SQL statements must be blocked");
assert.equal(validateApprovedSql("SELECT 1; DELETE FROM public.items -- trailing;").valid, false, "a semicolon inside a trailing line comment must not hide a second statement");
assert.equal(validateApprovedSql("SELECT 1; -- trailing comment\n").valid, true, "a trailing separator followed by a line comment remains one statement");
assert.equal(validateApprovedSql("SELECT $a$;b$a$;").valid, true, "semicolons inside dollar-quoted values must not split statements");
assert.equal(validateApprovedSql("DROP TABLE public.items").valid, false, "destructive schema drops must be blocked");
assert.equal(validateApprovedSql("SELECT 1 /* comment */").valid, true, "single read statements with comments must pass");
assert.equal(validateApprovedSql("DO $ BEGIN PERFORM 1; END $").valid, false, "procedural SQL blocks must be rejected");

assert.equal(
  verifyOAuthState(state, "github"),
  userId,
  "a signed OAuth state must recover only its original user and provider",
);
assert.equal(
  verifyOAuthState(state, "supabase"),
  null,
  "a signed state must not be reusable across integration providers",
);
assert.equal(
  verifyOAuthState(`${state}tampered`, "github"),
  null,
  "a modified OAuth state must be rejected before any protected token is stored",
);

console.log("Security hardening local checks passed: OAuth state integrity assertions.");

void (async () => {
  assert.equal(await isSafeUrl("https://user:password@example.com"), false, "URLs containing embedded credentials must be blocked");
  assert.equal(await isSafeUrl("https://example.com:8443"), false, "non-standard destination ports must be blocked");
  console.log("URL destination validation checks passed.");
})();
