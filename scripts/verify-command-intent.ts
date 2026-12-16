import assert from "node:assert/strict";
import { classifyCommandIntent, isCommandExecutionIntent } from "../lib/commandExecutionIntent";

/**
 * The native tool loop forces a tool call, so a false positive here would start
 * a real runner job. These cases pin down both sides: requests that must reach
 * the command tool, and everything that must not.
 */

const run: string[] = [
  // English requests
  "clone my repository and run the tests",
  "Clone this repo and run tests",
  "run the tests",
  "run all the unit tests please",
  "execute the test suite",
  "run npm test",
  "pnpm test",
  "npm run build",
  "build the project",
  "lint my repo",
  "install dependencies for this project",
  "check if the tests pass",
  "verify that the build passes",
  "clone sumithk850-debug/nexo-app and run lint",
  "clone https://github.com/vercel/next.js and run the build",
  "re-run the tests",
  "test my repository",
  "Run the build",
  "Run tests",
  // Sinhala and mixed Sinhala/English (the user's own phrasing)
  "මගේ රිපෝ එක ක්ලෝන් කරලා ටෙස්ට් රන් කරන්න",
  "රෙස්පොන්සිටොරි එකක් clone කරලා ටෙස්ට්ර් රන් කරලා බලන්න",
  "ටෙස්ට් රන් කරන්න",
  "බිල්ඩ් එක රන් කරලා බලන්න",
  "ලින්ට් චෙක් කරන්න",
  "මේ රෙපෝ එක ක්ලෝන් කරන්න",
  "ඩිපෙන්ඩන්සි ඉන්ස්ටෝල් කරලා ටෙස්ට් රන් කරන්න",
  "මගේ ප්‍රොජෙක්ට් එකේ ටෙස්ට් පාස් ද බලන්න ධාවනය කරන්න",
  "run `npm audit` in my repo",
  "Audit this repository",
  "Run a security audit on my project",
  "run a dependency audit for the repo",
  "මේ රෙපෝ එක ඕඩිට් කරලා security check කරන්න",
  "Run `python3 scripts/seed.py` on my project",
  "execute pytest in my repository please",
  "git push the changes to main",
  "push the changes to my repo branch fix/login",
  "run make build for my repo",
  "ඔය command එක run කරන්න",
  "මගේ repo එකේ ඔය කමාන්ඩ් එක රන් කරන්න",
  "වෙනස්කම් ටික push කරන්න repo එකට",
];

const ability: string[] = [
  "Should I run the build?",
  "can you run tests?",
  "Can you run the build?",
  "Do I need to run tests?",
  "Should I audit this repository?",
  "Can you run a security audit?",
  "does the build pass on my repository?",
  "are you able to clone a repository and run tests",
  "is it possible to run the build?",
  "ඔයාට රෙපොසිටරියක් ක්ලෝන් කරලා ටෙස්ට් රන් කරන්න පුළුවන්ද?",
  "ටෙස්ට් රන් කරන්න පුළුවන්ද",
  "බිල්ඩ් එක රන් කරන්නද?",
];

const none: string[] = [
  "",
  "hello",
  "how do I run tests in jest?",
  "how to build a docker image",
  "what is a test suite",
  "explain how npm test works",
  "write a test for this function",
  "write a script to run the tests",
  "create a workflow that runs lint",
  "generate a GitHub Actions workflow to build the project",
  "I want to build an app that tracks workouts",
  "run a marathon every morning",
  "build a house with bricks",
  "the build looks great today",
  "what's the weather today",
  "summarize this repository",
  "read the README",
  "show me the package.json",
  "ටෙස්ට් එකක් ලියන්න",
  "ටෙස්ට් රන් කරන්නේ කොහොමද?",
  "රිපෝ එක ගැන කියන්න",
  "ආයුබෝවන්",
  // a pasted code snippet is not a repository task
  "මේ කෝඩ් එක රන් කරන්න",
  "please fix the failing tests",
  "I ran the tests yesterday and they passed",
  "my build is failing, why?",
  "what does git push do?",
  "how do I run npm audit?",
  "what does a repository security audit check?",
  "explain what git push --force means",
  "write a script that runs pytest",
  "push notifications are not showing on my phone",
  "the push to talk button is broken in my app css",
];

for (const message of run) {
  assert.equal(classifyCommandIntent(message), "run", `Expected "run": ${message}`);
  assert.equal(isCommandExecutionIntent(message), true);
}
for (const message of ability) {
  assert.equal(classifyCommandIntent(message), "ability", `Expected "ability": ${message}`);
  assert.equal(isCommandExecutionIntent(message), false, `An ability question must never start a job: ${message}`);
}
for (const message of none) {
  assert.equal(classifyCommandIntent(message), "none", `Expected "none": ${message}`);
  assert.equal(isCommandExecutionIntent(message), false);
}
assert.equal(classifyCommandIntent("x".repeat(5_000)), "none", "Oversized input is ignored");

console.log(`Command intent checks passed: ${run.length} run, ${ability.length} ability, ${none.length} none.`);
