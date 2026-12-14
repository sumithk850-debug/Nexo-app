"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getPublicSiteUrl = void 0;
require("server-only");
/** Public https origin of this app, used for the runner's live-output callback. */
function getPublicSiteUrl() {
    const configured = process.env.NEXT_PUBLIC_SITE_URL || process.env.SITE_URL || "";
    if (/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?$/.test(configured.replace(/\/+$/, "")))
        return configured.replace(/\/+$/, "");
    const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL || "";
    if (/^[A-Za-z0-9.-]+$/.test(vercel))
        return `https://${vercel}`;
    return "https://nexo-app-delta.vercel.app";
}
exports.getPublicSiteUrl = getPublicSiteUrl;
