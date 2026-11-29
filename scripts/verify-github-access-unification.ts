import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (path: string) => readFileSync(path, "utf8");
const native = read("lib/nativeTools.server.ts");
const protocol = read("app/api/chat/route.ts");
const capabilities = read("lib/modelToolCapabilities.ts");
const install = read("app/api/command-execution/install/route.ts");
const login = read("app/api/github/login/route.ts");
const callback = read("app/api/github/callback/route.ts");
const setup = read("components/EnvironmentRunnerSetup.tsx");
for (const model of ["nexio-1.1", "spadec-3.5", "galex-4.0", "brainex-10.8", "craft-v3", "craft-v3-lite", "craft-v4", "craft-v5"]) {
  assert.match(capabilities, new RegExp('"' + model + '"\\s*:'), `Missing tool capability for ${model}`);
}
assert.match(capabilities, /supportsToolCalling: true/);
assert.match(native, /Approval Card creates a server-side proposal/);
assert.match(protocol, /Craft file-action format consumed by KYVORIX/);
assert.match(protocol, /only the user's explicit approval can commit\\/push/);
assert.match(install, /readFile\\(join\\(process\\.cwd\\(\\), TEMPLATE_FILE\\)/);
assert.doesNotMatch(install, /TEMPLATE_REPOSITORY/);
assert.match(login, /repo workflow read:user/);
assert.match(callback, /selected_repo: existingConnection\\?\\.selected_repo/);
assert.match(callback, /installation_id: existingConnection\\?\\.installation_id/);
assert.match(setup, /Update GitHub App permissions/);
assert.match(setup, /Workflows — Read and write/);
assert.doesNotMatch(setup, /Save GitHub Token Securely|personal-access-tokens\\/new/);
console.log("GitHub access unification regression checks passed.");
