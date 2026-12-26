import assert from "node:assert/strict";
import { applyImageVerdicts, parseImageVerdicts } from "../lib/imageVerdicts";
import { collectMedia, displayUrl, fitResearchResult, hasMedia, isVideoPage } from "../lib/researchMedia";

assert.equal(displayUrl("http://a.com/x.jpg"), null);
assert.equal(displayUrl("https://127.0.0.1/x.jpg"), null);
assert.equal(displayUrl("https://localhost/x.jpg"), null);
assert.equal(displayUrl("https://10.0.0.1/x.jpg"), null);
assert.equal(displayUrl("https://u:p@a.com/x.jpg"), null);
assert.equal(displayUrl("https://a.com/logo.svg"), null);
assert.equal(displayUrl("javascript:alert(1)"), null);
assert.equal(displayUrl("https://a.com/x (1).jpg"), "https://a.com/x%20%281%29.jpg");

assert.equal(isVideoPage("https://www.youtube.com/watch?v=abc"), true);
assert.equal(isVideoPage("https://youtube.com/@channel"), false);
assert.equal(isVideoPage("https://vimeo.com/123"), true);

const media = collectMedia({
  images: ["https://g.com/1.jpg", { url: "https://a.com/a.jpg", description: "dup" }],
  results: [
    { url: "https://a.com/page", images: [{ url: "https://a.com/a.jpg", description: "A  car" }, "https://a.com/b.jpg", "https://a.com/c.jpg"] },
    { url: "https://www.youtube.com/watch?v=abc", title: "Clip", images: ["https://img.com/t.jpg"] },
  ],
});
assert.deepEqual(media.images.map((i) => i.url), ["https://a.com/a.jpg", "https://a.com/b.jpg", "https://g.com/1.jpg"]);
assert.equal(media.images[0].sourceUrl, "https://a.com/page");
assert.equal(media.images[0].description, "A car");
assert.deepEqual(media.videos, [{ url: "https://www.youtube.com/watch?v=abc", title: "Clip", thumbnailUrl: "https://img.com/t.jpg" }]);
assert.equal(hasMedia(media), true);
assert.equal(hasMedia({ images: [], videos: [] }), false);

const big = { ok: true, sources: Array.from({ length: 5 }, (_, i) => ({ url: "https://a.com/" + i, pageContent: "x".repeat(4_500), searchContext: "y".repeat(900) })), images: media.images };
const fitted = fitResearchResult(big, 9_000);
assert.ok(JSON.stringify(fitted).length <= 9_000);
assert.ok(fitted.sources.length >= 3, "sources are shortened before they are dropped");
assert.equal(fitted.images.length, 3);
assert.equal(big.sources[0].pageContent.length, 4_500, "input is not changed");
console.log("research media tests passed");

const verdicts = parseImageVerdicts('```json\n[{"n":1,"relevant":false,"shows":"a logo"},{"n":2,"relevant":true,"shows":"a red car"},{"n":9,"relevant":false}]\n```', [1, 2]);
assert.equal(verdicts.size, 2);
const checked = applyImageVerdicts(media.images, verdicts);
assert.deepEqual(checked.map((i) => i.url), ["https://a.com/b.jpg", "https://g.com/1.jpg"]);
assert.equal(checked[0].description, "Seen: a red car");
assert.equal(applyImageVerdicts(media.images, parseImageVerdicts("nonsense", [1])).length, 3);
console.log("image verdict tests passed");
