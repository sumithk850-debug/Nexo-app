import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (path: string) => readFileSync(path, "utf8");
const native = read("lib/nativeTools.server.ts") + "\n" + read("lib/nativeToolDefinitions.ts");
const protocol = read("app/api/chat/route.ts");
const capabilities = read("lib/modelToolCapabilities.ts");
const install = read("app/api/command-execution/install/route.ts");
const login = read("app/api/github/login/route.ts");
const callback = read("app/api/github/callback/route.ts");
const setup = read("components/EnvironmentRunnerSetup.tsx");
for (const model of ["nexio-1.1", "spadec-3.5", "galex-4.0", "brainex-10.8", "craft-v3", "craft-v3-lite", "craft-v4", "craft-v5"]) {
  assert.ok(capabilities.includes('"' + model + '"'), "Missing tool capability for " + model);
}
assert.ok(capabilities.includes("supportsToolCalling: true"));
assert.ok(native.includes("server stores the exact arguments") && native.includes("Never render or wait for a Human Approval Card"));
assert.ok(protocol.includes("Use the Craft file-action format only as a fallback") && protocol.includes("A clear yes in chat authorizes only the exact prepared push"));
assert.ok(protocol.includes("clear reply in the chat") && protocol.includes("Never render or request a Human Approval Card"));
assert.ok(install.includes("readFile(join(process.cwd(), TEMPLATE_FILE)"));
assert.ok(!install.includes("TEMPLATE_REPOSITORY"));
assert.ok(login.includes("repo workflow read:user"));
assert.ok(callback.includes("selected_repo: existingConnection?.selected_repo"));
assert.ok(callback.includes("installation_id: existingConnection?.installation_id"));
assert.ok(setup.includes("Update GitHub App permissions"));
assert.ok(setup.includes("Workflows — Read and write"));
assert.ok(!setup.includes("Save GitHub Token Securely") && !setup.includes("personal-access-tokens/new"));
console.log("GitHub access unification regression checks passed.");
