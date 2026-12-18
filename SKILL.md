---
name: 9tc-team-chat
description: Use when a user wants a local-first team chat, needs to search chat history offline, wants a digest of unread messages and mentions, or wants an AI agent to propose reply drafts that a human approves before sending.
---

# 9TC — local-first team chat

9TC is a zero-dependency Node.js team chat. All history lives in one JSON
file on the user's machine. There is no account and no cloud service.

## Quick start

```sh
node src/cli.js demo --file team.json
node src/cli.js serve --file team.json        # studio at http://127.0.0.1:4173
node src/cli.js digest ada-lovelace --file team.json
node src/cli.js search deploy checklist --file team.json
```

## Agent access (MCP)

```sh
node src/cli.js mcp --file team.json
```

Tools: `list_channels`, `search_messages`, `digest`, `propose_draft`.
Agents can read and propose drafts only — there is deliberately no send
tool. A human approves or rejects every agent draft in the studio or with
`node src/cli.js approve <draftId>`.

## Limits to state plainly

- Single-machine, single-file storage; no sync between devices.
- No accounts or passwords: anyone who can reach the studio can post as
  anyone. Keep it on 127.0.0.1 or a trusted private network.
- No calls, screen sharing, or file uploads.
