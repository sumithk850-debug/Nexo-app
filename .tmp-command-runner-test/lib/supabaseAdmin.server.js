"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getSupabaseAdmin = void 0;
require("server-only");
const supabase_js_1 = require("@supabase/supabase-js");
/**
 * Server-only Supabase client for trusted API routes.
 * Never import this module from client components or expose its key to the browser.
 */
function getSupabaseAdmin() {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !serviceRoleKey) {
        throw new Error("Server-side Supabase access is not configured.");
    }
    return (0, supabase_js_1.createClient)(url, serviceRoleKey, {
        auth: {
            autoRefreshToken: false,
            persistSession: false,
        },
    });
}
exports.getSupabaseAdmin = getSupabaseAdmin;
