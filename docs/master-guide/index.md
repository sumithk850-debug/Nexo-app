# KYVORIX Master Documentation Library (`docs/master-guide/`)

**Status:** `Implemented` (Documentation Foundation & On-Demand Progressive Loader)

> This modular library consolidates KYVORIX AI's capabilities, architecture, autonomous agent blueprint, permission model, recovery architecture, workflows, and verification strategy into 23 focused chapters so the model loads **only the exact slice it needs** with zero token waste.

## Progressive Loading Protocol

Never load the entire library in a single turn. Use `kyvorix_capability_guide`:

1. Read this map first with `sections: ["master_index"]`.
2. Inspect one chapter's table of contents with `{ master_doc: "09-error-recovery", headings_only: true }`.
3. Load only the target heading with `{ master_doc: "09-error-recovery", anchor: "4-stage-recovery-architecture" }`.
4. If a chapter or section exceeds the per-call token budget, read the remaining chunks across multiple tool calls using `offset: next_offset` whenever `has_more` is `true`.

Every response stays strictly inside the model's `maxResultChars` window (default chunk cap `5,500` chars, hard max `7,000` chars, split cleanly on paragraph/line boundaries).

## Status Legend

| Status | Meaning |
| --- | --- |
| `Implemented` | Live in the repository and backed by code/tests today. |
| `Partially Implemented` | Core foundation is live; documented extensions remain to be built. |
| `Planned` | Designed and approved as target architecture; not yet built. Never claim it is live. |
| `Deprecated` | Retired route or legacy pattern. Do not recommend or invoke. |
| `Reference` | Navigation map, API directory, workflow diagrams, or acceptance scenarios. |

## Chapter Map

| doc_id | Chapter | Status | Core Focus |
| --- | --- | --- | --- |
| `index` | Master Index & Navigation | `Implemented` | Map, status legend, progressive loading |
| `00-overview` | System Overview & Core 8 Systems | `Partially Implemented` | Vision, 8 core systems, $0/month hybrid rule |
| `01-architecture` | System Architecture | `Implemented` | Runtime layers, hybrid Supabase + Agent Engine |
| `02-ai-engine` | AI Engine & Model Modes | `Implemented` | Low/Medium/Light/Max, Craft profiles, confidentiality |
| `03-orchestration` | Agent Orchestration & AI SDK 7.1 Blueprint | `Partially Implemented` | Planning, steering, concurrency, deferred tools, sub-agents |
| `04-tools` | Tool Registry & Guarded Execution | `Implemented` | 30 catalogued tools, MCP allowlist, evidence guard |
| `05-skills` | Skills & Intelligent Skill Loader | `Implemented` | `SKILL.md`, Runbooks A–G, two-level lazy loading |
| `06-permissions` | Dynamic Permission Engine & Consent | `Partially Implemented` | 6-gate authorization & policy matrix |
| `07-subscription-tiers` | Subscription Tiers & Token Quotas | `Implemented` | Free/Pro/Ultra, 5h rolling Credits, Craft V5 |
| `08-command-execution` | Command Execution & Isolated Runner | `Implemented` | GitHub Actions runner, approvals, live browser |
| `09-error-recovery` | Error Handling & Autonomous Recovery Engine | `Partially Implemented` | 4-stage recovery, error classes, retry guard plan |
| `10-security` | Security, Confidentiality & Safety Guards | `Implemented` | Secret redaction, ephemeral tokens, SQL/SSRF guards |
| `11-integrations` | Integrations & MCP Ecosystem | `Implemented` | GitHub, Vercel, Supabase, Tavily, Wikipedia, Browser |
| `12-testing` | Testing System & Verification Lab | `Partially Implemented` | 78 verify scripts, CI gates, recovery lab plan |
| `13-deployment` | Deployment & Production Operations | `Implemented` | Vercel config, file tracing, crons, rollout |
| `14-missions` | Durable Background Missions | `Implemented` | Mission queue, lease fencing, task graphs |
| `15-checkpoints` | Long-Running Tasks, Checkpoints & Resume | `Partially Implemented` | P1–P8 breakdown, checkpoints, timeout resume |
| `16-storage` | Persistence, Storage & Self-Learning Design | `Partially Implemented` | Migrations, RLS, safe Self-Learning blueprint |
| `17-ui-activity` | Live Activity, Reconnection & UI Contracts | `Implemented` | Action engine, live events, cards, Context Bridge |
| `18-api-reference` | API Route Reference | `Reference` | Full domain-grouped API route directory |
| `19-workflows` | End-to-End Workflows | `Reference` | Mermaid sequence/flow charts |
| `20-testing-scenarios` | Test Scenarios & 8-Phase Roadmap | `Reference` | Acceptance matrix & implementation phases |
| `21-github-edit-supervision` | GitHub Edit Supervision & Patch Protocol | `Implemented` | Targeted SEARCH/REPLACE, server reconstruction, SHA & error codes |

## Master System Map

```mermaid
flowchart TD
  U["User Request"] --> M["Model Reasoning (Zero Keyword Guessing)"]
  M --> G["kyvorix_capability_guide (On-Demand + Paged)"]
  G --> S["SKILL.md / docs/master-guide/* / Live Status"]
  M --> P["6-Gate Permission & Quota Check"]
  P -->|Denied| D["Plain Explanation + Setup / Upgrade Card"]
  P -->|Allowed| E["Guarded Tool Executor (runGuardedNativeTool)"]
  E --> V["Evidence Verification (toolCallGuard)"]
  V -->|Verified| R["Report Real Result + Live Progress"]
  V -->|Failed| I["Error Classifier & Recovery Guidance"]
  I --> C["Checkpoint / Retry Decision / Safe Escalation"]
```
