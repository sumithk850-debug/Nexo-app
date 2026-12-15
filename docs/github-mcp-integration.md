# GitHub MCP integration

KYVORIX connects to GitHub's official remote MCP server through the MCP v2 TypeScript client.

## Runtime behavior

- Endpoint: https://api.githubcopilot.com/mcp/
- Discovery: dynamic tools/list discovery, cached for 60 seconds per user, selected repository, and credential fingerprint.
- Toolsets: X-MCP-Toolsets: all requests every toolset available to the connected GitHub identity and the remote server.
- Safety: read-only mode is not requested, so the connected identity's permitted write tools are discoverable. X-MCP-Lockdown: true remains enabled as defense in depth; it is not an authorization boundary. KYVORIX classifies known retrieval tools as read-only and fails closed by treating unknown MCP tools as writes.
- Credentials: use the user's existing encrypted GitHub connection and short-lived credential resolver. Never persist or log the bearer token.
- Runtime: each discovery or tool call opens a short-lived Streamable HTTP session, applies a timeout and request cancellation, then terminates the MCP session and closes the client.
- Provider support: discovered JSON Schema is converted into KYVORIX's guarded tool schema and shared through the existing OpenRouter and Gemini adapters. Server-side validation and result verification remain authoritative.

## Write operations

GitHub MCP write tools are exposed but cannot execute directly from a model call.

- KYVORIX allow-lists only the file, branch, issue, pull-request creation, and pull-request merge writes required for this workflow. Repository deletion, organization administration, secret management, and other unneeded write tools remain unavailable.
- Every allowed write first creates a short-lived, single-use approval record containing the exact tool name, repository, arguments, and an integrity hash.
- Only a clear yes in a later chat turn executes the stored arguments. A changed repository, expired/reused approval, schema mismatch, or integrity mismatch fails closed.
- File creation, updates, deletion, and push_files operations must target an explicit feature branch; direct writes to main/master are blocked.
- Issue creation and PR operations require the same explicit chat approval.
- PR merge additionally requires GitHub to confirm the PR is open, non-draft, mergeable, and all returned check runs/statuses are successful; the verified head SHA is passed as expectedHeadSha to prevent merging a changed head. GitHub branch protection remains authoritative.
- Only one write can be proposed in a tool round. Writes never run concurrently with other proposed mutations.
- Apply migrations/025_github_mcp_write_approvals.sql before enabling this in production.
- Git commands, build, lint, tests, and isolated runner pushes continue through the existing development runner and its approval gate.

## Resilience

If the remote MCP server is unavailable, discovery fails closed for MCP tools while the existing native GitHub tools remain available. Tool results are treated as untrusted external content, bounded and sanitized before being returned to the model. Tool availability depends on GitHub permissions, server policy, subscriptions, and the connected account.
