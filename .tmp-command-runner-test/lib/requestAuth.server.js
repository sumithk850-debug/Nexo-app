"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireVerifiedUser = exports.getBearerToken = void 0;
require("server-only");
const supabase_js_1 = require("@supabase/supabase-js");
function unauthorized(message) {
    return new Response(JSON.stringify({ error: message }), {
        status: 401,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
}
/**
 * Extracts the Bearer token from the Authorization header, or undefined when
 * absent. Only use the result after requireVerifiedUser() has accepted this
 * same request: that call is what proves the token is valid.
 */
function getBearerToken(req) {
    var _a, _b, _c;
    const authorization = (_a = req.headers.get("authorization")) !== null && _a !== void 0 ? _a : "";
    return ((_c = (_b = authorization.match(/^Bearer\s+(.+)$/i)) === null || _b === void 0 ? void 0 : _b[1]) === null || _c === void 0 ? void 0 : _c.trim()) || undefined;
}
exports.getBearerToken = getBearerToken;
/**
 * Verifies a Supabase access token supplied through the standard Bearer header.
 * Privileged routes must never trust a browser-provided user ID by itself.
 */
async function requireVerifiedUser(req, claimedUserId) {
    var _a, _b, _c, _d, _e, _f;
    const authorization = (_a = req.headers.get("authorization")) !== null && _a !== void 0 ? _a : "";
    const token = (_c = (_b = authorization.match(/^Bearer\s+(.+)$/i)) === null || _b === void 0 ? void 0 : _b[1]) === null || _c === void 0 ? void 0 : _c.trim();
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!token || !url || !anonKey) {
        return { response: unauthorized("Sign in is required for this integration action.") };
    }
    const supabase = (0, supabase_js_1.createClient)(url, anonKey, {
        auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data.user) {
        return { response: unauthorized("Your sign-in session is not valid. Please sign in again.") };
    }
    if (claimedUserId && data.user.id !== claimedUserId) {
        return { response: unauthorized("The requested integration account does not match your signed-in user.") };
    }
    const metadata = data.user.user_metadata;
    const displayName = (_e = (_d = [metadata === null || metadata === void 0 ? void 0 : metadata.full_name, metadata === null || metadata === void 0 ? void 0 : metadata.name, metadata === null || metadata === void 0 ? void 0 : metadata.display_name]
        .find((value) => typeof value === "string" && value.trim().length > 0)) === null || _d === void 0 ? void 0 : _d.trim()) !== null && _e !== void 0 ? _e : null;
    return { user: { id: data.user.id, email: (_f = data.user.email) !== null && _f !== void 0 ? _f : null, displayName, app_metadata: data.user.app_metadata } };
}
exports.requireVerifiedUser = requireVerifiedUser;
