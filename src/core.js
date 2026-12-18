'use strict';
const fs = require('node:fs');
const path = require('node:path');

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\b(password|passwd|secret|token)\s*[:=]\s*\S+/gi,
];
function redactSecrets(text) {
  let out = String(text ?? '');
  for (const re of SECRET_PATTERNS) out = out.replace(re, (m) => {
    const i = m.search(/[:=]/);
    return i >= 0 && /password|passwd|secret|token/i.test(m) ? m.slice(0, i + 1) + ' [redacted]' : '[redacted]';
  });
  return out;
}
function slugify(s) {
  return String(s ?? '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
}
function nowIso(now) { return (now ? new Date(now) : new Date()).toISOString(); }
function nextId(state, prefix) { state.seq = (state.seq || 0) + 1; return `${prefix}${state.seq}`; }

function createWorkspace(name = 'Team', now) {
  const state = { version: 1, name: String(name || 'Team'), createdAt: nowIso(now), seq: 0,
    users: [], channels: [], messages: [], drafts: [], scheduled: [], reads: {}, saved: {} };
  addChannel(state, { name: 'general', topic: 'Everything for the whole team' }, now);
  return state;
}
function findUser(state, ref) {
  return state.users.find(u => u.id === ref || u.handle === slugify(ref) || u.name.toLowerCase() === String(ref).toLowerCase()) || null;
}
function findChannel(state, ref) {
  const slug = slugify(String(ref ?? '').replace(/^#/, ''));
  return state.channels.find(c => c.id === ref || c.name === slug) || null;
}
function requireUser(state, ref) { const u = findUser(state, ref); if (!u) throw new Error(`unknown user: ${ref}`); return u; }
function requireChannel(state, ref) { const c = findChannel(state, ref); if (!c) throw new Error(`unknown channel: ${ref}`); return c; }
function canAccess(state, channel, user) {
  return !channel.private || channel.members.includes(user.id);
}
function addUser(state, { name, role = 'member' } = {}, now) {
  if (!String(name ?? '').trim()) throw new Error('user name is required');
  const handle = slugify(name);
  if (state.users.some(u => u.handle === handle)) throw new Error(`user already exists: ${handle}`);
  const user = { id: nextId(state, 'u'), name: String(name).trim(), handle, role, createdAt: nowIso(now) };
  state.users.push(user);
  for (const c of state.channels) if (!c.private && !c.members.includes(user.id)) c.members.push(user.id);
  return user;
}
function addChannel(state, { name, topic = '', private: isPrivate = false, members = [] } = {}, now) {
  const slug = slugify(name);
  if (!slug) throw new Error('channel name is required');
  if (state.channels.some(c => c.name === slug)) throw new Error(`channel already exists: ${slug}`);
  const memberIds = isPrivate
    ? [...new Set(members.map(m => requireUser(state, m).id))]
    : state.users.map(u => u.id);
  const channel = { id: nextId(state, 'c'), name: slug, topic: String(topic || ''), private: !!isPrivate,
    members: memberIds, createdAt: nowIso(now) };
  state.channels.push(channel);
  return channel;
}
function parseMentions(state, body) {
  const handles = [...String(body).matchAll(/@([a-z0-9][a-z0-9-]*)/gi)].map(m => m[1].toLowerCase());
  return [...new Set(handles.map(h => state.users.find(u => u.handle === h)?.id).filter(Boolean))];
}
function postMessage(state, { channel, author, body, parentId = null } = {}, now) {
  const ch = requireChannel(state, channel);
  const user = requireUser(state, author);
  if (!canAccess(state, ch, user)) throw new Error(`${user.handle} cannot post in private channel #${ch.name}`);
  const text = redactSecrets(String(body ?? '').trim());
  if (!text) throw new Error('message body is empty');
  if (parentId) {
    const parent = state.messages.find(m => m.id === parentId);
    if (!parent || parent.channelId !== ch.id) throw new Error('thread parent not found in this channel');
  }
  const msg = { id: nextId(state, 'm'), channelId: ch.id, authorId: user.id, body: text,
    parentId: parentId || null, mentions: parseMentions(state, text), reactions: {},
    pinned: false, deleted: false, createdAt: nowIso(now), editedAt: null };
  state.messages.push(msg);
  markRead(state, user.id, ch.id, now);
  return msg;
}
function getMessage(state, id) {
  const m = state.messages.find(x => x.id === id);
  if (!m) throw new Error(`unknown message: ${id}`);
  return m;
}
function editMessage(state, id, author, body, now) {
  const m = getMessage(state, id); const user = requireUser(state, author);
  if (m.authorId !== user.id) throw new Error('only the author can edit a message');
  if (m.deleted) throw new Error('cannot edit a deleted message');
  const text = redactSecrets(String(body ?? '').trim());
  if (!text) throw new Error('message body is empty');
  m.body = text; m.mentions = parseMentions(state, text); m.editedAt = nowIso(now);
  return m;
}
function deleteMessage(state, id, author) {
  const m = getMessage(state, id); const user = requireUser(state, author);
  if (m.authorId !== user.id && user.role !== 'admin') throw new Error('only the author or an admin can delete a message');
  m.deleted = true; m.body = ''; m.pinned = false;
  return m;
}
function react(state, id, author, emoji) {
  const m = getMessage(state, id); const user = requireUser(state, author);
  const key = String(emoji || '').trim();
  if (!key || key.length > 8) throw new Error('a short emoji is required');
  const list = m.reactions[key] || (m.reactions[key] = []);
  const i = list.indexOf(user.id);
  if (i >= 0) list.splice(i, 1); else list.push(user.id);
  if (!list.length) delete m.reactions[key];
  return m;
}
function togglePin(state, id) { const m = getMessage(state, id); m.pinned = !m.pinned && !m.deleted; return m; }
function saveMessage(state, userRef, id) {
  const user = requireUser(state, userRef); getMessage(state, id);
  const list = state.saved[user.id] || (state.saved[user.id] = []);
  const i = list.indexOf(id);
  if (i >= 0) list.splice(i, 1); else list.push(id);
  return list.slice();
}
function markRead(state, userRef, channelRef, now) {
  const user = requireUser(state, userRef); const ch = requireChannel(state, channelRef);
  const last = [...state.messages].reverse().find(m => m.channelId === ch.id);
  (state.reads[user.id] || (state.reads[user.id] = {}))[ch.id] =
    { messageId: last ? last.id : null, at: nowIso(now) };
  return state.reads[user.id][ch.id];
}
function unreadCount(state, userRef, channelRef) {
  const user = requireUser(state, userRef); const ch = requireChannel(state, channelRef);
  if (!canAccess(state, ch, user)) return 0;
  const read = state.reads[user.id]?.[ch.id];
  const msgs = state.messages.filter(m => m.channelId === ch.id && !m.deleted && m.authorId !== user.id);
  if (!read?.messageId) return msgs.length;
  const idx = state.messages.findIndex(m => m.id === read.messageId);
  return msgs.filter(m => state.messages.indexOf(m) > idx).length;
}
function listMessages(state, channelRef, { limit = 100, includeThreads = false } = {}) {
  const ch = requireChannel(state, channelRef);
  return state.messages.filter(m => m.channelId === ch.id && (includeThreads || !m.parentId)).slice(-limit);
}
function thread(state, id) {
  const root = getMessage(state, id);
  return [root, ...state.messages.filter(m => m.parentId === id)];
}
function tokenize(s) { return String(s).toLowerCase().match(/[a-z0-9]+/g) || []; }
function searchMessages(state, query, { user = null, limit = 20 } = {}) {
  const terms = [...new Set(tokenize(query))];
  if (!terms.length) return [];
  const viewer = user ? requireUser(state, user) : null;
  const docs = state.messages.filter(m => !m.deleted);
  const df = new Map(terms.map(t => [t, docs.filter(m => tokenize(m.body).includes(t)).length]));
  return docs.map(m => {
    const ch = state.channels.find(c => c.id === m.channelId);
    if (viewer && ch && !canAccess(state, ch, viewer)) return null;
    const toks = tokenize(m.body); let score = 0; const matched = [];
    for (const t of terms) {
      const tf = toks.filter(x => x === t).length;
      if (tf) { matched.push(t); score += (1 + Math.log(tf)) * Math.log(1 + docs.length / (1 + df.get(t))); }
    }
    if (m.pinned) score *= 1.15;
    return matched.length ? { message: m, channel: ch ? ch.name : null, score: +score.toFixed(3), matched } : null;
  }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, limit);
}
function addDraft(state, { channel, author, body, source = 'human' } = {}, now) {
  const ch = requireChannel(state, channel); const user = requireUser(state, author);
  const text = redactSecrets(String(body ?? '').trim());
  if (!text) throw new Error('draft body is empty');
  const draft = { id: nextId(state, 'd'), channelId: ch.id, authorId: user.id, body: text,
    source: source === 'agent' ? 'agent' : 'human', status: 'pending', createdAt: nowIso(now) };
  state.drafts.push(draft);
  return draft;
}
function approveDraft(state, id, now) {
  const d = state.drafts.find(x => x.id === id);
  if (!d) throw new Error(`unknown draft: ${id}`);
  if (d.status !== 'pending') throw new Error(`draft is already ${d.status}`);
  const msg = postMessage(state, { channel: d.channelId, author: d.authorId, body: d.body }, now);
  d.status = 'sent'; d.messageId = msg.id;
  return { draft: d, message: msg };
}
function rejectDraft(state, id) {
  const d = state.drafts.find(x => x.id === id);
  if (!d) throw new Error(`unknown draft: ${id}`);
  if (d.status !== 'pending') throw new Error(`draft is already ${d.status}`);
  d.status = 'rejected';
  return d;
}
function scheduleMessage(state, { channel, author, body, sendAt } = {}, now) {
  const ch = requireChannel(state, channel); const user = requireUser(state, author);
  const when = new Date(sendAt);
  if (Number.isNaN(when.getTime())) throw new Error('sendAt must be a valid date/time');
  const text = redactSecrets(String(body ?? '').trim());
  if (!text) throw new Error('message body is empty');
  const item = { id: nextId(state, 's'), channelId: ch.id, authorId: user.id, body: text,
    sendAt: when.toISOString(), status: 'pending', createdAt: nowIso(now) };
  state.scheduled.push(item);
  return item;
}
function processDue(state, now) {
  const t = now ? new Date(now).getTime() : Date.now();
  const sent = [];
  for (const item of state.scheduled) {
    if (item.status === 'pending' && new Date(item.sendAt).getTime() <= t) {
      const msg = postMessage(state, { channel: item.channelId, author: item.authorId, body: item.body }, now);
      item.status = 'sent'; item.messageId = msg.id; sent.push(msg);
    }
  }
  return sent;
}
function digest(state, userRef, now) {
  const user = requireUser(state, userRef);
  const visible = state.channels.filter(c => canAccess(state, c, user));
  const unread = visible.map(c => ({ channel: c.name, count: unreadCount(state, user.id, c.id) })).filter(x => x.count);
  const mentions = state.messages.filter(m => !m.deleted && m.mentions.includes(user.id) && m.authorId !== user.id);
  const questions = state.messages.filter(m => !m.deleted && /\?\s*$/.test(m.body) &&
    !state.messages.some(r => r.parentId === m.id));
  const pinned = state.messages.filter(m => m.pinned && !m.deleted);
  return { user: user.handle, generatedAt: nowIso(now),
    unreadTotal: unread.reduce((a, x) => a + x.count, 0), unread,
    mentions: mentions.slice(-10), unansweredQuestions: questions.slice(-10), pinned: pinned.slice(-10),
    pendingDrafts: state.drafts.filter(d => d.status === 'pending').length,
    scheduled: state.scheduled.filter(s => s.status === 'pending').length };
}
function stats(state) {
  const byChannel = state.channels.map(c => ({ channel: c.name, private: c.private,
    messages: state.messages.filter(m => m.channelId === c.id && !m.deleted).length,
    pinned: state.messages.filter(m => m.channelId === c.id && m.pinned).length }));
  const byUser = state.users.map(u => ({ user: u.handle,
    messages: state.messages.filter(m => m.authorId === u.id && !m.deleted).length,
    reactionsGiven: state.messages.reduce((n, m) => n + Object.values(m.reactions).filter(l => l.includes(u.id)).length, 0) }));
  return { name: state.name, users: state.users.length, channels: state.channels.length,
    messages: state.messages.filter(m => !m.deleted).length,
    threads: state.messages.filter(m => m.parentId).length,
    pendingDrafts: state.drafts.filter(d => d.status === 'pending').length,
    scheduled: state.scheduled.filter(s => s.status === 'pending').length, byChannel, byUser };
}
function exportMarkdown(state, channelRef) {
  const channels = channelRef ? [requireChannel(state, channelRef)] : state.channels;
  const lines = [`# ${state.name} — chat export`, ''];
  for (const ch of channels) {
    lines.push(`## #${ch.name}${ch.topic ? ` — ${ch.topic}` : ''}`, '');
    for (const m of state.messages.filter(x => x.channelId === ch.id)) {
      const author = state.users.find(u => u.id === m.authorId)?.handle || m.authorId;
      const body = m.deleted ? '_(deleted)_' : m.body;
      lines.push(`- ${m.parentId ? '↳ ' : ''}**@${author}** ${m.createdAt}${m.pinned ? ' 📌' : ''}: ${body}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
function validateWorkspace(state) {
  const errors = [];
  if (!state || state.version !== 1) errors.push('version must be 1');
  const ids = new Set();
  for (const coll of ['users', 'channels', 'messages', 'drafts', 'scheduled']) {
    if (!Array.isArray(state?.[coll])) { errors.push(`${coll} must be an array`); continue; }
    for (const item of state[coll]) {
      if (!item.id || ids.has(item.id)) errors.push(`duplicate or missing id: ${item.id}`);
      ids.add(item.id);
    }
  }
  for (const m of state?.messages || []) {
    if (!state.channels.some(c => c.id === m.channelId)) errors.push(`message ${m.id} has unknown channel`);
    if (!state.users.some(u => u.id === m.authorId)) errors.push(`message ${m.id} has unknown author`);
  }
  return { ok: errors.length === 0, errors };
}
function saveState(file, state) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
  fs.renameSync(tmp, file);
}
function loadState(file) {
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  const v = validateWorkspace(state);
  if (!v.ok) throw new Error(`invalid workspace file: ${v.errors.join('; ')}`);
  return state;
}
function demoWorkspace(now) {
  const s = createWorkspace('Demo Team', now);
  addUser(s, { name: 'Ada Lovelace', role: 'admin' }, now);
  addUser(s, { name: 'Grace Hopper' }, now);
  addUser(s, { name: 'Sam Rivera' }, now);
  addChannel(s, { name: 'releases', topic: 'Shipping notes' }, now);
  addChannel(s, { name: 'leads', topic: 'Private planning', private: true, members: ['ada-lovelace', 'grace-hopper'] }, now);
  const m1 = postMessage(s, { channel: 'general', author: 'ada-lovelace', body: 'Morning all — the release checklist is pinned in #releases.' }, now);
  postMessage(s, { channel: 'general', author: 'grace-hopper', body: '@sam-rivera can you confirm the deploy window?', parentId: m1.id }, now);
  const m3 = postMessage(s, { channel: 'releases', author: 'sam-rivera', body: 'v1.0 checklist: tests green, changelog written, rollback plan ready.' }, now);
  togglePin(s, m3.id);
  react(s, m3.id, 'ada-lovelace', '🚀');
  addDraft(s, { channel: 'general', author: 'ada-lovelace', body: 'Draft announcement: v1.0 is live, thanks everyone!', source: 'agent' }, now);
  return s;
}
module.exports = { createWorkspace, addUser, addChannel, findUser, findChannel, postMessage, editMessage,
  deleteMessage, react, togglePin, saveMessage, markRead, unreadCount, listMessages, thread,
  searchMessages, addDraft, approveDraft, rejectDraft, scheduleMessage, processDue, digest, stats,
  exportMarkdown, validateWorkspace, saveState, loadState, demoWorkspace, redactSecrets, slugify, parseMentions };
