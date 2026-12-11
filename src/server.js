import http from 'node:http';
import { renderHtml } from './render.js';

export function createServer({ store, expander, projectName, onChange = () => {} }) {
  const snapshot = () => ({ ...store.snapshot(projectName), pending: expander.pending() });

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        return send(res, 200, renderHtml(snapshot()), 'text/html; charset=utf-8');
      }
      if (req.method === 'GET' && url.pathname === '/api/nodes') {
        return sendJson(res, 200, snapshot());
      }
      const m = url.pathname.match(/^\/api\/expand\/([^/]+)$/);
      if (req.method === 'POST' && m) {
        const id = decodeURIComponent(m[1]);
        if (!store.has(id)) return sendJson(res, 404, { error: `Unknown node: ${id}` });
        await expander.expand(id, { force: url.searchParams.get('force') === '1' });
        onChange();
        return sendJson(res, 200, snapshot());
      }
      return sendJson(res, 404, { error: 'Not found' });
    } catch (e) {
      return sendJson(res, 500, { error: String(e.message || e) });
    }
  });
}

function send(res, status, body, type) {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

function sendJson(res, status, data) {
  send(res, status, JSON.stringify(data), 'application/json; charset=utf-8');
}
