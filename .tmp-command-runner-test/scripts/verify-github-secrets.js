"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_module_1 = __importDefault(require("node:module"));
const node_path_1 = __importDefault(require("node:path"));
/**
 * Proves that sealSecret() (tweetnacl + blakejs) produces a libsodium-compatible
 * sealed box, which is what GitHub decrypts. libsodium itself is only a
 * devDependency used here to open the box.
 */
const root = node_path_1.default.resolve(__dirname, "..");
const moduleInternals = node_module_1.default;
const originalLoad = moduleInternals._load;
moduleInternals._load = function (request, parent, isMain) {
    if (request === "server-only")
        return {};
    if (request === "@/lib/githubApp.server")
        return { githubApiHeaders: (token, hasBody = false) => (Object.assign({ Authorization: `Bearer ${token}` }, (hasBody ? { "Content-Type": "application/json" } : {}))) };
    if (request.startsWith("@/"))
        return originalLoad.call(node_module_1.default, node_path_1.default.join(root, request.slice(2)), parent, isMain);
    return originalLoad.call(node_module_1.default, request, parent, isMain);
};
async function main() {
    var _a, _b;
    const sodium = require("libsodium-wrappers");
    await sodium.ready;
    const { sealSecret, putRepositorySecret } = require(node_path_1.default.join(root, "lib/githubSecrets.server.js"));
    const pair = sodium.crypto_box_keypair();
    const publicKey = Buffer.from(pair.publicKey).toString("base64");
    const secret = "github_pat_11ABCDEFG0_exampleTokenValue";
    const sealed = sealSecret(publicKey, secret);
    const opened = sodium.crypto_box_seal_open(new Uint8Array(Buffer.from(sealed, "base64")), pair.publicKey, pair.privateKey);
    strict_1.default.equal(Buffer.from(opened).toString("utf8"), secret, "libsodium must be able to open the sealed box");
    strict_1.default.notEqual(sealSecret(publicKey, secret), sealed, "every seal must use a fresh ephemeral key");
    strict_1.default.ok(!Buffer.from(sealed, "base64").includes(Buffer.from(secret)), "the plaintext must not appear in the output");
    // The secret goes to GitHub only after the repository public key was fetched.
    const calls = [];
    globalThis.fetch = (async (input, init) => {
        var _a;
        const url = String(input);
        const method = ((_a = init === null || init === void 0 ? void 0 : init.method) !== null && _a !== void 0 ? _a : "GET").toUpperCase();
        calls.push({ method, url, body: typeof (init === null || init === void 0 ? void 0 : init.body) === "string" ? init.body : undefined });
        if (method === "GET" && url.endsWith("/actions/secrets/public-key"))
            return Response.json({ key_id: "k1", key: publicKey });
        if (method === "PUT" && url.endsWith("/actions/secrets/KYVORIX_TARGET_TOKEN"))
            return new Response(null, { status: 201 });
        return new Response("{}", { status: 599 });
    });
    const result = await putRepositorySecret({ repo: "me/runner", name: "KYVORIX_TARGET_TOKEN", value: secret, token: "t" });
    strict_1.default.deepEqual(result, { ok: true });
    strict_1.default.equal(calls.length, 2);
    const body = JSON.parse((_a = calls[1].body) !== null && _a !== void 0 ? _a : "{}");
    strict_1.default.equal(body.key_id, "k1");
    strict_1.default.ok(!((_b = calls[1].body) !== null && _b !== void 0 ? _b : "").includes(secret), "the request body must not contain the plaintext secret");
    const reopened = sodium.crypto_box_seal_open(new Uint8Array(Buffer.from(body.encrypted_value, "base64")), pair.publicKey, pair.privateKey);
    strict_1.default.equal(Buffer.from(reopened).toString("utf8"), secret);
    await strict_1.default.rejects(() => putRepositorySecret({ repo: "me/runner", name: "bad name", value: "x", token: "t" }), /Invalid secret name/);
    strict_1.default.throws(() => sealSecret(Buffer.from("short").toString("base64"), "x"), /invalid repository public key/);
    console.log("GitHub secret sealing checks passed: libsodium opens the box, plaintext never leaves, names are validated.");
}
main().catch((error) => {
    console.error(error);
    process.exit(1);
});
