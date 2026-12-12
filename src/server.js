import http from 'node:http';
import { renderHtml } from './render.js';
import { MAX_HISTORY } from './ask.js';
import { BUILD_LIMIT } from './expand.js';

const MAX_BODY = 64 * 1024;

// `ask({ id, question, history })` answers a question about a node; injected so
// tests can run without Claude.
// `quota` (optional) knows the subscription quota from the calls made so far.
export function createServer({ store, expander, projectName, ask, quota, onChange = () => {} }) {
  const snapshot = () => ({
    ...store.snapshot(projectName),
    pending: expander.pending(),
    build: expander.buildStatus ? expander.buildStatus() : null,
    buildLimit: BUILD_LIMIT,
    quota: quota ? quota.snapshot() : null,
  });

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        return send(res, 200, renderHtml(snapshot()), 'text/html; charset=utf-8');
      }
      if (req.method === 'GET' && url.pathname === '/api/nodes') {
        return sendJson(res, 200, snapshot());
      }
      if (req.method === 'POST' && !fromOwnPage(req)) {
        return sendJson(res, 403, { error: 'Requests are accepted only from the lazyspec page' });
      }
      const expandMatch = url.pathname.match(/^\/api\/expand\/([^/]+)$/);
      if (req.method === 'POST' && expandMatch) {
        const id = decodeURIComponent(expandMatch[1]);
        if (!store.has(id)) return sendJson(res, 404, { error: `Unknown node: ${id}` });
        await expander.expand(id, { force: url.searchParams.get('force') === '1' });
        onChange();
        return sendJson(res, 200, snapshot());
      }
      // "Write all": starts in the background and answers at once; the page
      // polls /api/nodes for progress.
      if (req.method === 'POST' && url.pathname === '/api/build-all') {
        expander.buildAll({ onProgress: onChange });
        return sendJson(res, 200, snapshot());
      }
      const buildAction = url.pathname.match(/^\/api\/build-all\/(stop|pause|resume)$/);
      if (req.method === 'POST' && buildAction) {
        if (buildAction[1] === 'stop') expander.stopBuild();
        else if (buildAction[1] === 'pause') expander.pauseBuild();
        else expander.resumeBuild();
        onChange();
        return sendJson(res, 200, snapshot());
      }
      if (req.method === 'POST' && url.pathname === '/api/quota/refresh' && quota) {
        await quota.probe();
        return sendJson(res, 200, snapshot());
      }
      const askMatch = url.pathname.match(/^\/api\/ask\/([^/]+)$/);
      if (req.method === 'POST' && askMatch && ask) {
        const id = decodeURIComponent(askMatch[1]);
        if (!store.has(id)) return sendJson(res, 404, { error: `Unknown node: ${id}` });
        const body = await readJson(req);
        const question = typeof body.question === 'string' ? body.question.trim() : '';
        if (!question) return sendJson(res, 400, { error: 'Empty question' });
        const history = (Array.isArray(body.history) ? body.history : [])
          .filter((t) => t && typeof t.q === 'string' && typeof t.a === 'string')
          .slice(-MAX_HISTORY);
        return sendJson(res, 200, await ask({ id, question, history }));
      }
      return sendJson(res, 404, { error: 'Not found' });
    } catch (e) {
      return sendJson(res, e.status ?? 500, { error: String(e.message || e) });
    }
  });
}

// The server listens on 127.0.0.1 only, but any web page open in the browser
// could still post to it and spend the user's Claude quota. Accept POSTs only
// when the Host is local (no DNS rebinding) and the Origin, if sent, is this
// server itself; the page's own fetch calls always qualify.
export function fromOwnPage(req) {
  const host = req.headers.host || '';
  if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)) return false;
  const origin = req.headers.origin;
  return origin === undefined || origin === `http://${host}`;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('Request too large'), { status: 413 }));
        req.destroy();
      } else {
        chunks.push(c);
      }
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function send(res, status, body, type) {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

function sendJson(res, status, data) {
  send(res, status, JSON.stringify(data), 'application/json; charset=utf-8');
}
