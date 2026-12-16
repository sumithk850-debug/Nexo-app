import { findBlockedSqlStatement } from "../lib/sqlGuard";
import assert from "node:assert/strict";
import { classifyApprovalReply } from "../lib/commandApproval";
import { normalizeCommandText, normalizePushBranch, normalizePushMessage, requiresChatApproval, validateTaskShape } from "../lib/commandExecutionPolicy";

const approve = ["yes", "Yes!", "yes please", "ok", "okay", "sure", "go ahead", "Go ahead and run it", "run it", "approved", "I give you permission", "I give permission, run it",
  "ඔව්", "ඔව් ඔව්", "හරි", "හොඳයි", "අවසරය දෙනවා", "අවසර දෙනවා, run කරන්න", "අවසරය තියෙනවා ඉදිරියට", "ඉදිරියට යන්න", "රන් කරන්න", "push කරන්න", "ඔව් අවසරය දෙනවා", "Yes, push", "Yes, push it", "okay, push the changes", "අවසර දෙන්න"];
const refuse = ["no", "No, don't run it", "don't", "cancel", "stop", "wait", "not yet", "එපා", "නැහැ", "නෑ, එපා", "ටිකක් ඉන්න", "run කරන්න එපා", "do not run it", "yes but cancel", "not approved", "I have not approved this", "I haven't confirmed"];
const unclear = ["run it with --verbose instead", "yes but use npm ci instead", "Yes, push but change the branch", "run it && rm -rf /", "", "   ", "can you run it?", "what will this do?", "මොකද්ද මේ command එක?", "ඒක කරන්න පුළුවන්ද?", "tell me more", "run the tests for my repo", "okay so what does rm -rf do in general, explain the flags and what happens in linux when we use it with sudo please give examples",
  "හරියට වැඩ කරනවද බලන්න", "ok " + "x".repeat(400)];

for (const text of approve) assert.equal(classifyApprovalReply(text), "approve", `approve: ${text}`);
for (const text of refuse) assert.equal(classifyApprovalReply(text), "refuse", `refuse: ${text}`);
for (const text of unclear) assert.equal(classifyApprovalReply(text), "unclear", `unclear: ${text.slice(0, 40)}`);
assert.equal(classifyApprovalReply(undefined), "unclear");
assert.equal(classifyApprovalReply({ yes: true }), "unclear");

// Policy helpers.
assert.equal(requiresChatApproval(["test", "build"]), false);
assert.equal(requiresChatApproval(["test", "command"]), true);
assert.equal(requiresChatApproval(["push"]), true);
assert.equal(normalizeCommandText("  npm audit \r\n"), "npm audit");
assert.equal(normalizeCommandText(undefined), "");
assert.equal(normalizeCommandText("x".repeat(4001)), null);
assert.equal(normalizeCommandText("a\u0000b"), null);
assert.equal(normalizeCommandText(5), null);
for (const branch of ["main", "feature/x-1", "release_1.2"]) assert.equal(normalizePushBranch(branch), branch);
for (const branch of ["../x", "-f", "/x", "a//b", "x/", "x.lock", "a b", "a;b", "x".repeat(201), "refs/..", "end."]) assert.equal(normalizePushBranch(branch), null, branch);
assert.equal(normalizePushBranch(""), "");
assert.equal(normalizePushMessage("fix\nthings"), "fix things");
assert.equal(normalizePushMessage("x".repeat(500)).length, 200);
assert.equal(validateTaskShape(["command"], "echo", ""), null);
assert.notEqual(validateTaskShape(["command"], "", ""), null);
assert.notEqual(validateTaskShape(["test"], "echo", ""), null);
assert.notEqual(validateTaskShape(["push", "test"], "", "main"), null);
assert.equal(validateTaskShape(["command", "push"], "echo", "main"), null);
assert.notEqual(validateTaskShape(["push"], "", ""), null);

console.log("Approval reply and command-policy checks passed.");

for (const bad of ["DROP DATABASE x", "drop/**/database x", "drop\n  database x", "CREATE ROLE a", "alter system set x=1", "select pg_read_file('/etc/passwd')", "copy t to program 'sh'", "set role postgres"]) {
  assert.ok(findBlockedSqlStatement(bad), `blocked: ${bad}`);
}
for (const fine of ["select * from users", "update t set note = 'drop database' where id = 1", "create table a(id int)", "select 1 -- drop database"]) {
  assert.equal(findBlockedSqlStatement(fine), null, `allowed: ${fine}`);
}
console.log("SQL guard checks passed.");
