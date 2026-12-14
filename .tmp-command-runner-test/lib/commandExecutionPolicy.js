"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isCommandDeadlineExceeded = exports.getCommandDeadline = exports.isEnvironmentAccessEnabled = exports.normalizeRepositoryFullName = exports.normalizeScreenshotPaths = exports.SCREENSHOT_MAX_PATHS = exports.normalizePushMessage = exports.normalizePushBranch = exports.normalizeCommandText = exports.validateTaskShape = exports.requiresChatApproval = exports.normalizeCommandTasks = exports.isCommandTaskId = exports.APPROVAL_TASKS = exports.COMMAND_TASKS = exports.COMMAND_EXECUTION_CAPABILITY_PROTOCOL = exports.ENVIRONMENT_ACCESS_DISABLED_MESSAGE = exports.PUSH_MESSAGE_MAX_CHARS = exports.COMMAND_TEXT_MAX_CHARS = exports.COMMAND_EXECUTION_MAX_ACTIVE = exports.COMMAND_EXECUTION_MAX_TASKS = exports.COMMAND_EXECUTION_MAX_MINUTES = void 0;
/**
 * Shared KYVORIX command policy.
 *
 * Built-in tasks (install, build, test, ...) are stable IDs. A custom shell command or a
 * git push is a separate, higher-impact task: it only runs after the user confirmed that exact
 * command or branch in the chat (see lib/commandApproval.ts). Every job runs in an ephemeral,
 * user-scoped GitHub Actions runner.
 */
exports.COMMAND_EXECUTION_MAX_MINUTES = 240;
exports.COMMAND_EXECUTION_MAX_TASKS = 10;
exports.COMMAND_EXECUTION_MAX_ACTIVE = 3;
exports.COMMAND_TEXT_MAX_CHARS = 4000;
exports.PUSH_MESSAGE_MAX_CHARS = 200;
exports.ENVIRONMENT_ACCESS_DISABLED_MESSAGE = "මෙම කාර්යය සම්පූර්ණ කිරීමට Environment Access අවශ්‍යයි. Settings → Environment Access වෙත ගොස් එය ON කරන්න. එවිට මට අවශ්‍ය commands ආරක්ෂිත සීමාවන් තුළ ක්‍රියාත්මක කර කාර්යය සත්‍යාපනය කළ හැකියි.";
/**
 * Added to every model's system prompt. Without it the model only knows what
 * the tool loop tells it, so a plain question such as "can you clone my
 * repository and run the tests?" was answered "I can't".
 */
