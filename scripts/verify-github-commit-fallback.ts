import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync("app/api/github/commit/route.ts", "utf8");
const fileRoute = readFileSync("app/api/github/file/route.ts", "utf8");
const reposRoute = readFileSync("app/api/github/repos/route.ts", "utf8");
const proposalRoute = readFileSync("app/api/github/proposals/route.ts", "utf8");

assert.match(source, /connection\.selected_repo && connection\.selected_repo\.toLowerCase\(\) !== String\(approvedRepo\)/, "a selected repository must reject proposals targeting another repository");
assert.match(source, /createInstallationAccessToken\(connection\.installation_id, \[metadata\.id as number\]\)/, "commit execution must use a repository-scoped App token");
assert.match(source, /The proposal repository is not included in the connected GitHub App installation/, "App access denial must explicitly identify the connected GitHub App installation boundary");
assert.doesNotMatch(source, /resolveGithubOAuthToken/, "commit execution must not widen an App installation boundary through OAuth");
assert.match(source, /proposalId/);
assert.match(source, /github_write_proposals/);
assert.match(source, /baseCommitSha !== proposal\.base_commit_sha/);
assert.doesNotMatch(source, /approvalGranted/);

assert.match(proposalRoute, /const targetRepo = connection\.selected_repo \?\?/, "all-repository mode accepts an explicit target for a proposal");
assert.match(proposalRoute, /createInstallationAccessToken\(connection\.installation_id, \[metadata\.id as number\]\)/, "proposal validation scopes App credentials to the target repository");
assert.doesNotMatch(proposalRoute, /resolveGithubOAuthToken/, "proposal validation cannot widen App access through OAuth");

assert.match(fileRoute, /const targetRepo = connection\.selected_repo \?\? requestedRepo/, "file reads accept explicit repository targets in all-repository mode");
assert.match(fileRoute, /createInstallationAccessToken\(connection\.installation_id, \[metadata\.id as number\]\)/, "file reads use a repository-scoped App token");
assert.doesNotMatch(fileRoute, /verified read with the encrypted OAuth connection/, "file reads cannot bypass App installation scope");

assert.match(reposRoute, /staleSelectedRepo/);
assert.match(reposRoute, /selected_repo: null/);
assert.match(reposRoute, /repositoryScope/);
assert.match(reposRoute, /OAuth access cannot replace the App repository boundary/);

console.log("GitHub App repository-scope and all-repository write-path checks passed.");
