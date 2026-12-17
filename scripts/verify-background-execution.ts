import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseProgressSnapshot, prepareProgressForStorage } from "../lib/progressSteps";

const runningSnapshot = parseProgressSnapshot({
  lang: "si",
  steps: [],
  backgroundStatus: "running",
});
assert.equal(runningSnapshot?.backgroundStatus, "running");

const storedRunning = prepareProgressForStorage({
  lang: "en",
  steps: [],
  backgroundStatus: "running",
});
assert.equal(storedRunning?.backgroundStatus, "running");

const storedCompleted = prepareProgressForStorage({
  lang: "en",
  steps: [],
  backgroundStatus: "completed",
});
assert.equal(storedCompleted?.backgroundStatus, "completed");

const invalidStatus = parseProgressSnapshot({
  lang: "en",
  steps: [],
  backgroundStatus: "bogus",
});
assert.equal(invalidStatus?.backgroundStatus, undefined);

const chatRoute = readFileSync("app/api/chat/route.ts", "utf8");
assert.match(chatRoute, /import\s*\{\s*after,\s*NextRequest\s*\}\s*from\s*"next\/server"/);
assert.match(chatRoute, /BACKGROUND_RESUME_HEADER/);
assert.match(chatRoute, /ensureBackgroundAssistantMessage/);
assert.match(chatRoute, /flushBackgroundAssistantMessage/);
assert.match(chatRoute, /dispatchBackgroundChatResume/);
assert.match(chatRoute, /isBackgroundAssistantStopped/);
assert.match(chatRoute, /browserDetached\s*=\s*true/);

const page = readFileSync("app/page.tsx", "utf8");
assert.match(page, /pollBackgroundReply/);
assert.match(page, /backgroundStatus:\s*"running"/);
assert.match(page, /backgroundStatus:\s*"stopped"/);
assert.match(page, /persistAssistantContent\([^)]*"completed"\)/);

const bgServer = readFileSync("lib/backgroundChat.server.ts", "utf8");
assert.match(bgServer, /signBackgroundResumeToken/);
assert.match(bgServer, /verifyBackgroundResumeToken/);
assert.match(bgServer, /timingSafeEqual/);

console.log("Background execution & browser-close survival checks passed.");
