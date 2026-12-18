'use strict';
const readline = require('node:readline');
const core = require('./core');

// Agent access is read + propose only. There is deliberately no send tool:
// a human approves every agent draft in the studio or CLI before it posts.
const TOOLS = [
  { name: 'list_channels', description: 'List channels with message counts', inputSchema: { type: 'object', properties: {} } },
  { name: 'search_messages', description: 'Search message history (offline, ranked)', inputSchema: { type: 'object', properties: { query: { type: 'string' }, user: { type: 'string' } }, required: ['query'] } },
  { name: 'digest', description: 'Unread, mentions, unanswered questions and pins for a user', inputSchema: { type: 'object', properties: { user: { type: 'string' } }, required: ['user'] } },
  { name: 'propose_draft', description: 'Propose a reply draft. It is NOT sent; a human must approve it.', inputSchema: { type: 'object', properties: { channel: { type: 'string' }, author: { type: 'string' }, body: { type: 'string' } }, required: ['channel', 'author', 'body'] } },
];
function callTool(state, name, args = {}, onChange = () => {}) {
  if (name === 'list_channels') return core.stats(state).byChannel;
  if (name === 'search_messages') return core.searchMessages(state, args.query, { user: args.user || null })
    .map(r => ({ channel: r.channel, score: r.score, matched: r.matched, message: r.message }));
  if (name === 'digest') return core.digest(state, args.user);
  if (name === 'propose_draft') {
    const draft = core.addDraft(state, { channel: args.channel, author: args.author, body: args.body, source: 'agent' });
    onChange(state);
    return { draft, note: 'Draft saved for human approval. Nothing was sent.' };
  }
  throw new Error(`unknown tool: ${name}`);
}
function runMcp(state, { input = process.stdin, output = process.stdout, onChange = () => {} } = {}) {
  const rl = readline.createInterface({ input });
  rl.on('line', line => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    const reply = (result) => output.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id ?? null, result }) + '\n');
    const fail = (message) => output.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32000, message } }) + '\n');
    try {
      if (msg.method === 'initialize') reply({ protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: '9tc', version: '1.0.0' } });
      else if (msg.method === 'tools/list') reply({ tools: TOOLS });
      else if (msg.method === 'tools/call') {
        const data = callTool(state, msg.params?.name, msg.params?.arguments || {}, onChange);
        reply({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
      } else if (msg.method === 'ping') reply({});
      else if (msg.id !== undefined) fail(`unknown method: ${msg.method}`);
    } catch (err) { fail(String(err.message || err)); }
  });
  return rl;
}
module.exports = { TOOLS, callTool, runMcp };
