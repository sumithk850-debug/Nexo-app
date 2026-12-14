"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.applyRunnerEvents = exports.LOG_TAIL_MAX_CHARS = void 0;
require("server-only");
const node_crypto_1 = require("node:crypto");
const supabaseAdmin_server_1 = require("@/lib/supabaseAdmin.server");
const commandImages_1 = require("@/lib/commandImages");
const commandImages_server_1 = require("@/lib/commandImages.server");
exports.LOG_TAIL_MAX_CHARS = 60000;
const MAX_EVENTS = 40;
const MAX_STEPS = 40;
const SECRET_PATTERN = /(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g;
const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** The runner stops being trusted this long after the job was queued (the hard run limit plus slack). */
const CALLBACK_WINDOW_MS = 5 * 60 * 60 * 1000;
function hashToken(token) {
    return (0, node_crypto_1.createHash)("sha256").update(token).digest();
}
/**
 * Applies one batch of live events from the runner: output text is appended to the job's log tail and
 * step events update its progress list. The runner proves itself with the job's one-time token.
 */
async function applyRunnerEvents(input) {
    if (typeof input.jobId !== "string" || !JOB_ID.test(input.jobId))
        return { ok: false, status: 400, error: "Invalid job." };
    if (!input.token || input.token.length > 200)
        return { ok: false, status: 401, error: "Unauthorized." };
    if (!Array.isArray(input.events) || input.events.length === 0 || input.events.length > MAX_EVENTS)
        return { ok: false, status: 400, error: "Invalid events." };
    const admin = (0, supabaseAdmin_server_1.getSupabaseAdmin)();
    const { data: job, error } = await admin
        .from("command_execution_jobs")
        .select("id,user_id,status,callback_hash,log_tail,progress,created_at")
        .eq("id", input.jobId)
        .maybeSingle();
    if (error)
        return { ok: false, status: 503, error: "Could not record output." };
    // Same answer for "no such job" and "wrong token" so job ids cannot be probed.
    const expected = typeof (job === null || job === void 0 ? void 0 : job.callback_hash) === "string" && /^[0-9a-f]{64}$/.test(job.callback_hash) ? Buffer.from(job.callback_hash, "hex") : null;
    const supplied = hashToken(input.token);
    if (!job || !expected || expected.length !== supplied.length || !(0, node_crypto_1.timingSafeEqual)(expected, supplied))
        return { ok: false, status: 401, error: "Unauthorized." };
    if (Date.now() - Date.parse(job.created_at) > CALLBACK_WINDOW_MS || job.status === "cancelled")
        return { ok: false, status: 410, error: "This job no longer accepts output." };
    let tail = typeof job.log_tail === "string" ? job.log_tail : "";
    const progress = Array.isArray(job.progress) ? [...job.progress] : [];
    const images = [];
    for (const raw of input.events) {
        if (!raw || typeof raw !== "object")
            continue;
        const event = raw;
        if (event.type === "image") {
            const image = images.length < commandImages_1.MAX_IMAGES_PER_JOB ? (0, commandImages_1.validateRunnerImage)(event) : null;
            if (image)
                images.push(image);
        }
        else if (event.type === "log" && typeof event.text === "string" && event.text.length <= 8000) {
            tail += event.text.replace(SECRET_PATTERN, "***").replace(/\u0000/g, "");
        }
        else if (event.type === "step" && typeof event.name === "string" && event.name.length > 0) {
            const status = event.status === "completed" ? "completed" : "in_progress";
            const conclusion = event.conclusion === "success" || event.conclusion === "failure" || event.conclusion === "skipped" ? event.conclusion : null;
            const step = Object.assign({ name: event.name.slice(0, 120), status,
                conclusion }, (typeof event.command === "string" && event.command ? { command: event.command.replace(SECRET_PATTERN, "***").slice(0, 300) } : {}));
            const index = progress.findIndex((item) => item.name === step.name);
            if (index >= 0)
                progress[index] = Object.assign(Object.assign({}, progress[index]), step);
            else if (progress.length < MAX_STEPS)
                progress.push(step);
        }
    }
    if (tail.length > exports.LOG_TAIL_MAX_CHARS)
        tail = tail.slice(tail.length - exports.LOG_TAIL_MAX_CHARS);
    const { error: updateError } = await admin
        .from("command_execution_jobs")
        .update({ log_tail: tail, progress, updated_at: new Date().toISOString() })
        .eq("id", job.id);
    if (updateError)
        return { ok: false, status: 503, error: "Could not record output." };
    if (images.length > 0 && typeof job.user_id === "string") {
        // Pictures are best-effort like the live output: a storage problem never fails the run.
        await (0, commandImages_server_1.storeJobImages)(admin, { jobId: job.id, userId: job.user_id, images }).catch((error) => console.warn("[command-callback:images]", error instanceof Error ? error.message : "unknown"));
    }
    return { ok: true };
}
exports.applyRunnerEvents = applyRunnerEvents;
