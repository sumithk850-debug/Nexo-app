"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GET = exports.dynamic = exports.runtime = void 0;
const server_1 = require("next/server");
const supabaseAdmin_server_1 = require("@/lib/supabaseAdmin.server");
const requestAuth_server_1 = require("@/lib/requestAuth.server");
const commandImages_server_1 = require("@/lib/commandImages.server");
exports.runtime = "nodejs";
exports.dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function json(body, status = 200) {
    return server_1.NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
/**
 * Screenshots of one of the signed-in user's command runs.
 *   ?id=<job>        list of pictures (no pixel data)
 *   ?id=<job>&n=<k>  the picture itself
 * The picture is served with its validated type, no sniffing and a sandboxing CSP, and only to its owner.
 */
async function GET(req) {
    var _a;
    const auth = await (0, requestAuth_server_1.requireVerifiedUser)(req);
    if (auth.response)
        return auth.response;
    const id = (_a = req.nextUrl.searchParams.get("id")) !== null && _a !== void 0 ? _a : "";
    if (!UUID.test(id))
        return json({ error: "A valid command task ID is required." }, 400);
    const admin = (0, supabaseAdmin_server_1.getSupabaseAdmin)();
    const rawN = req.nextUrl.searchParams.get("n");
    if (rawN === null) {
        return json({ images: await (0, commandImages_server_1.listJobImages)(admin, auth.user.id, id) });
    }
    if (!/^[0-5]$/.test(rawN))
        return json({ error: "A valid picture number is required." }, 400);
    const image = await (0, commandImages_server_1.loadJobImage)(admin, auth.user.id, id, Number(rawN));
    if (!image)
        return json({ error: "Picture not found." }, 404);
    const bytes = Buffer.from(image.data, "base64");
    return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
            "Content-Type": image.mime,
            "Content-Length": String(bytes.length),
            "Cache-Control": "private, max-age=3600",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
            "Content-Disposition": "inline",
        },
    });
}
exports.GET = GET;
