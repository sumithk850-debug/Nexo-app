// Source-level checks for Phase 1 phone notifications (Web Push).
import { readFileSync, existsSync } from "node:fs";
import assert from "node:assert/strict";

const read = (p) => readFileSync(p, "utf8");
const sender = read("lib/pushNotifications.server.ts");
const route = read("app/api/push/subscribe/route.ts");
const status = read("lib/commandStatus.server.ts");
const sw = read("public/sw.js");
const toggle = read("components/PushNotificationToggle.tsx");
const migration = read("migrations/026_push_subscriptions.sql");
const layout = read("app/layout.tsx");
const settings = read("components/SettingsPanel.tsx");
const pkg = JSON.parse(read("package.json"));

// Migration: owner-only table, RLS on, no anon/authenticated access.
assert.match(migration, /enable row level security/i);
assert.match(migration, /revoke all on public\.push_subscriptions from anon, authenticated/i);
assert.match(migration, /endpoint text not null unique/i);

// Sender: payload is a fixed sentence + a link. No job fields, logs, tokens or code.
assert.match(sender, /VAPID_PUBLIC_KEY/);
assert.match(sender, /VAPID_PRIVATE_KEY/);
assert.ok(!/NEXT_PUBLIC_VAPID_PRIVATE|hardcode|ghp_|sk-/i.test(sender), "no secrets in the sender");
assert.match(sender, /if \(!configureVapid\(\)\) return 0;/, "no-op when VAPID is not configured");
assert.match(sender, /statusCode === 404 \|\| err\?\.statusCode === 410/, "dead subscriptions are removed");
assert.match(sender, /never throws|catch \{\n\s*return 0;/);
const payloadBlock = sender.slice(sender.indexOf("export function buildJobPushPayload"), sender.indexOf("let configured"));
assert.ok(!/log|error|output|code|token|last_error/i.test(payloadBlock), "payload builder must not read job content");
assert.match(payloadBlock, /screenshots ready · tap to open/);

// Status hook: fires once, only on the active -> finished transition, and never blocks the status update.
assert.match(status, /void sendJobFinishedPush\(userId, id, nextStatus\)/);
assert.match(status, /\["queued", "running"\]\.includes\(previousStatus\)/);

// Subscribe API: needs a verified user, validates the endpoint is https and keys are base64url-like.
assert.match(route, /requireVerifiedUser\(req\)/);
assert.match(route, /protocol === "https:"/);
assert.match(route, /onConflict: "endpoint"/);
assert.match(route, /eq\("user_id", auth\.user\.id\)/, "delete is scoped to the owner");

// Service worker: push + click only, no fetch caching.
assert.match(sw, /addEventListener\("push"/);
assert.match(sw, /addEventListener\("notificationclick"/);
assert.ok(!/addEventListener\("fetch"/.test(sw), "service worker must not intercept fetches");

// Client: toggle is additive, uses the public key only, and is wired into Settings and the layout.
assert.match(toggle, /NEXT_PUBLIC_VAPID_PUBLIC_KEY/);
assert.ok(!/VAPID_PRIVATE/.test(toggle));
assert.match(settings, /PushNotificationToggle/);
assert.match(layout, /rel="manifest" href="\/manifest\.webmanifest"/);
assert.ok(existsSync("public/manifest.webmanifest"));

// Dependency present.
assert.ok(pkg.dependencies?.["web-push"], "web-push dependency is declared");

console.log("verify-push-notifications: all checks passed");
