'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const core = require('../src/core');
const { createServer } = require('../src/server');
const { TOOLS, callTool } = require('../src/mcp');

const T = '2026-12-18T09:00:00Z';
function fixture() {
  const s = core.createWorkspace('Acme', T);
  core.addUser(s, { name: 'Ada Lovelace', role: 'admin' }, T);
  core.addUser(s, { name: 'Grace Hopper' }, T);
  core.addUser(s, { name: 'Sam Rivera' }, T);
  return s;
}
test('workspace starts with a general channel and slugified handles', () => {
  const s = fixture();
  assert.equal(s.channels[0].name, 'general');
  assert.deepEqual(s.users.map(u => u.handle), ['ada-lovelace', 'grace-hopper', 'sam-rivera']);
});
test('duplicate users and channels are rejected', () => {
  const s = fixture();
  assert.throws(() => core.addUser(s, { name: 'Ada Lovelace' }), /already exists/);
  assert.throws(() => core.addChannel(s, { name: 'General' }), /already exists/);
});
test('posting parses mentions and marks the author read', () => {
  const s = fixture();
  const m = core.postMessage(s, { channel: 'general', author: 'ada-lovelace', body: 'Hi @grace-hopper and @nobody' }, T);
  assert.equal(m.mentions.length, 1);
  assert.equal(core.unreadCount(s, 'ada-lovelace', 'general'), 0);
  assert.equal(core.unreadCount(s, 'grace-hopper', 'general'), 1);
});
test('secrets are redacted before storage', () => {
  const s = fixture();
  const m = core.postMessage(s, { channel: 'general', author: 'ada-lovelace', body: 'key sk-abcdefghijklmnop1234 password: hunter2' }, T);
  assert.ok(!m.body.includes('abcdefghijklmnop'));
  assert.ok(!m.body.includes('hunter2'));
});
test('private channels block non-members from posting and searching', () => {
  const s = fixture();
  core.addChannel(s, { name: 'leads', private: true, members: ['ada-lovelace'] }, T);
  core.postMessage(s, { channel: 'leads', author: 'ada-lovelace', body: 'budget planning notes' }, T);
  assert.throws(() => core.postMessage(s, { channel: 'leads', author: 'sam-rivera', body: 'hi' }), /private/);
  assert.equal(core.searchMessages(s, 'budget', { user: 'sam-rivera' }).length, 0);
  assert.equal(core.searchMessages(s, 'budget', { user: 'ada-lovelace' }).length, 1);
});
test('threads keep replies attached to their root', () => {
  const s = fixture();
  const root = core.postMessage(s, { channel: 'general', author: 'ada-lovelace', body: 'Deploy today?' }, T);
  core.postMessage(s, { channel: 'general', author: 'grace-hopper', body: 'Yes, at noon.', parentId: root.id }, T);
  assert.equal(core.thread(s, root.id).length, 2);
  assert.equal(core.listMessages(s, 'general').length, 1);
});
test('only the author edits; author or admin deletes', () => {
  const s = fixture();
  const m = core.postMessage(s, { channel: 'general', author: 'grace-hopper', body: 'typo here' }, T);
  assert.throws(() => core.editMessage(s, m.id, 'sam-rivera', 'fixed'), /only the author/);
  core.editMessage(s, m.id, 'grace-hopper', 'fixed text', T);
  assert.equal(m.body, 'fixed text');
  core.deleteMessage(s, m.id, 'ada-lovelace');
  assert.equal(m.deleted, true);
});
test('reactions toggle and pins toggle', () => {
  const s = fixture();
  const m = core.postMessage(s, { channel: 'general', author: 'ada-lovelace', body: 'ship it' }, T);
  core.react(s, m.id, 'grace-hopper', '🚀');
  assert.deepEqual(m.reactions['🚀'].length, 1);
  core.react(s, m.id, 'grace-hopper', '🚀');
  assert.equal(m.reactions['🚀'], undefined);
  assert.equal(core.togglePin(s, m.id).pinned, true);
});
test('saved messages toggle per user', () => {
  const s = fixture();
  const m = core.postMessage(s, { channel: 'general', author: 'ada-lovelace', body: 'remember this' }, T);
  assert.deepEqual(core.saveMessage(s, 'sam-rivera', m.id), [m.id]);
  assert.deepEqual(core.saveMessage(s, 'sam-rivera', m.id), []);
});
test('search ranks repeated terms higher and reports matched terms', () => {
  const s = fixture();
  core.postMessage(s, { channel: 'general', author: 'ada-lovelace', body: 'deploy deploy deploy checklist' }, T);
  core.postMessage(s, { channel: 'general', author: 'grace-hopper', body: 'one deploy mention' }, T);
  const hits = core.searchMessages(s, 'deploy checklist');
  assert.ok(hits[0].message.body.startsWith('deploy deploy'));
  assert.deepEqual(hits[0].matched.sort(), ['checklist', 'deploy']);
});
test('agent drafts never send until a human approves', () => {
  const s = fixture();
  const d = core.addDraft(s, { channel: 'general', author: 'ada-lovelace', body: 'proposed reply', source: 'agent' }, T);
  assert.equal(s.messages.length, 0);
  const { message } = core.approveDraft(s, d.id, T);
  assert.equal(message.body, 'proposed reply');
  assert.throws(() => core.approveDraft(s, d.id), /already sent/);
});
test('rejected drafts stay unsent', () => {
  const s = fixture();
  const d = core.addDraft(s, { channel: 'general', author: 'ada-lovelace', body: 'nope', source: 'agent' }, T);
  core.rejectDraft(s, d.id);
  assert.equal(s.messages.length, 0);
});
test('scheduled messages send only when due', () => {
  const s = fixture();
  core.scheduleMessage(s, { channel: 'general', author: 'ada-lovelace', body: 'later', sendAt: '2026-12-18T10:00:00Z' }, T);
  assert.equal(core.processDue(s, '2026-12-18T09:30:00Z').length, 0);
  assert.equal(core.processDue(s, '2026-12-18T10:00:01Z').length, 1);
  assert.equal(core.processDue(s, '2026-12-18T11:00:00Z').length, 0);
});
test('digest surfaces unread, mentions and unanswered questions', () => {
  const s = fixture();
  core.postMessage(s, { channel: 'general', author: 'ada-lovelace', body: '@grace-hopper is the build green?' }, T);
  const d = core.digest(s, 'grace-hopper', T);
  assert.equal(d.unreadTotal, 1);
  assert.equal(d.mentions.length, 1);
  assert.equal(d.unansweredQuestions.length, 1);
});
test('stats and markdown export summarise the workspace', () => {
  const s = core.demoWorkspace(T);
  const st = core.stats(s);
  assert.equal(st.users, 3);
  assert.ok(st.messages >= 3);
  const md = core.exportMarkdown(s);
  assert.match(md, /## #general/);
  assert.match(md, /@ada-lovelace/);
});
test('validation catches broken references', () => {
  const s = fixture();
  assert.equal(core.validateWorkspace(s).ok, true);
  s.messages.push({ id: 'mx', channelId: 'nope', authorId: 'nope', body: 'x' });
  assert.equal(core.validateWorkspace(s).ok, false);
});
test('state round-trips through an atomic JSON file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '9tc-'));
  const file = path.join(dir, 'team.json');
  const s = core.demoWorkspace(T);
  core.saveState(file, s);
  const loaded = core.loadState(file);
  assert.equal(loaded.name, 'Demo Team');
  assert.equal(fs.existsSync(file + '.tmp'), false);
});
test('MCP tools are read and propose only — no send tool exists', () => {
  const s = fixture();
  assert.ok(!TOOLS.some(t => /send|post_message/.test(t.name)));
  const out = callTool(s, 'propose_draft', { channel: 'general', author: 'ada-lovelace', body: 'agent idea' });
  assert.match(out.note, /Nothing was sent/);
  assert.equal(s.messages.length, 0);
  assert.equal(callTool(s, 'list_channels').length, 1);
});
test('HTTP API serves the studio and posts messages', async () => {
  const s = core.demoWorkspace(T);
  const server = createServer(s);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const home = await (await fetch(base + '/')).text();
    assert.match(home, /9TC/);
    const posted = await (await fetch(base + '/api/messages', { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ channel: 'general', author: 'sam-rivera', body: 'hello from the API' }) })).json();
    assert.equal(posted.body, 'hello from the API');
    const hits = await (await fetch(base + '/api/search?q=hello')).json();
    assert.equal(hits.length, 1);
    const bad = await fetch(base + '/api/messages', { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ channel: 'nope', author: 'sam-rivera', body: 'x' }) });
    assert.equal(bad.status, 400);
  } finally { server.close(); }
});
