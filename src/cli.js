#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const core = require('./core');
const { createServer } = require('./server');
const { runMcp } = require('./mcp');

const HELP = `9TC — a fast, local-first team chat in one folder. No account, no cloud.

Usage: node src/cli.js <command> [options]   (data file: --file team.json, default ./9tc.json)

  init [--name "My Team"]        create a workspace with a #general channel
  demo                           create a demo workspace with sample people and messages
  user add <name> [--role admin] add a person
  channel add <name> [--topic t] [--private --members a,b]
  channels                       list channels
  send <channel> <user> <text…>  post a message (@handle mentions work)
  list <channel>                 show recent messages
  search <words…> [--user u]     ranked offline search
  draft <channel> <user> <text…> save a draft (add --agent for agent proposals)
  drafts                         list pending drafts
  approve <draftId>              send a pending draft
  reject <draftId>               discard a pending draft
  schedule <channel> <user> <ISO time> <text…>
  due                            send every scheduled message that is due
  digest <user>                  unread, mentions, unanswered questions, pins
  stats                          workspace totals
  export [channel]               Markdown export to stdout
  serve [--port 4173]            web studio on 127.0.0.1
  mcp                            MCP stdio server (read + propose drafts, never sends)
`;
function parseArgs(argv) {
  const opts = {}; const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (['private', 'agent', 'help'].includes(key)) opts[key] = true;
      else opts[key] = argv[++i];
    } else pos.push(a);
  }
  return { opts, pos };
}
function main(argv = process.argv.slice(2)) {
  const { opts, pos } = parseArgs(argv);
  const [cmd, ...rest] = pos;
  const file = opts.file || '9tc.json';
  if (!cmd || cmd === 'help' || opts.help) { process.stdout.write(HELP); return; }
  if (cmd === 'init' || cmd === 'demo') {
    if (fs.existsSync(file) && !opts.force) throw new Error(`${file} already exists (use --force to overwrite)`);
    const state = cmd === 'demo' ? core.demoWorkspace() : core.createWorkspace(opts.name || 'Team');
    core.saveState(file, state);
    console.log(`${cmd === 'demo' ? 'Demo workspace' : 'Workspace'} written to ${file}`);
    return;
  }
  const state = core.loadState(file);
  const save = () => core.saveState(file, state);
  const json = (x) => console.log(JSON.stringify(x, null, 2));
  switch (cmd) {
    case 'user':
      if (rest[0] !== 'add') throw new Error('usage: user add <name>');
      json(core.addUser(state, { name: rest.slice(1).join(' '), role: opts.role || 'member' })); save(); break;
    case 'channel':
      if (rest[0] !== 'add') throw new Error('usage: channel add <name>');
      json(core.addChannel(state, { name: rest[1], topic: opts.topic || '', private: !!opts.private,
        members: opts.members ? opts.members.split(',') : [] })); save(); break;
    case 'channels': json(core.stats(state).byChannel); break;
    case 'send': json(core.postMessage(state, { channel: rest[0], author: rest[1], body: rest.slice(2).join(' ') })); save(); break;
    case 'list': {
      for (const m of core.listMessages(state, rest[0], { includeThreads: true })) {
        const author = state.users.find(u => u.id === m.authorId)?.handle || m.authorId;
        console.log(`${m.createdAt} @${author}${m.pinned ? ' 📌' : ''}: ${m.deleted ? '(deleted)' : m.body}`);
      } break;
    }
    case 'search': json(core.searchMessages(state, rest.join(' '), { user: opts.user || null })); break;
    case 'draft':
      json(core.addDraft(state, { channel: rest[0], author: rest[1], body: rest.slice(2).join(' '),
        source: opts.agent ? 'agent' : 'human' })); save(); break;
    case 'drafts': json(state.drafts.filter(d => d.status === 'pending')); break;
    case 'approve': json(core.approveDraft(state, rest[0])); save(); break;
    case 'reject': json(core.rejectDraft(state, rest[0])); save(); break;
    case 'schedule':
      json(core.scheduleMessage(state, { channel: rest[0], author: rest[1], sendAt: rest[2], body: rest.slice(3).join(' ') })); save(); break;
    case 'due': { const sent = core.processDue(state); save(); console.log(`Sent ${sent.length} scheduled message(s).`); break; }
    case 'digest': json(core.digest(state, rest[0])); break;
    case 'stats': json(core.stats(state)); break;
    case 'export': process.stdout.write(core.exportMarkdown(state, rest[0] || null)); break;
    case 'serve': {
      const port = Number(opts.port || 4173);
      core.processDue(state); save();
      const server = createServer(state, { onChange: save });
      setInterval(() => { if (core.processDue(state).length) save(); }, 30000).unref();
      server.listen(port, '127.0.0.1', () => console.log(`9TC studio at http://127.0.0.1:${port} (data: ${file})`));
      break;
    }
    case 'mcp': runMcp(state, { onChange: save }); break;
    default: throw new Error(`unknown command: ${cmd}\n\n${HELP}`);
  }
}
if (require.main === module) {
  try { main(); } catch (err) { console.error(`Error: ${err.message}`); process.exit(1); }
}
module.exports = { main, parseArgs, HELP };
