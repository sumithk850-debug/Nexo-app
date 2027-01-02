# 04 — Tool Registry & Guarded Execution

**Status:** `Implemented`

## Allowlist Policy (Fail-Closed)

Source of truth: `lib/toolCatalog.ts`.
Only tools registered in `TOOL_CATALOG` — plus validated dynamic MCP prefixes (`github_mcp_*` and remote MCP allowlisted names) — may ever be offered to a model. `selectRelevantTools` preserves the full safe catalog so the model selects tools semantically without blind spots.

## Catalogued Native Tools (30 Tools)

| Tool | Domain | Risk | Connection | Timeout | Group | Idempotent | Evidence Fields |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `kyvorix_task_plan` | capability | `read_only` | none | 5s | read | yes | `items` |
| `kyvorix_daily_news` | capability | `read_only` | none | 20s | read | yes | `edition` |
| `kyvorix_capability_guide` | capability | `read_only` | none | 10s | read | yes | `sections` |
| `web_fetch_url` | web | `read_only` | none | 20s | read | yes | `url`, `content` |
| `tavily_web_research` | web | `read_only` | tavily | 25s | read | yes | `query`, `sources` |
| `tavily_search_images` | web | `read_only` | tavily | 20s | read | yes | `query`, `images` |
| `wikipedia_search` | wikipedia | `read_only` | wikipedia | 15s | read | yes | `results` |
| `github_search_repositories` | github | `read_only` | none | 15s | read | yes | `query`, `repositories` |
| `github_public_repo` | github | `read_only` | none | 20s | read | yes | `repository`, `kind` |
| `github_list_files` | github | `read_only` | github | 20s | read | yes | `repository`, `files` |
| `github_read_file` | github | `read_only` | github | 20s | read | yes | `repository`, `path`, `content` |
| `github_read_files` | github | `read_only` | github | 30s | read | yes | `repository`, `files` |
| `supabase_list_projects` | supabase | `read_only` | supabase | 15s | read | yes | `projects` |
| `supabase_list_tables` | supabase | `read_only` | supabase | 15s | read | yes | `project`, `tables` |
| `supabase_describe_table` | supabase | `read_only` | supabase | 15s | read | yes | `project`, `table`, `columns` |
| `supabase_read_rows` | supabase | `read_only` | supabase | 15s | read | yes | `project`, `table`, `rows` |
| `supabase_list_policies` | supabase | `read_only` | supabase | 20s | read | yes | `project`, `policies` |
| `supabase_get_advisors` | supabase | `read_only` | supabase | 20s | read | yes | `project`, `findings` |
| `supabase_list_edge_functions` | supabase | `read_only` | supabase | 20s | read | yes | `project`, `functions` |
| `supabase_mcp_status` | supabase | `read_only` | supabase | 20s | read | yes | `state` |
| `vercel_list_projects` | vercel | `read_only` | vercel | 15s | read | yes | `projects` |
| `vercel_list_deployments` | vercel | `read_only` | vercel | 15s | read | yes | `project`, `deployments` |
| `vercel_get_deployment` | vercel | `read_only` | vercel | 20s | read | yes | `project`, `deployment` |
| `vercel_get_build_logs` | vercel | `read_only` | vercel | 20s | read | yes | `project`, `lines` |
| `vercel_list_domains` | vercel | `read_only` | vercel | 20s | read | yes | `project`, `domains` |
| `vercel_list_env_names` | vercel | `read_only` | vercel | 20s | read | yes | `project`, `variables` |
| `vercel_mcp_status` | vercel | `read_only` | vercel | 20s | read | yes | `state` |
| `kyvorix_run_development_tasks` | command | `approval_required` | github | 60s | command | no | `job` |
| `kyvorix_view_screenshot` | command | `read_only` | github | 45s | command | yes | `job`, `views` |
| `kyvorix_get_development_task_status` | command | `read_only` | github | 60s | command | yes | `job`, `steps` |

Note: `lib/toolCatalog.ts` registers 30 explicit keys plus dynamic `github_mcp_*` and remote MCP allowlisted entries (verify exact count in `scripts/verify-skill-manifest.ts`).

## Guarded Execution Pipeline

Every native tool call runs through `runGuardedNativeTool`:
1. **Allowlist & Schema Validation:** `validateToolCall` rejects unknown tools or invalid arguments.
2. **Execution Policy:** `getToolExecutionPolicy` (`lib/toolDocumentation.ts`) enforces integration access, risk, and approval mode.
3. **Timeout & Cancellation:** Abort signals stop stalled calls cleanly before route timeouts.
4. **Sanitization & Secret Redaction:** `sanitizeToolResult` (`lib/toolResultSanitizer.ts`) scrubs secrets and defuses prompt-framing markers before results re-enter model context.
5. **Result Sizing:** `capResult` bounds payload size (`maxResultChars` per model); chunked readers (`github_read_file`, `kyvorix_capability_guide`) reserve wrapper headroom so chunks are never cut mid-stream.
6. **Evidence Verification:** `verifyToolResult` (`lib/toolCallGuard.ts`) checks required fields and classifies completeness as `complete`, `partial`, `failed`, or `unknown`.
