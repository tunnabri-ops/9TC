# 9TC — a fast, local-first team chat in one folder

Team chat without the account, the cloud, or the heavyweight client. 9TC
keeps your whole workspace — channels, threads, drafts, scheduled messages —
in **one JSON file on your machine**, serves a small web studio on
`127.0.0.1`, and gives AI agents read access plus the ability to *propose*
replies that a human approves before anything is sent.

Zero dependencies. Node.js 18+. Nothing to install.

Inspired by [danieldaeschle/rusty-teams](https://github.com/danieldaeschle/rusty-teams)
— the idea of a fast, local-first chat client with offline history and an
agent that drafts but never sends. 9TC is an original implementation and is
not a Microsoft Teams client; it does not connect to Teams or any other
service.

## Quick start

```sh
git clone https://github.com/tunnabri-ops/9TC.git
cd 9TC
node src/cli.js demo --file team.json     # sample workspace
node src/cli.js serve --file team.json    # studio at http://127.0.0.1:4173
```

Or start empty:

```sh
node src/cli.js init --name "My Team" --file team.json
node src/cli.js user add "Ada Lovelace" --role admin --file team.json
node src/cli.js send general ada-lovelace "Hello team" --file team.json
```

## What it does

- **Channels** — public or private (member-only), with topics.
- **Messages** — threads, `@handle` mentions, reactions, pins, saved
  messages, edit/delete (author, or admin for delete), unread counts and
  read markers.
- **Drafts with an approval gate** — save your own drafts, or let an agent
  propose one. Nothing agent-written is ever sent until a human approves it
  in the studio or with `approve <draftId>`.
- **Scheduled messages** — queue a message for a future time; the studio
  sends due messages automatically, or run `due` yourself.
- **Offline search** — ranked full-text search over local history, with
  matched terms shown. Private channels stay hidden from non-members.
- **Digest** — per person: unread by channel, mentions, unanswered
  questions, pins, pending drafts and scheduled messages.
- **Markdown export** — the whole workspace or one channel.
- **Secret redaction** — API keys and `password:`/`token:` values are
  redacted before a message is stored.
- **Web studio** — channels, live updates over Server-Sent Events, search,
  draft approval, reactions and pins. Binds to `127.0.0.1` only.
- **MCP server** — `list_channels`, `search_messages`, `digest` and
  `propose_draft` for coding agents. There is deliberately **no send tool**.

## CLI

```sh
node src/cli.js channels --file team.json
node src/cli.js list general --file team.json
node src/cli.js search deploy checklist --user ada-lovelace --file team.json
node src/cli.js draft general ada-lovelace "Announcement…" --agent --file team.json
node src/cli.js drafts --file team.json
node src/cli.js approve d12 --file team.json
node src/cli.js schedule general ada-lovelace 2026-12-19T09:00:00+06:00 "Standup in 5" --file team.json
node src/cli.js digest grace-hopper --file team.json
node src/cli.js export releases --file team.json
node src/cli.js mcp --file team.json
```

Run `node src/cli.js help` for the full list.

## MCP setup

Point any MCP client at:

```json
{
  "mcpServers": {
    "9tc": {
      "command": "node",
      "args": ["/path/to/9TC/src/cli.js", "mcp", "--file", "/path/to/team.json"]
    }
  }
}
```

## How it works

`src/core.js` holds all chat logic as plain functions over a JSON state
object. The CLI, the HTTP server (`src/server.js`) and the MCP server
(`src/mcp.js`) are thin wrappers. State is written atomically (temp file +
rename), so a crash mid-save cannot corrupt your history.

## Honest limits

- **Single machine, single file.** No sync between devices, no federation.
- **No accounts or passwords.** Anyone who can reach the studio can post as
  anyone in the workspace. Keep it on `127.0.0.1` or a trusted private
  network; do not expose it to the internet.
- **No calls, screen sharing, or file uploads.** Text chat only.
- **Search is keyword ranking**, not semantic search.
- The studio is API-tested; it has not been visually tested in a real
  browser by the author.

## Tests

```sh
node --test
```

## License

MIT — see [LICENSE](LICENSE).