exports.COMMAND_EXECUTION_CAPABILITY_PROTOCOL = `

KYVORIX DEVELOPMENT TASK RUNNER (CAPABILITY — MANDATORY FOR EVERY MODEL AND MODE):
- KYVORIX CAN clone a GitHub repository and run commands in it: install, build, lint, test, any shell command the user asks for, and git push of the resulting changes. It does this through the kyvorix_run_development_tasks tool, which starts an isolated, ephemeral GitHub Actions runner (up to 3 runs at once, four-hour limit). Python, Go, Rust and Node projects are detected automatically.
- Never tell the user that you cannot clone a repository, run code, run a command, or push. When asked whether you can, answer YES and explain briefly, in the user's language: Environment Access must be ON in Settings and GitHub must be connected; KYVORIX installs and activates the runner workflow itself when it is needed; it works for the selected repository, for other repositories the account can reach, and for public repositories; every command and its output appear live in Mission Control.
- Built-in tasks (clone, install, build, lint, test, inspect, git-status, diff-check, screenshot) start immediately when the user asks for them.
- The "screenshot" task (after clone and install) starts the app and captures a mobile and a desktop screenshot of each page (default "/"; pass screenshot_paths for others). The pictures appear in the user's Activity panel. To actually look at them yourself, call kyvorix_view_screenshot with the job_id (a vision model describes the page and any visible problems); never claim a page looks right without viewing it.
- A custom command (task "command" with the command text) or a push (task "push" with the branch) first needs the user's permission in the chat. Call the tool once with the command/branch; the result will say approval is required and give you the exact summary. Show the user that exact command (and, for a push, the exact repository and branch), then ask plainly whether they give permission to run it. Do not run it until they say yes. When they do, call the tool again with only the approval_id from that result. Never invent an approval_id, never claim the user approved when they have not said so, and never change the command after they approved it.
- A run starts only when a tool result confirms that it was queued. If this reply has no such result, do not claim that anything ran. A queued run has no result yet: use kyvorix_get_development_task_status (with wait_seconds) to wait for it and report the real outcome, quoting the real failing output.
- If a private repository cannot be reached with the connected GitHub account, ask the user for a GitHub fine-grained personal access token for that repository that expires in 30 days (read access to Contents is enough). A secure input panel for it appears in the chat automatically. NEVER ask the user to paste a token into the chat, and never repeat or store a token you are shown.`;
exports.COMMAND_TASKS = {
    clone: { label: "Clone repository", command: "git clone (selected repository)" },
    install: { label: "Install dependencies", command: "detected package-manager install" },
    build: { label: "Build project", command: "detected build script" },
    lint: { label: "Run lint checks", command: "detected lint script" },
    test: { label: "Run tests", command: "detected test script" },
    inspect: { label: "Inspect repository", command: "read repository files and project metadata" },
    "git-status": { label: "Inspect Git status", command: "git status --short" },
    "diff-check": { label: "Check patch whitespace", command: "git diff --check" },
    "live-progress": { label: "Verify KYVORIX live progress", command: "pnpm test:live-progress" },
    "action-engine": { label: "Verify KYVORIX Action Engine", command: "pnpm test:action-engine" },
    "durable-missions": { label: "Verify KYVORIX durable missions", command: "pnpm test:durable-missions" },
    screenshot: { label: "Capture app screenshots", command: "start the app and take mobile + desktop screenshots" },
    command: { label: "Run command", command: "user-confirmed shell command" },
    push: { label: "Push changes", command: "git push of the confirmed changes" },
};
/** Tasks that need the user's explicit permission in the chat before they run. */
exports.APPROVAL_TASKS = new Set(["command", "push"]);
function isCommandTaskId(value) {
    return typeof value === "string" && Object.prototype.hasOwnProperty.call(exports.COMMAND_TASKS, value);
}
exports.isCommandTaskId = isCommandTaskId;
function normalizeCommandTasks(value) {
    if (!Array.isArray(value) || value.length < 1 || value.length > exports.COMMAND_EXECUTION_MAX_TASKS)
        return null;
    const tasks = [];
    for (const item of value) {
        if (!isCommandTaskId(item) || tasks.includes(item))
            return null;
        tasks.push(item);
    }
    return tasks;
}
exports.normalizeCommandTasks = normalizeCommandTasks;
function requiresChatApproval(tasks) {
    return tasks.some((task) => exports.APPROVAL_TASKS.has(task));
}
exports.requiresChatApproval = requiresChatApproval;
/** The shape every task list must have: "command" needs text, "push" is last and needs a branch. */
function validateTaskShape(tasks, command, pushBranch) {
    if (tasks.includes("command") !== (command !== ""))
        return "The command task and the command text must be given together.";
    if (tasks.includes("push") !== (pushBranch !== ""))
        return "The push task and the push branch must be given together.";
    if (tasks.includes("push") && tasks[tasks.length - 1] !== "push")
        return "The push task must be the last task.";
    return null;
}
exports.validateTaskShape = validateTaskShape;
/** Returns the trimmed command, "" when none was given, or null when it is not acceptable. */
function normalizeCommandText(value) {
    if (value === undefined || value === null)
        return "";
    if (typeof value !== "string")
        return null;
    const text = value.replace(/\r\n/g, "\n").trim();
    if (text.length > exports.COMMAND_TEXT_MAX_CHARS || text.includes("\u0000"))
        return null;
    return text;
}
exports.normalizeCommandText = normalizeCommandText;
/** Returns a valid branch name, "" when none was given, or null when it is not acceptable. */
function normalizePushBranch(value) {
    if (value === undefined || value === null || value === "")
        return "";
    if (typeof value !== "string")
        return null;
    const branch = value.trim();
    if (!/^[A-Za-z0-9_.\/-]{1,200}$/.test(branch))
        return null;
    if (branch.includes("..") || branch.includes("//") || branch.startsWith("-") || branch.startsWith("/") || branch.endsWith("/") || branch.endsWith(".lock") || branch.endsWith("."))
        return null;
    return branch;
}
exports.normalizePushBranch = normalizePushBranch;
function normalizePushMessage(value) {
    if (typeof value !== "string")
        return "";
    return value.replace(/[\r\n]+/g, " ").trim().slice(0, exports.PUSH_MESSAGE_MAX_CHARS);
}
exports.normalizePushMessage = normalizePushMessage;
/**
 * Pages to photograph in the "screenshot" task. Only same-site paths are accepted (never a host), at most
 * three, in a conservative character set. Returns [] when none were given and null when one is not acceptable.
 */
exports.SCREENSHOT_MAX_PATHS = 3;
const SCREENSHOT_PATH = /^\/(?!\/)[A-Za-z0-9._~\-\/%]{0,120}(\?[A-Za-z0-9._~\-=&%]{0,100})?$/;
function normalizeScreenshotPaths(value) {
    if (value === undefined || value === null || value === "")
        return [];
    const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\n,]/) : null;
    if (!raw)
        return null;
    const paths = [];
    for (const item of raw) {
        if (typeof item !== "string")
            return null;
        const path = item.trim();
        if (!path)
            continue;
        if (!SCREENSHOT_PATH.test(path) || path.includes(".."))
            return null;
        if (!paths.includes(path))
            paths.push(path);
    }
    return paths.length > exports.SCREENSHOT_MAX_PATHS ? null : paths;
}
exports.normalizeScreenshotPaths = normalizeScreenshotPaths;
function normalizeRepositoryFullName(value) {
    if (typeof value !== "string")
        return null;
    const repo = value.trim();
    if (repo.length > 200 || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo))
        return null;
    if (repo.split("/").some((part) => part === "." || part === ".."))
        return null;
    return repo;
}
exports.normalizeRepositoryFullName = normalizeRepositoryFullName;
function isEnvironmentAccessEnabled(value) {
    return value === true;
}
exports.isEnvironmentAccessEnabled = isEnvironmentAccessEnabled;
function getCommandDeadline(startedAt) {
    const start = startedAt instanceof Date ? startedAt.getTime() : Date.parse(startedAt);
    if (!Number.isFinite(start))
        throw new Error("A valid task start time is required.");
    return new Date(start + exports.COMMAND_EXECUTION_MAX_MINUTES * 60000);
}
exports.getCommandDeadline = getCommandDeadline;
function isCommandDeadlineExceeded(now, deadline) {
    const current = now instanceof Date ? now.getTime() : Date.parse(now);
    const limit = deadline instanceof Date ? deadline.getTime() : Date.parse(deadline);
    if (!Number.isFinite(current) || !Number.isFinite(limit))
        return true;
    return current >= limit;
}
exports.isCommandDeadlineExceeded = isCommandDeadlineExceeded;
