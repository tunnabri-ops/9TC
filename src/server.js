'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const core = require('./core');

function sendJson(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 1e6) reject(new Error('body too large')); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('invalid JSON body')); } });
    req.on('error', reject);
  });
}
function createServer(state, { onChange = () => {}, publicDir = path.join(__dirname, '..', 'public') } = {}) {
  const clients = new Set();
  function changed(event) { onChange(state); for (const res of clients) res.write(`event: change\ndata: ${JSON.stringify(event)}\n\n`); }
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const p = url.pathname;
      if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
        const html = fs.readFileSync(path.join(publicDir, 'index.html'));
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(html);
      }
      if (req.method === 'GET' && p === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
        res.write('event: ready\ndata: {}\n\n'); clients.add(res);
        req.on('close', () => clients.delete(res)); return;
      }
      if (req.method === 'GET' && p === '/api/state') {
        return sendJson(res, 200, { name: state.name, users: state.users, channels: state.channels,
          drafts: state.drafts.filter(d => d.status === 'pending'),
          scheduled: state.scheduled.filter(s => s.status === 'pending'), stats: core.stats(state) });
      }
      if (req.method === 'GET' && p === '/api/messages') {
        const channel = url.searchParams.get('channel') || 'general';
        return sendJson(res, 200, core.listMessages(state, channel, { includeThreads: true, limit: 500 }));
      }
      if (req.method === 'GET' && p === '/api/search') {
        return sendJson(res, 200, core.searchMessages(state, url.searchParams.get('q') || '', { user: url.searchParams.get('user') || null }));
      }
      if (req.method === 'GET' && p === '/api/digest') {
        return sendJson(res, 200, core.digest(state, url.searchParams.get('user') || state.users[0]?.handle));
      }
      if (req.method === 'GET' && p === '/api/export.md') {
        res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8' });
        return res.end(core.exportMarkdown(state, url.searchParams.get('channel') || null));
      }
      if (req.method === 'POST') {
        const body = await readBody(req);
        let result;
        if (p === '/api/messages') result = core.postMessage(state, body);
        else if (p === '/api/channels') result = core.addChannel(state, body);
        else if (p === '/api/users') result = core.addUser(state, body);
        else if (p === '/api/drafts') result = core.addDraft(state, body);
        else if (p === '/api/scheduled') result = core.scheduleMessage(state, body);
        else if (p === '/api/scheduled/process') result = core.processDue(state);
        else if (p === '/api/read') result = core.markRead(state, body.user, body.channel);
        else {
          const m = p.match(/^\/api\/(drafts|messages)\/([^/]+)\/(approve|reject|react|pin|save)$/);
          if (!m) return sendJson(res, 404, { error: 'not found' });
          const [, kind, id, action] = m;
          if (kind === 'drafts' && action === 'approve') result = core.approveDraft(state, id);
          else if (kind === 'drafts' && action === 'reject') result = core.rejectDraft(state, id);
          else if (kind === 'messages' && action === 'react') result = core.react(state, id, body.user, body.emoji);
          else if (kind === 'messages' && action === 'pin') result = core.togglePin(state, id);
          else if (kind === 'messages' && action === 'save') result = core.saveMessage(state, body.user, id);
          else return sendJson(res, 404, { error: 'not found' });
        }
        changed({ path: p });
        return sendJson(res, 200, result);
      }
      return sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      return sendJson(res, 400, { error: String(err.message || err) });
    }
  });
}
module.exports = { createServer };
