// KYVORIX AI — formatting helper for the connected repository's file tree. Pure and dependency-free so it
// can be verified directly; the network reads live in githubContext.server.ts. Which files to read, and
// whether a message concerns the repository at all, is the model's decision (via tools), not a keyword rule.

export const MAX_TREE_PATHS_SHOWN = 300;

export function summarizeTree(treePaths: string[]): string {
  if (treePaths.length <= MAX_TREE_PATHS_SHOWN) return treePaths.join("\n");
  // Very large repository: show the top-level layout with counts, then the first paths.
  const counts = new Map<string, number>();
  for (const path of treePaths) {
    const top = path.includes("/") ? `${path.split("/")[0]}/` : "(root files)";
    counts.set(top, (counts.get(top) ?? 0) + 1);
  }
  const layout = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => `${name} — ${count} files`).join("\n");
  return `TOP-LEVEL LAYOUT:\n${layout}\n\nFIRST ${MAX_TREE_PATHS_SHOWN} PATHS:\n${treePaths.slice(0, MAX_TREE_PATHS_SHOWN).join("\n")}\n... [${treePaths.length - MAX_TREE_PATHS_SHOWN} more files not shown]`;
}

