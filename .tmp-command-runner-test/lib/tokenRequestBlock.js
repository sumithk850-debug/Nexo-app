"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.stripTokenRequestBlocks = exports.parseTokenRequestBlocks = exports.createTokenRequestBlock = exports.parseTokenRequestsHeader = void 0;
/**
 * Chat marker that asks the UI to show the secure repository-token panel.
 * The marker carries only a repository name - never a token.
 */
const BLOCK = /```kyvorix-token-request\s*\n([\s\S]*?)```/gi;
const SAFE_REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
function normalize(value) {
    if (!value || typeof value !== "object" || Array.isArray(value))
        return null;
    const repository = value.repository;
    if (typeof repository !== "string" || repository.length > 140 || !SAFE_REPOSITORY.test(repository))
        return null;
    return { repository };
}
function parseTokenRequestsHeader(header) {
    if (!header)
        return [];
    try {
        const parsed = JSON.parse(decodeURIComponent(header));
        if (!Array.isArray(parsed))
            return [];
        const seen = new Set();
        return parsed.slice(0, 20).flatMap((item) => {
            const request = normalize(typeof item === "string" ? { repository: item } : item);
            if (!request || seen.has(request.repository.toLowerCase()))
                return [];
            seen.add(request.repository.toLowerCase());
            return [request];
        }).slice(0, 3);
    }
    catch (_a) {
        return [];
    }
}
exports.parseTokenRequestsHeader = parseTokenRequestsHeader;
function createTokenRequestBlock(request) {
    return ["```kyvorix-token-request", JSON.stringify({ repository: request.repository }), "```"].join("\n");
}
exports.createTokenRequestBlock = createTokenRequestBlock;
function parseTokenRequestBlocks(content) {
    const found = [];
    for (const match of content.matchAll(BLOCK)) {
        try {
            const request = normalize(JSON.parse(match[1]));
            if (request && !found.some((item) => item.repository.toLowerCase() === request.repository.toLowerCase()))
                found.push(request);
        }
        catch (_a) {
            // Invalid blocks are ignored.
        }
    }
    return found;
}
exports.parseTokenRequestBlocks = parseTokenRequestBlocks;
function stripTokenRequestBlocks(content) {
    return content.replace(BLOCK, "").replace(/\n{3,}/g, "\n\n").trim();
}
exports.stripTokenRequestBlocks = stripTokenRequestBlocks;
