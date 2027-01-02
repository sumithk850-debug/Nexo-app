# 19 — End-to-End Workflows

**Status:** `Reference`

## 1. Progressive Capability Guide & Paged Reading

```mermaid
flowchart TD
  Q["User Question Needs Exact Fact"] --> I["Call kyvorix_capability_guide: master_index"]
  I --> T["Call kyvorix_capability_guide: master_doc + headings_only=true"]
  T --> A["Call kyvorix_capability_guide: master_doc + anchor"]
  A --> H{"has_more == true?"}
  H -->|Yes| N["Call again with offset=next_offset"]
  N --> H
  H -->|No| ANS["Use Exact Verified Facts (Zero Token Waste)"]
```

## 2. Safe GitHub Audit & Approval-Gated Fix

```mermaid
flowchart TD
  R["User Asks to Audit / Fix Repo"] --> L["Check live_status via kyvorix_capability_guide"]
  L -->|Disconnected| C["Show GitHub Connect Card"]
  L -->|Connected| F["github_list_files / github_read_file(s)"]
  F --> K["Propose Minimal Patch (github_write_proposals)"]
  K --> OK{"Explicit User Approval?"}
  OK -->|No| WAIT["Wait — Never Mutate Without Approval"]
  OK -->|Yes| CM["Commit Proposal & Verify Result"]
```

## 3. Production / Vercel Failure Debugging

1. Check `live_status` and read `runbook_A` if needed.
2. Call `vercel_list_projects` -> `vercel_list_deployments` -> `vercel_get_deployment` / `vercel_get_build_logs`.
3. Cross-check failing file/line with `github_read_file` (or reproduce in runner via `kyvorix_run_development_tasks` if Environment Access is ON).
4. Explain exact root cause from verified logs — never guess.
5. Propose fix and request approval before any commit or production promotion.

## 4. Long-Running Task Checkpoint & Error Recovery

```mermaid
flowchart TD
  S["Task Graph P1..P8"] --> RUN["Execute Next Ready Step"]
  RUN --> OK{"Verified Evidence?"}
  OK -->|Yes| CP["Save Idempotent Checkpoint"]
  CP --> MORE{"More Steps?"}
  MORE -->|Yes| RUN
  MORE -->|No| DONE["Report Complete Verified Summary"]
  OK -->|No| ERR["Classify Error (toolErrorClass)"]
  ERR -->|401/403| RE["Ask Reconnect / Broader Scope"]
  ERR -->|429| PAUSE["Pause: waiting_for_quota"]
  ERR -->|Transient + Idempotent| RT["Safe Retry (Bounded) -> Re-verify"]
  ERR -->|Non-Idempotent / Fatal| ESC["Escalate Honestly From Checkpoint"]
```
