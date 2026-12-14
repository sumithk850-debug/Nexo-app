"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.POST = exports.dynamic = exports.runtime = void 0;
const server_1 = require("next/server");
const commandCallback_server_1 = require("@/lib/commandCallback.server");
exports.runtime = "nodejs";
exports.dynamic = "force-dynamic";
// A picture event is sent alone and can carry up to ~460 KB of base64; ordinary log batches stay far smaller.
const MAX_BODY_BYTES = 700000;
/**
 * Receives live output from a KYVORIX runner. There is no user session here: the GitHub runner
 * authenticates with the one-time token that was created for exactly this job.
 */
async function POST(req) {
    var _a, _b;
    const header = (_a = req.headers.get("authorization")) !== null && _a !== void 0 ? _a : "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    const length = Number((_b = req.headers.get("content-length")) !== null && _b !== void 0 ? _b : "0");
    if (Number.isFinite(length) && length > MAX_BODY_BYTES)
        return server_1.NextResponse.json({ error: "Payload too large." }, { status: 413 });
    let text;
    try {
        text = await req.text();
    }
    catch (_c) {
        return server_1.NextResponse.json({ error: "Invalid request." }, { status: 400 });
    }
    if (text.length > MAX_BODY_BYTES)
        return server_1.NextResponse.json({ error: "Payload too large." }, { status: 413 });
    let body;
    try {
        body = JSON.parse(text);
    }
    catch (_d) {
        return server_1.NextResponse.json({ error: "Invalid request." }, { status: 400 });
    }
    const result = await (0, commandCallback_server_1.applyRunnerEvents)({ jobId: body.jobId, token, events: body.events });
    return result.ok
        ? server_1.NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } })
        : server_1.NextResponse.json({ error: result.error }, { status: result.status, headers: { "Cache-Control": "no-store" } });
}
exports.POST = POST;
