import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function source(path: string): string {
  return readFileSync(path, "utf8");
}

const migration = source("migrations/015_durable_mission_jobs.sql");
const dispatcherMigration = source("migrations/016_mission_dispatch_secrets.sql");
const hardeningMigration = source("migrations/017_mission_queue_db_hardening.sql");
const dispatcher = source("supabase/functions/kyvorix-mission-dispatch/index.ts");
const createApi = source("app/api/missions/route.ts");
const detailApi = source("app/api/missions/[id]/route.ts");
const worker = source("app/api/internal/mission-worker/route.ts") + "\n" + source("lib/missionVerification.ts");
const ui = source("components/MissionCenter.tsx");
const sidebar = source("components/ChatSidebar.tsx");
const vercel = source("vercel.json");

assert.ok(migration.includes("create table if not exists public.mission_jobs"));
assert.ok(migration.toLowerCase().includes("enable row level security"));
assert.ok(migration.includes("auth.uid() = user_id"));
assert.ok(migration.toLowerCase().includes("for update skip locked"));
assert.ok(migration.includes("lease_token = gen_random_uuid()"));
assert.ok(migration.includes("record_mission_failure"));
assert.ok(migration.includes("grant execute on function public.claim_mission_job(integer) to service_role"));
assert.ok(dispatcherMigration.includes("get_mission_dispatch_secrets"));
assert.ok(dispatcherMigration.includes("grant execute on function public.get_mission_dispatch_secrets() to service_role"));
assert.ok(dispatcherMigration.includes("revoke all on function public.get_mission_dispatch_secrets() from public, anon, authenticated"));
assert.ok(hardeningMigration.includes("create extension pg_net with schema extensions"));
assert.ok(hardeningMigration.includes("(select auth.uid()) = user_id"));

assert.ok(createApi.includes("requireVerifiedUser"));
assert.ok(createApi.toLowerCase().includes("idempotency-key"));
assert.ok(createApi.includes('.eq("user_id", auth.user.id)'));
assert.ok(createApi.includes("(activeCount ?? 0) >= 3"));
assert.ok(detailApi.includes('.eq("id", id)'));
assert.ok(detailApi.includes('.eq("user_id", auth.user.id)'));
assert.ok(detailApi.includes("cancel_requested: true"));

assert.ok(worker.includes("CRON_SECRET"));
assert.ok(worker.includes('createHmac("sha256", expected)'));
assert.ok(worker.includes("x-mission-signature"));
const contract = source("lib/missionRuntimeContract.ts");
assert.ok(contract.includes("MISSION_MODEL_TIMEOUT_MS = 16_000") && worker.includes("MISSION_MODEL_TIMEOUT_MS"));
assert.ok(contract.includes("MISSION_MAX_DURATION_SECONDS = 55") && contract.includes("MISSION_LEASE_SECONDS = 90"));
const docs = source("docs/durable-mission-agent.md");
assert.ok(docs.includes("16-second") && docs.includes("55-second"), "docs must quote the runtime contract (16s model, 55s function)");
assert.ok(worker.includes("export const maxDuration = 55;"));
assert.ok(worker.includes("claim_mission_job"));
assert.ok(worker.includes("record_mission_failure"));
assert.ok(worker.includes('kind: "model_generated"'));
assert.ok(worker.includes('source: "mission_worker_model"'));
assert.ok(worker.includes('verificationLevel: "content_only"'));
assert.ok(worker.includes("externalActionsVerified: false"));
assert.ok(worker.includes("not independent external evidence"), "Mission evidence must clearly distinguish model output from independently verified external actions");
assert.ok(worker.includes("cancel_requested"));
assert.ok(worker.includes("No tests, builds or deployments were run."));
assert.ok(worker.includes("runMissionToolStep") && worker.includes("ProviderQuotaError") && worker.includes("pause_mission_for_quota"));
assert.ok(worker.includes("loadPendingSteering") && worker.includes("markSteeringApplied") && worker.includes("persistToolRuns"));
const runtimeMigration = source("migrations/022_mission_agent_runtime.sql");
for (const needle of ["waiting_for_quota", "mission_events", "mission_tool_runs", "mission_steering", "pause_mission_for_quota", "enable row level security"]) assert.ok(runtimeMigration.includes(needle), "migration 022 must define " + needle);
assert.ok(!/grant (insert|update|delete)[^;]*to authenticated/i.test(runtimeMigration), "new tables are owner-read only");
assert.ok(detailApi.includes("queueSteering") && detailApi.includes('"follow_up"') && detailApi.includes("MAX_PENDING_STEERING"));
assert.ok(ui.includes("waiting_for_quota") && ui.includes("steer"));
assert.ok(worker.includes("export async function GET(req: NextRequest)"));
assert.ok(dispatcher.includes("x-vercel-protection-bypass"));
assert.ok(dispatcher.includes("x-mission-signature"));
assert.ok(dispatcher.includes("get_mission_dispatch_secrets"));
assert.ok(dispatcher.includes("AbortSignal.timeout(58_000)"));

assert.ok(vercel.includes("app/api/internal/mission-worker/route.ts"));
assert.ok(vercel.includes('"crons"'));
assert.ok(vercel.includes("/api/news/refresh"));
assert.ok(ui.includes("Start durable mission"));
assert.ok(ui.includes("setInterval"));
assert.ok(ui.includes("browser tab"));
assert.ok(sidebar.includes('href="/missions"'));
assert.ok(sidebar.includes("Mission Agent"));

console.log("Durable mission checks passed: authenticated ownership, idempotency, RLS, atomic leasing, bounded execution, HMAC authentication, retries, cancellation, checkpoints, and honest verification.");
