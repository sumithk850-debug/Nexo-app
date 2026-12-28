# KYVORIX AI Studio — architecture and plan

Goal: build, preview, test and publish small apps from chat, on a phone, at no infrastructure cost.
Rule: extend what exists (chat, tool loop, runner, Supabase, Vercel tools); do not build parallel systems.

## Pieces

| Need | Uses | Cost / limit |
| --- | --- | --- |
| Writing code | existing chat modes | existing model quotas |
| Live preview | sandboxed frame in the user's browser | free; single HTML file, no server |
| Errors and auto-fix | preview error bridge, then a follow-up chat turn | free |
| Browser testing, screenshots | existing GitHub Actions browser runner | the user's Actions minutes |
| Saving projects | Supabase (new tables only when phase 3 starts) | free tier limits |
| Publishing | GitHub export, then existing Vercel tools, with approval | Vercel Hobby is non-commercial |
| Server-side runtime | decide in phase 4 (Northflank or other) | see below |

## Why no cloud runtime yet

Northflank's free Sandbox allows 2 services, so it cannot give each user a separate runtime, and it is
described as not for production. It can host one shared worker later. Check its current terms before using it.

## Phases

1. **Preview (done in this change):** Preview button on a full HTML page, restart, errors, one-tap fix.
2. **Multi-file projects (done):** files of one reply run together, listed on a card, ZIP download.
3. **Testing (done, in the browser):** Test button runs phone and desktop widths, taps buttons, collects errors and
   layout problems, shows console output, and sends them back with one tap. Screenshot and vision review through
   the runner is still to do.
4. **Persistence and publishing (done):** saved projects with versions (migration 028), and a GitHub pull request in
   `apps/<name>/` through the existing chat approval. A repository that is linked to Vercel then deploys it.
   Direct Vercel deployment without GitHub is not built: it needs a real Vercel account to verify.

Still open: screenshot and vision review through the runner, and longer unattended build jobs.

## Safety

The preview frame has no same-origin access, so app code cannot read KYVORIX cookies, storage or tokens.
Only the frame's own error messages are accepted, and nothing is sent to the model until the user taps Fix.
Deploys, pushes and database writes keep their chat approval.

## Open question

Does KYVORIX charge users, or plan to? It decides which preview runtime and hosting plans may be used.
