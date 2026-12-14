"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.decryptGithubToken = exports.encryptGithubToken = void 0;
require("server-only");
const crypto_1 = require("crypto");
const PREFIX = "enc:v1:";
function encryptionKey() {
    // The service-role secret already has to exist on the server to store and use
    // GitHub connections. Deriving a key from it keeps PATs unreadable in the DB
    // and avoids exposing a second secret to the browser.
    const material = process.env.GITHUB_TOKEN_ENCRYPTION_KEY ||
        process.env.SUPABASE_SERVICE_ROLE_KEY ||
        process.env.GITHUB_OAUTH_CLIENT_SECRET;
    if (!material) {
        throw new Error("Secure GitHub token storage is not configured.");
    }
    return (0, crypto_1.createHash)("sha256").update(material).digest();
}
function encryptGithubToken(token) {
    const iv = (0, crypto_1.randomBytes)(12);
    const cipher = (0, crypto_1.createCipheriv)("aes-256-gcm", encryptionKey(), iv);
    const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${PREFIX}${iv.toString("base64url")}.${tag.toString("base64url")}.${ciphertext.toString("base64url")}`;
}
exports.encryptGithubToken = encryptGithubToken;
function decryptGithubToken(storedToken) {
    // OAuth connections saved before encrypted PAT support remain functional.
    if (!storedToken.startsWith(PREFIX))
        return storedToken;
    const [ivEncoded, tagEncoded, ciphertextEncoded] = storedToken.slice(PREFIX.length).split(".");
    if (!ivEncoded || !tagEncoded || !ciphertextEncoded) {
        throw new Error("Stored GitHub secret is invalid.");
    }
    const decipher = (0, crypto_1.createDecipheriv)("aes-256-gcm", encryptionKey(), Buffer.from(ivEncoded, "base64url"));
    decipher.setAuthTag(Buffer.from(tagEncoded, "base64url"));
    const plaintext = Buffer.concat([
        decipher.update(Buffer.from(ciphertextEncoded, "base64url")),
        decipher.final(),
    ]);
    return plaintext.toString("utf8");
}
exports.decryptGithubToken = decryptGithubToken;
