// Builds the single self-contained HTML page. The same file works served by
// `lazyspec` (live: clicking a stub writes it) and opened from disk (static:
// shows whatever has been written so far).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const clientDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'client');

export function renderHtml(snapshot) {
  const css = fs.readFileSync(path.join(clientDir, 'app.css'), 'utf8');
  // context.js is an ES module for the server; in the page its functions are
  // plain globals for app.js.
  const shared = fs.readFileSync(path.join(clientDir, 'context.js'), 'utf8').replace(/^export /gm, '');
  const js = `${shared}\n${fs.readFileSync(path.join(clientDir, 'app.js'), 'utf8')}`;
  const json = JSON.stringify(snapshot).replace(/</g, '\\u003c');
  const title = escapeHtml(`${snapshot.project} — spec`);
  return `<!doctype html>
<html lang="${escapeHtml(snapshot.language || 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${css}</style>
</head>
<body>
<div class="wrap">
<header><h1>${escapeHtml(snapshot.project)}</h1><span id="meta"></span><span id="quota"></span></header>
<div class="bar"><nav id="crumbs"></nav><span id="tools"></span></div>
<main id="tree"></main>
</div>
<div id="toast"></div>
<script id="spec-data" type="application/json">${json}</script>
<script>${js}</script>
</body>
</html>
`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
