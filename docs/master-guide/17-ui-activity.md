# 17 — Live Activity, Reconnection & UI Contracts

**Status:** `Implemented`

## Core Activity Modules

| Module | Role |
| --- | --- |
| `lib/actionEngine.ts` | Canonical action lifecycle (`phase`, `provider`, `operation`, `target`, `summary`) |
| `lib/liveToolEvents.ts` | Real-time tool event streaming & safe progress lines |
| `lib/progressStream.server.ts` & `lib/progressSteps.ts` | Clean task headlines & structured progress summaries |
| `lib/toolCallDisplay.ts` | Bounded action-event trimming (`trimActionEvents`) & UI formatting |
| `lib/agentTrace.ts` | Secret-safe trace metadata |

## User Experience Contracts

- **Honest Working/Ready State:** Mission Control headers settle cleanly when tasks finish or abort (`notRun` / `failed` / `succeeded`) — never sticking on `WORKING`.
- **Single Summary Box Clarity:** Progress narration remains readable on narrow mobile viewports without overflowing containers.
- **Interactive Clarification Cards:** Explicit ambiguous choices render structured cards; ordinary Markdown lists remain normal text (`scripts/verify-clarification-cards.ts`).
- **Inline Integration Connect Cards:** When a required service is disconnected, offer the connect card directly inside chat rather than a cryptic error.
- **Context Bridge (EN/SI):** Preserves bilingual technical clarity (exact code paths, tool names, and URLs while answering naturally in English or Sinhala).
- **Reconnection Safety:** Long streams support abort cleanup, checkpoint persistence, and DB-rehydrated mission timelines (`GET /api/missions/{id}`).
- **Speech & Voice:** Dictation (`scripts/verify-speech-dictation.ts`) and Live Voice (`Nexo Live`, 20 min/day, 60s/turn).
