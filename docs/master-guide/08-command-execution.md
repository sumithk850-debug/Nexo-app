# 08 — Command Execution & Isolated Runner

**Status:** `Implemented`

## Overview

KYVORIX executes builds, audits, tests, installs, lints, screenshots, custom commands, git pushes, and live browser tasks inside an **isolated ephemeral GitHub Actions runner** — never on the Vercel web server.

Prerequisites:
1. Signed-in user.
2. GitHub connected (OAuth / App).
3. `Settings -> Environment Access` toggled **ON**.

## Supported Task IDs (`kyvorix_run_development_tasks`)

| Task | Side Effects | Approval Required |
| --- | --- | --- |
| `clone`, `audit`, `inspect`, `git-status`, `diff-check` | Read-only inside runner | No |
| `install`, `build`, `lint`, `test` | Ephemeral runner workspace | No |
| `screenshot` | Starts app & captures mobile + desktop views (needs `clone` + `install`) | No |
| `browse` | Live browser on public URL (`browse_goal`, `browse_url`); never types passwords/cards | Approval before form submit/changes |
| `command` | Custom shell command | **Explicit user approval (`approval_id`)** |
| `push` | Git push to `push_branch` (must be last task) | **Explicit user approval (`approval_id`)** |

## Queue-and-Poll Integrity Rule

- `kyvorix_run_development_tasks` returning `queued` or `running` is **NOT** a final result.
- The model **must** call `kyvorix_get_development_task_status` with the returned `job_id` and `wait_seconds` until finished.
- `kyvorix_view_screenshot` lets the model inspect captured desktop/mobile screenshots stored with bounded caps and owner-only serving.
- Callback payloads authenticate with HMAC tokens (`app/api/command-execution/callback/route.ts`) and scrub secrets.
- Turn-scoped idempotency prevents accidental duplicate runner dispatches when starting a second task after the first completes.

## Key Modules

- `lib/commandExecutionPolicy.ts` — task normalization, command policy, approval gating.
- `lib/commandCapability.server.ts` — real-time runner readiness snapshot (`command_runner_status`).
- `lib/commandApprovalStore.server.ts` — persistent approval records.
- `lib/commandReport.server.ts` — structured runner summary & task-boundary reporting.
- `lib/commandImages.server.ts` & `lib/screenshotVision.server.ts` — bounded screenshot storage & vision inspection.
