type NodeLike = {
  type?: string;
  value?: string;
  children?: NodeLike[];
  data?: {
    hName?: string;
    hProperties?: Record<string, unknown>;
  };
};

function isNodeLike(value: unknown): value is NodeLike {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

const CALLOUTS = {
  SUCCESS: { className: "kvx-callout-success", role: "status" },
  ERROR: { className: "kvx-callout-error", role: "alert" },
  WARNING: { className: "kvx-callout-warning", role: "note" },
  INFO: { className: "kvx-callout-info", role: "note" },
  AI: { className: "kvx-callout-ai", role: "note" },
} as const;

/**
 * Converts explicit Markdown blockquote markers into safe, styled semantic
 * containers. Ordinary blockquotes remain untouched.
 *
 * Syntax:
 * > [!SUCCESS] The operation completed.
 * > [!ERROR] The operation failed.
 * > [!WARNING] Check this before continuing.
 * > [!INFO] Additional context.
 * > [!AI] The assistant's own recommendation.
 */
export function remarkKyvorixCallouts() {
  return (tree: unknown) => {
    const visit = (node: unknown) => {
      if (!isNodeLike(node) || !Array.isArray(node.children)) return;

      if (node.type === "blockquote") {
        const paragraph = node.children.find((child) => child.type === "paragraph");
        const firstText = paragraph?.children?.find((child) => child.type === "text" && typeof child.value === "string");
        const match = firstText?.value?.match(/^\s*\[!(SUCCESS|ERROR|WARNING|INFO|AI)\]\s*/i);

        if (match && firstText) {
          const kind = match[1].toUpperCase() as keyof typeof CALLOUTS;
          const config = CALLOUTS[kind];
          const remainingText = (firstText.value ?? "").slice(match[0].length);
          firstText.value = remainingText;
          node.data = {
            ...node.data,
            hName: "div",
            hProperties: {
              ...node.data?.hProperties,
              className: ["kvx-callout", config.className],
              role: config.role,
              "aria-label": kind.toLowerCase(),
            },
          };
          if (!remainingText.trim() && paragraph?.children) {
            paragraph.children = paragraph.children.filter((child) => child !== firstText);
          }
        }
      }

      for (const child of node.children) visit(child);
    };

    visit(tree);
  };
}
