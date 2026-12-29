import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync, rmSync } from "node:fs";
import { buildProjectPage, extractProjectFiles, isProject, zipFiles } from "../lib/appProject";
import { cleanProjectFiles, cleanProjectName, defaultProjectName, MAX_PROJECT_BYTES, projectFolder } from "../lib/studioProject";

const reply = [
  "```html index.html", '<!doctype html><html><head><link rel="stylesheet" href="./css/a.css"><script src="app.js" defer></script><script src="https://cdn.example/x.js"></script></head><body></body></html>', "```",
  "```css css/a.css", "body{color:red}", "```",
  "```javascript", "// app.js", 'document.body.textContent = "</script>";', "```",
  "```css ../evil.css", "x", "```",
  "```bash", "npm i", "```",
].join("\n");
const files = extractProjectFiles(reply);
assert.deepEqual(files.map((f) => f.path), ["index.html", "css/a.css", "app.js"]);
assert.equal(isProject(files), true);
assert.equal(isProject(files.slice(0, 1)), false);
const page = buildProjectPage(files);
assert.ok(page.includes("<style>\nbody{color:red}"));
assert.ok(page.includes('<script src="https://cdn.example/x.js"></script>'), "remote scripts stay as they are");
assert.ok(page.includes('textContent = "<\\/script>"'));
assert.ok(page.indexOf("textContent") > page.indexOf("<body>"), "deferred script runs after the body");

const zip = "/tmp/kyvorix-verify.zip";
writeFileSync(zip, zipFiles(files));
try {
  // Checked by an independent ZIP reader (names and CRCs), where one is installed.
  const out = execFileSync("python3", ["-I", "-c", "import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(','.join(z.namelist()))", zip]).toString().trim();
  assert.equal(out, "index.html,css/a.css,app.js");
} catch (error) {
  if ((error as { code?: string }).code !== "ENOENT") throw error;
}
rmSync(zip);
assert.equal(cleanProjectFiles([{ path: "../x", content: "" }]), null);
assert.equal(cleanProjectFiles([{ path: "a.js", content: "x".repeat(MAX_PROJECT_BYTES) }]), null);
assert.equal(cleanProjectFiles(files)?.length, 3);
assert.equal(cleanProjectName("  a \n b "), "a b");
assert.equal(defaultProjectName([{ path: "index.html", content: "<title>Todo</title>" }]), "Todo");
assert.equal(projectFolder("My Todo App!"), "apps/my-todo-app");
assert.equal(projectFolder("../.."), "apps/my-app");
assert.notEqual(projectFolder("මගේ කඩේ"), projectFolder("මගේ පාසල"));
assert.match(projectFolder("මගේ කඩේ"), /^apps\/my-app-[a-z0-9]+$/);
console.log("app project checks passed");
