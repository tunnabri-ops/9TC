# Contributing

Thanks for helping. 9TC is intentionally small and dependency-free.

- Requires Node.js 18 or newer. There is nothing to install.
- Run the tests before and after your change: `node --test`
- Keep the core (`src/core.js`) pure and testable; the CLI, HTTP server and
  MCP server are thin wrappers around it.
- Agent-facing features must keep the human approval gate: agents may read
  and propose drafts, never send.
- Do not add runtime dependencies without a strong reason.
