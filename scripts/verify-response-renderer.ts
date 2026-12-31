import assert from "node:assert/strict";
import { remarkKyvorixCallouts } from "../lib/responseCallouts";

type TestNode = {
  type: string;
  value?: string;
  children?: TestNode[];
  data?: { hName?: string; hProperties?: Record<string, unknown> };
};

function transform(node: TestNode): TestNode {
  remarkKyvorixCallouts()(node);
  return node;
}

for (const kind of ["SUCCESS", "ERROR", "WARNING", "INFO"] as const) {
  const tree = transform({
    type: "root",
    children: [{
      type: "blockquote",
      children: [{ type: "paragraph", children: [{ type: "text", value: `[!${kind}] This is a ${kind.toLowerCase()} message.` }] }],
    }],
  });
  const callout = tree.children?.[0];
  const paragraph = callout?.children?.[0];
  const text = paragraph?.children?.[0]?.value;
  const expectedClass = `kvx-callout-${kind.toLowerCase()}`;

  assert.equal(callout?.data?.hName, "div", `${kind} should render as a semantic div`);
  assert.deepEqual(callout?.data?.hProperties?.className, ["kvx-callout", expectedClass]);
  assert.equal(text, `This is a ${kind.toLowerCase()} message.`, "marker should not leak into visible text");
}

const ordinary = transform({
  type: "root",
  children: [{ type: "blockquote", children: [{ type: "paragraph", children: [{ type: "text", value: "A normal quotation." }] }] }],
});
assert.equal(ordinary.children?.[0]?.data, undefined, "ordinary blockquotes must remain unchanged");

const nested = transform({
  type: "root",
  children: [{ type: "blockquote", children: [{ type: "paragraph", children: [{ type: "text", value: "[!SUCCESS] Nested content" }] }] }],
});
assert.equal(nested.children?.[0]?.data?.hProperties?.role, "status");

console.log("KYVORIX response renderer checks passed.");
