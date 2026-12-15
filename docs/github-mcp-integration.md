# GitHub MCP integration

KYVORIX connects to GitHub's official remote MCP server through the MCP v2 TypeScript client.

## Runtime behavior

- Endpoint: https://api.githubcopilot.com/mcp/
- Discovery: dynamic tools/list discovery, cached for 60 seconds per user, selected repository, and credential fingerprint.
- Toolsets: X-MCP-Toolsets: all requests every toolset available to the connected GitHub identity and the remote server.
- Safety: X-MCP-Readonly: true is enforced by GitHub's server and excludes every write tool. X-MCP-Lockdown: true enables GitHub's additional untrusted-content filter; it is defense in depth, not an authorization boundary.
- Credentials: use the user's existing encrypted GitHub connection and short-lived credential resolver. Never persist or log the bearer token.
- Runtime: each discovery or tool call opens a short-lived Streamable HTTP session, applies a timeout and request cancellation, then terminates the MCP session and closes the client.
- Provider support: discovered JSON Schema is converted into KYVORIX's guarded tool schema and shared through the existing OpenRouter and Gemini adapters. Server-side validation and result verification remain authoritative.

## Write operations

GitHub MCP write tools are not exposed in this integration phase. Repository file edits continue through KYVORIX's proposal and explicit approval flow. Git commands, build, lint, tests, and approved pushes continue through the isolated GitHub Actions development runner. Do not bypass these existing gates.

## Resilience

If the remote MCP server is unavailable, discovery fails closed for MCP tools while the existing native GitHub tools remain available. Tool results are treated as untrusted external content, bounded and sanitized before being returned to the model. Tool availability depends on GitHub permissions, server policy, subscriptions, and the connected account.
