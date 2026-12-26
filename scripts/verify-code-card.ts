import assert from "node:assert/strict";
import { codeFileName, isFileCard } from "../lib/codeCard";

assert.equal(isFileCard(15), false);
assert.equal(isFileCard(16), true);
assert.equal(codeFileName("const a = 1;", "ts"), "code.ts");
assert.equal(codeFileName("// lib/foo.ts\nx", "ts"), "lib/foo.ts");
assert.equal(codeFileName("# filename: app.py\nx", "python"), "app.py");
assert.equal(codeFileName("<!-- index.html -->\nx", "html"), "index.html");
assert.equal(codeFileName("x", "tsx", "title=\"app/page.tsx\""), "app/page.tsx");
assert.equal(codeFileName("// this explains the code\nx", "js"), "code.js");
assert.equal(codeFileName("x", ""), "code.txt");
console.log("code card tests passed");
