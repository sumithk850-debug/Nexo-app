# 21 — GitHub Edit Supervision & Targeted Patch Protocol

**Status:** `Implemented`

> Core rule: **The AI model never needs to rewrite a large existing file to change a few lines.** Send minimal, unambiguous targeted edits; the KYVORIX server fetches the latest GitHub snapshot, verifies the path and SHA, reconstructs the complete file, validates all 7 stages, and generates the exact unified diff before requesting approval.

## File Discovery & Exact Path Verification

1. Inspect the repository tree first with `github_list_files` — never guess or invent file paths.
2. When a proposed edit targets a missing path, `lib/githubChangeVerifier.server.ts` returns `PATH_NOT_FOUND` with up to 3 `suggestedPaths` from the real tree.
3. Creating a file that already exists returns `PATH_ALREADY_EXISTS`; switch to `editing` mode with a targeted edit instead.

## Chunked Reading Before Editing

1. Read every target file with `github_read_file` or `github_read_files` before proposing any edit.
2. For large files, page through using `offset` until you have copied the **exact lines verbatim** for every anchor you plan to change.
3. Record the file's exact indentation and surrounding 2–4 context lines so each `SEARCH` anchor matches exactly one location.

## Editing Strategy Priority

| Priority | Format | When to Use | Server Reconstruction |
| --- | --- | --- | --- |
| 1 (Preferred) | ```` ```edit:path/to/file.ext ```` (`<<<<<<< SEARCH` / `=======` / `>>>>>>> REPLACE`) | Editing **any** existing file (small or large) | `lib/githubEditGuard.ts` applies exact unique anchors -> full file + auto unified diff |
| 2 | ```` ```diff:path/to/file.ext ```` (complete unified diff with `---`, `+++`, `@@`) | When a verified complete unified diff is already available | `lib/fileEditEngine.ts` applies & validates hunks -> full file |
| 3 | ```` ```language:path/to/file.ext ```` (full content) | **Creating** a brand-new file, or replacing a tiny file completely | `lib/fileEditEngine.ts` validates syntax, integrity & truncation |

### Targeted Edit Example

````markdown
[EDITING FILE] src/utils/format.ts
```edit:src/utils/format.ts
<<<<<<< SEARCH
export function formatTotal(amount: number): string {
  return `$${amount.toFixed(2)}`;
}
=======
export function formatTotal(amount: number): string {
  if (!Number.isFinite(amount)) return "$0.00";
  return `$${amount.toFixed(2)}`;
}
>>>>>>> REPLACE
```
````

Rules:
- Never emit ellipsis placeholders (`...existing code...`, `// rest of file`).
- Never mix `edits`, `rawEditBlock`, `rawDiff`, and `content` for the same file (`MIXED_EDIT_INPUTS`).
- For deleting a block with an empty `REPLACE`, keep exact surrounding anchors and confirm the deletion is intentional.

## Server-Side Reconstruction & 7-Stage Validation

Every proposal passes through `lib/githubChangeVerifier.server.ts` -> `lib/githubEditGuard.ts` -> `lib/fileEditEngine.ts`:

1. **Path safety & existence:** blocks traversal, missing edit targets, and duplicate creates.
2. **Blob SHA freshness:** rejects edits if `expectedBlobSha` no longer matches GitHub (`SHA_CONFLICT`).
3. **Reconstruction:** applies targeted `SEARCH/REPLACE` blocks (exact match first, trailing-whitespace-insensitive fallback) or unified diffs against the exact GitHub blob bytes.
4. **Syntax validation:** parses JS/TS/TSX/JSON/HTML/CSS/Python balance & AST checks.
5. **Integrity & truncation guard:** blocks accidental symbol loss, large unapproved deletions, and ellipsis placeholders.
6. **Diff generation:** produces the authoritative unified diff from normalized original and updated content.
7. **Round-trip proof:** re-applies the generated diff to confirm byte-for-byte reproduction of the reconstructed file.

Only the **single verified full file** is persisted in `github_write_proposals` — original edit blocks or patches are never forwarded as a second code path to `/api/github/commit`.

## Error Code Recovery Matrix

| Code | Meaning | Safe Recovery |
| --- | --- | --- |
| `PATH_NOT_FOUND` | Target file does not exist | Check `suggestedPaths` or re-run `github_list_files` |
| `PATH_ALREADY_EXISTS` | Create target already exists | Switch to `editing` with `edit:path` |
| `SHA_CONFLICT` | File changed on GitHub since read | Re-read latest file and rebase the targeted edit |
| `AMBIGUOUS_ANCHOR` | `SEARCH` matched > 1 location | Add 2–4 unique surrounding context lines (or `occurrence`) |
| `STALE_ANCHOR` | `SEARCH` not found in latest file | Re-read around the suggested `line` and copy exact lines |
| `MALFORMED_EDIT_BLOCK` | Missing `<<<<<<< SEARCH` / `=======` / `>>>>>>> REPLACE` | Fix block markers and resubmit only that file |
| `HUNK_MISMATCH` / `PATCH_RECONSTRUCTION_FAILED` | Unified diff line numbers/context drifted | Switch to `edit:path` `SEARCH/REPLACE` block |
| `SYNTAX_ERROR` | Reconstructed file fails syntax parse | Fix the syntax defect in the targeted edit |
| `TRUNCATION_DETECTED` | Placeholder/ellipsis found | Use targeted `edit:path` instead of rewriting the whole file |
| `EMPTY_NOOP_EDIT` | Edit changed zero lines | Remove redundant edit or supply actual update |
| `OVERSIZED_EDIT` | Payload > 5 MB or large rewrite warning | Split into smaller targeted `SEARCH/REPLACE` blocks |
| `MIXED_EDIT_INPUTS` | Multiple edit representations sent together | Send exactly one format per file |

## Multi-File Proposals & Approval Flow

- Proposals support up to **50 files** atomically against one verified `baseCommitSha` / `baseTreeSha`.
- If one file fails validation, `validationFailures` pinpoints **that exact file, code, line, and hint** — fix only the failing file and keep verified files intact.
- Always include the required `### AI Diff Review` section (`Correctness:`, `Security:`, `Regression:`, `Tests:`).
- Pushes always target an **isolated feature branch** (`kyvorix/...`) and require explicit `"Yes, push"` approval in chat; merging PRs requires separate approval.
