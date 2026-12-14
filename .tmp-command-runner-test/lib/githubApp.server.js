"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveGithubConnectionCredential = exports.createInstallationAccessToken = exports.githubApiHeaders = exports.createGitHubAppJwt = exports.isGitHubAppConfigured = exports.GITHUB_API_VERSION = void 0;
require("server-only");
const crypto_1 = require("crypto");
const githubToken_server_1 = require("@/lib/githubToken.server");
exports.GITHUB_API_VERSION = "2026-03-10";
function base64Url(value) {
    return Buffer.from(value).toString("base64url");
}
function githubAppConfiguration() {
    var _a, _b;
    const appId = (_a = process.env.GITHUB_APP_ID) === null || _a === void 0 ? void 0 : _a.trim();
    const privateKey = (_b = process.env.GITHUB_APP_PRIVATE_KEY) === null || _b === void 0 ? void 0 : _b.replace(/\\n/g, "\n").trim();
    return { appId, privateKey };
}
function isGitHubAppConfigured() {
    const { appId, privateKey } = githubAppConfiguration();
    return Boolean(appId && privateKey);
}
exports.isGitHubAppConfigured = isGitHubAppConfigured;
/**
 * GitHub App JWTs are deliberately short-lived and are never persisted.
 * GitHub requires an RS256 token whose exp is no more than ten minutes after iat.
 */
function createGitHubAppJwt(now = Math.floor(Date.now() / 1000)) {
    const { appId, privateKey } = githubAppConfiguration();
    if (!appId || !privateKey) {
        throw new Error("GitHub App credentials are not configured.");
    }
    const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const payload = base64Url(JSON.stringify({
        iat: now - 60,
        exp: now + 9 * 60,
        iss: appId,
    }));
    const signingInput = `${header}.${payload}`;
    const signer = (0, crypto_1.createSign)("RSA-SHA256");
    signer.update(signingInput);
    signer.end();
    const signature = signer.sign(privateKey).toString("base64url");
    return `${signingInput}.${signature}`;
}
exports.createGitHubAppJwt = createGitHubAppJwt;
function githubApiHeaders(token, includeJsonContentType = false) {
    return Object.assign({ Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": exports.GITHUB_API_VERSION }, (includeJsonContentType ? { "Content-Type": "application/json" } : {}));
}
exports.githubApiHeaders = githubApiHeaders;
/**
 * Exchanges a server-signed App JWT for a GitHub installation access token.
 * The returned token is scoped by the repositories and permissions selected
 * during installation and expires in roughly one hour, so it is never stored.
 */
async function createInstallationAccessToken(installationId) {
    if (!/^\d+$/.test(installationId)) {
        throw new Error("Saved GitHub App installation reference is invalid.");
    }
    const response = await fetch(`https://api.github.com/app/installations/${installationId}/access_tokens`, {
        method: "POST",
        headers: githubApiHeaders(createGitHubAppJwt(), true),
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
    });
    const payload = (await response.json().catch(() => null));
    if (!response.ok || !(payload === null || payload === void 0 ? void 0 : payload.token) || !payload.expires_at) {
        console.error("[github-app] Installation token exchange failed", {
            status: response.status,
            message: payload === null || payload === void 0 ? void 0 : payload.message,
        });
        throw new Error("GitHub App installation could not be used. Reinstall the App or reconnect GitHub.");
    }
    return { token: payload.token, expiresAt: payload.expires_at };
}
exports.createInstallationAccessToken = createInstallationAccessToken;
/**
 * Resolve a server-held GitHub credential for repository operations.
 * The installation token is always preferred because it is restricted to the
 * repositories and permissions selected in the GitHub App installation. The
 * encrypted OAuth token is only a compatibility fallback for old connections
 * or repositories that have not yet been added to the App installation.
 */
async function resolveGithubConnectionCredential(input) {
    if (input.installationId && isGitHubAppConfigured()) {
        try {
            const installation = await createInstallationAccessToken(input.installationId);
            return { token: installation.token, source: "github-app", expiresAt: installation.expiresAt };
        }
        catch (_a) {
            // Fall through to the encrypted OAuth connection below.
        }
    }
    if (input.encryptedOAuthToken) {
        try {
            const token = (0, githubToken_server_1.decryptGithubToken)(input.encryptedOAuthToken);
            if (token)
                return { token, source: "oauth", expiresAt: null };
        }
        catch (_b) {
            // The caller will return a safe reconnect message.
        }
    }
    return null;
}
exports.resolveGithubConnectionCredential = resolveGithubConnectionCredential;
