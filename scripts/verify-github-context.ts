import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  summarizeTree,
} from "../lib/githubRepoHeuristics";

const read = (path: string) => readFileSync(path, "utf8");

// -------------------------------------------------------------------------
// 1-2. No keyword routing: whether a message concerns the repository, and which files to read beyond the
// ones the user named, is the model's decision made through the repository tools.
// -------------------------------------------------------------------------
{
  const heuristics = read("lib/githubRepoHeuristics.ts");
  assert.ok(!/isRepositoryQuestion|chooseAutoFiles|REPOSITORY_WORDS|STOP_WORDS/.test(heuristics), "no repository keyword routing remains");
}

// -------------------------------------------------------------------------
// 3. Large repositories still give the assistant a usable map.
// -------------------------------------------------------------------------
assert.equal(summarizeTree(["a.ts", "b/c.ts"]), "a.ts\nb/c.ts");
const big = Array.from({ length: 450 }, (_, index) => (index % 3 === 0 ? `src/file${index}.ts` : index % 3 === 1 ? `docs/page${index}.md` : `root${index}.json`));
const summary = summarizeTree(big);
assert.match(summary, /TOP-LEVEL LAYOUT:/);
assert.match(summary, /src\/ — 150 files/);
assert.match(summary, /docs\/ — 150 files/);
assert.match(summary, /150 more files not shown/);
assert.ok(summary.includes("src/file0.ts"));

// -------------------------------------------------------------------------
// 4. Wiring: the assistant is told the truth about the connection and can really read.
// -------------------------------------------------------------------------
const context = read("lib/githubContext.server.ts");
const native = read("lib/nativeTools.server.ts") + "\n" + read("lib/nativeToolIntent.ts") + "\n" + read("lib/nativeToolDefinitions.ts");
assert.match(context, /GITHUB IS NOT CONNECTED for this user/, "A user without GitHub is told plainly how to connect");
assert.match(context, /ALL repositories included in the GitHub App installation/, "No selected repository means all App-installed repositories are available");
assert.match(context, /Do not say no repositories are available/, "An empty or failed inventory must not be misreported as no access");
assert.match(context, /connection\.installation_id && credential\.source !== "github-app"/, "App installation failures must not widen scope through OAuth fallback");
const repoSelector = read("components/RepoSelector.tsx");
const repoRoute = read("app/api/github/repos/route.ts");
const githubMcp = read("lib/githubMcp.server.ts");
assert.match(repoSelector, /All Repositories/, "Settings exposes an All Repositories scope");
assert.match(repoSelector, /repoFullName: null/, "Selecting All Repositories clears the explicit repository selection");
assert.match(repoRoute, /selected_repo: null/, "The API persists All Repositories as a null selection");
assert.match(repoRoute, /installation\/repositories\?per_page=100&page=/, "Repository inventory paginates the App installation");
assert.doesNotMatch(repoRoute, /Include repositories created through the user.s OAuth connection/, "OAuth repositories are not unioned into the App installation inventory");
assert.match(githubMcp, /createInstallationAccessToken\(data\.installation_id, \[repository\.id as number\]\)/, "A selected repository receives an App token scoped to that repository");
assert.match(githubMcp, /if \(!data\.selected_repo\) return \{ repository: null/, "No explicit selection uses the App installation-wide token");
assert.match(native, /githubConnection\(userId, rawRepository(?:, ephemeralToken)?\)/, "Native GitHub reads resolve the explicit repository target");
assert.match(native, /createInstallationAccessToken\(data\.installation_id, \[metadata\.id as number\]\)/, "Native GitHub reads are scoped to the requested installed repository");
assert.match(repoRoute, /OAuth access cannot replace the App repository boundary/, "The repository API fails closed rather than widening App access through OAuth");
assert.match(read("lib/nativeToolDefinitions.ts"), /Required when Settings is set to All Repositories/, "Native read tools tell the model to pass an explicit repo in all-repository mode");
assert.match(read("app/api/github/proposals/route.ts"), /const targetRepo = connection\.selected_repo \?\?/, "Write proposals can target a named repository when all-repository mode is enabled");
assert.match(read("app/api/github/commit/route.ts"), /connection\.selected_repo && connection\.selected_repo\.toLowerCase\(\) !== String\(approvedRepo\)/, "Push execution rejects a proposal outside the selected repository scope");
assert.match(read("app/api/github/commit/route.ts"), /createInstallationAccessToken\(connection\.installation_id, \[metadata\.id as number\]\)/, "Push execution uses a repository-scoped App token");
assert.match(read("app/api/github/file/route.ts"), /const targetRepo = connection\.selected_repo \?\? requestedRepo/, "File reads support explicit targets when All Repositories is selected");
assert.match(read("app/api/development-intelligence/repository-analysis/route.ts"), /const targetRepo = connection\.selected_repo \?\? requestedRepo/, "Repository analysis supports explicit targets in all-repository mode");
assert.doesNotMatch(context, /isRepositoryQuestion|chooseAutoFiles|autoSelected/, "No keyword gate decides what is read from the repository");
assert.match(context, /Never say you cannot access or read the repository/, "The assistant must not claim it cannot read a connected repository");
assert.doesNotMatch(context, /ask them to name the exact file path/, "The assistant must not push the user to name files for general questions");
assert.match(context, /fetchedFilePaths = usableFiles\.map/, "Files read up front are counted as verified reads");
assert.match(context, /permissions\?\.push === true/, "Effective repository push permission is checked");
assert.match(context, /VERIFIED WRITE ACCESS/, "Verified write access is exposed to the model");
assert.match(context, /READ-ONLY ACCESS/, "Read-only connections are not described as writable");
assert.match(context, /existing proposal workflow/, "The model is directed to the existing user-approved write workflow");
assert.match(read("app/api/chat/route.ts"), /GITHUB_REPOSITORY_EXECUTION_PROTOCOL/, "Every model receives the shared GitHub write protocol");
assert.ok(read("app/api/chat/route.ts").includes("clear reply in the chat") && read("app/api/chat/route.ts").includes("Never wait for or render a Human Approval Card"), "The model must request push permission only in normal chat text");
assert.match(native, /shouldUseNativeTools\(latest\)/, "Every real turn reaches model-led native tool selection");

console.log("GitHub repository context checks passed: question detection, automatic file reads, large repositories, and honest connection status.");


const installRoute = read("app/api/command-execution/install/route.ts");
const oauthLogin = read("app/api/github/login/route.ts");
const oauthCallback = read("app/api/github/callback/route.ts");
const permissionUi = read("components/EnvironmentRunnerSetup.tsx");
assert.ok(installRoute.includes("readFile(join(process.cwd(), TEMPLATE_FILE)"), "Runner install reads the bundled trusted template");
assert.doesNotMatch(installRoute, /TEMPLATE_REPOSITORY/, "Runner install does not require cross-repository template access");
assert.ok(oauthLogin.includes("repo workflow read:user"), "OAuth requests the workflow scope");
assert.ok(oauthCallback.includes("selected_repo: existingConnection?.selected_repo"), "OAuth reconnect preserves the selected repository");
assert.ok(oauthCallback.includes("installation_id: existingConnection?.installation_id"), "OAuth reconnect preserves the App installation");
assert.ok(permissionUi.includes("Update GitHub App permissions"), "Permission recovery offers App installation settings");
assert.ok(permissionUi.includes("Workflows — Read and write"), "Permission recovery explains Workflows permission");
assert.ok(!permissionUi.includes("Save GitHub Token Securely") && !permissionUi.includes("personal-access-tokens/new"), "Retired PAT UI is not shown");
