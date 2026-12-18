# AGENTS.md

- Zero dependencies, Node.js >= 18, CommonJS. Tests: `node --test`.
- `src/core.js` holds all chat logic; `src/cli.js`, `src/server.js` and
  `src/mcp.js` are thin wrappers. Add behaviour to the core first, with tests.
- The MCP server is read + propose only. Never add a tool that sends a
  message; agent drafts require human approval.
- Secrets are redacted before storage. Keep it that way.
- The web studio binds to 127.0.0.1 by default. There is no account system;
  do not present it as safe to expose to a network.
