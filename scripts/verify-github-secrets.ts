import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";

/**
 * Proves that sealSecret() (tweetnacl + blakejs) produces a libsodium-compatible
 * sealed box, which is what GitHub decrypts. libsodium itself is only a
 * devDependency used here to open the box.
 */
const root = path.resolve(__dirname, "..");
const moduleInternals = Module as unknown as { _load: (request: string, parent: unknown, isMain: boolean) => unknown };
const originalLoad = moduleInternals._load;
moduleInternals._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === "server-only") return {};
  if (request === "@/lib/githubApp.server") return { githubApiHeaders: (token: string, hasBody = false) => ({ Authorization: `Bearer ${token}`, ...(hasBody ? { "Content-Type": "application/json" } : {}) }) };
  if (request.startsWith("@/")) return originalLoad.call(Module, path.join(root, request.slice(2)), parent, isMain);
  return originalLoad.call(Module, request, parent, isMain);
};

async function main() {
  const sodium = require("libsodium-wrappers");
  await sodium.ready;
  const { sealSecret, putRepositorySecret } = require(path.join(root, "lib/githubSecrets.server.js"));

  const pair = sodium.crypto_box_keypair();
  const publicKey = Buffer.from(pair.publicKey).toString("base64");
  const secret = "github_pat_11ABCDEFG0_exampleTokenValue";

  const sealed = sealSecret(publicKey, secret) as string;
  const opened = sodium.crypto_box_seal_open(new Uint8Array(Buffer.from(sealed, "base64")), pair.publicKey, pair.privateKey);
  assert.equal(Buffer.from(opened).toString("utf8"), secret, "libsodium must be able to open the sealed box");
  assert.notEqual(sealSecret(publicKey, secret), sealed, "every seal must use a fresh ephemeral key");
  assert.ok(!Buffer.from(sealed, "base64").includes(Buffer.from(secret)), "the plaintext must not appear in the output");

  // The secret goes to GitHub only after the repository public key was fetched.
  const calls: Array<{ method: string; url: string; body?: string }> = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ method, url, body: typeof init?.body === "string" ? init.body : undefined });
    if (method === "GET" && url.endsWith("/actions/secrets/public-key")) return Response.json({ key_id: "k1", key: publicKey });
    if (method === "PUT" && url.endsWith("/actions/secrets/KYVORIX_TARGET_TOKEN")) return new Response(null, { status: 201 });
    return new Response("{}", { status: 599 });
  }) as typeof fetch;
  const result = await putRepositorySecret({ repo: "me/runner", name: "KYVORIX_TARGET_TOKEN", value: secret, token: "t" });
  assert.deepEqual(result, { ok: true });
  assert.equal(calls.length, 2);
  const body = JSON.parse(calls[1].body ?? "{}") as { encrypted_value: string; key_id: string };
  assert.equal(body.key_id, "k1");
  assert.ok(!(calls[1].body ?? "").includes(secret), "the request body must not contain the plaintext secret");
  const reopened = sodium.crypto_box_seal_open(new Uint8Array(Buffer.from(body.encrypted_value, "base64")), pair.publicKey, pair.privateKey);
  assert.equal(Buffer.from(reopened).toString("utf8"), secret);

  await assert.rejects(() => putRepositorySecret({ repo: "me/runner", name: "bad name", value: "x", token: "t" }), /Invalid secret name/);
  assert.throws(() => sealSecret(Buffer.from("short").toString("base64"), "x"), /invalid repository public key/);

  console.log("GitHub secret sealing checks passed: libsodium opens the box, plaintext never leaves, names are validated.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
