#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Store } from '../src/store.js';
import { scanProject } from '../src/scan.js';
import { Expander } from '../src/expand.js';
import { renderHtml } from '../src/render.js';
import { createServer } from '../src/server.js';
import { askAboutNode } from '../src/ask.js';
import { runClaude } from '../src/llm.js';
import { Quota } from '../src/quota.js';

const USAGE = `lazyspec — a behavioral spec of a project, written lazily, one node per click.

Usage:
  lazyspec [dir]              serve the spec page and open it in the browser
  lazyspec build [dir]        only write <cache>/spec.html (static, read-only)
  lazyspec show [id] [dir]    print the outline, or one node, as text
  lazyspec expand <id> [dir]  write one node now (add --force to rewrite it)

Options:
  --port <n>        port for the page (default 4870; next free one is used)
  --no-open         do not open the browser
  --model <name>    Claude model for this run (default from config: sonnet; opus for
                    sections that deserve the extra quota)
  --lang <code>     spec language (default en); on an existing spec it switches
                    the language and renames the sections, written nodes stay
  --cache-dir <p>   where the spec lives, relative to dir (default .lazyspec)
  --max-turns <n>   tool-use turns per node (default from config: 40; doubled
                    once automatically if a node needs more)
  --force           with expand: rewrite even if already written
`;

const COMMANDS = new Set(['serve', 'build', 'show', 'expand']);

function parseArgs(argv) {
  const opts = { positional: [], open: true, force: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) fail(`${a} needs a value`);
      return argv[++i];
    };
    if (a === '-h' || a === '--help') { process.stdout.write(USAGE); process.exit(0); }
    else if (a === '--port') opts.port = Number(next());
    else if (a === '--no-open') opts.open = false;
    else if (a === '--model') opts.model = next();
    else if (a === '--lang') opts.lang = next();
    else if (a === '--cache-dir') opts.cacheDir = next();
    else if (a === '--max-turns') opts.maxTurns = Number(next());
    else if (a === '--force') opts.force = true;
    else if (a.startsWith('-')) fail(`Unknown option ${a}`);
    else opts.positional.push(a);
  }
  opts.command = COMMANDS.has(opts.positional[0]) ? opts.positional.shift() : 'serve';
  return opts;
}

function fail(msg) {
  process.stderr.write(`lazyspec: ${msg}\n\n${USAGE}`);
  process.exit(2);
}

function log(msg) {
  process.stderr.write(`[lazyspec] ${msg}\n`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const idArg = opts.command === 'expand' || opts.command === 'show' ? takeId(opts) : undefined;
  if (opts.command === 'expand' && !idArg) fail('expand needs a node id');
  const dir = path.resolve(opts.positional[0] ?? '.');
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) fail(`Not a directory: ${dir}`);

  const initial = {};
  if (opts.lang) initial.language = opts.lang;
  if (opts.model) initial.model = opts.model;
  const store = new Store(dir, opts.cacheDir).open(initial);
  for (const notice of store.notices) log(notice);
  if (opts.model) store.config.model = opts.model;
  if (opts.maxTurns) store.config.maxTurns = opts.maxTurns;

  const projectName = path.basename(dir);
  const htmlPath = path.join(store.dir, 'spec.html');
  const writeHtml = () => fs.writeFileSync(htmlPath, renderHtml(store.snapshot(projectName)));

  if (opts.command === 'build') {
    writeHtml();
    console.log(htmlPath);
    return;
  }

  if (opts.command === 'show') {
    console.log(idArg ? showNode(store, idArg) : outline(store));
    return;
  }

  const scan = scanProject(dir);
  // Every call reports the subscription quota; the last value is kept in the
  // cache's tmp/ (not committed) so the page has it from the start.
  const quota = new Quota({ file: path.join(store.dir, 'tmp', 'quota.json'), cwd: dir, log });
  const runner = quota.track(runClaude);
  const expander = new Expander({ store, scan, runner, log });

  if (opts.command === 'expand') {
    if (!store.has(idArg)) fail(`Unknown node: ${idArg}`);
    await expander.expand(idArg, { force: opts.force });
    writeHtml();
    console.log(showNode(store, idArg));
    return;
  }

  writeHtml();
  const ask = async ({ id, question, history }) => {
    log(`asking about ${id}…`);
    const result = await askAboutNode({ store, id, question, history, runner });
    log(`answered about ${id}${result.costUsd != null ? ` (~$${result.costUsd.toFixed(3)})` : ''}`);
    return result;
  };
  const server = createServer({ store, expander, projectName, ask, quota, onChange: writeHtml });
  // Unknown or older than 15 minutes: one tiny call to learn it (~$0.001).
  if (quota.isStale(15 * 60 * 1000)) quota.probe();
  const port = await listen(server, opts.port ?? 4870);
  const url = `http://127.0.0.1:${port}/`;
  log(`${projectName}: ${scan.fileCount} files scanned, spec in ${path.relative(process.cwd(), store.dir) || store.dir}`);
  log(`model ${store.config.model}, language ${store.config.language}`);
  log(`open ${url}  (Ctrl+C to stop)`);
  if (opts.open) openBrowser(url);
}

function takeId(opts) {
  // `show [id] [dir]`: a positional that is an existing directory is the dir.
  const first = opts.positional[0];
  if (first === undefined) return undefined;
  if (opts.positional.length === 1 && fs.existsSync(first) && fs.statSync(first).isDirectory() && opts.command === 'show') {
    return undefined;
  }
  return opts.positional.shift();
}

function listen(server, port, attempts = 20) {
  return new Promise((resolve, reject) => {
    server.once('error', (e) => {
      if (e.code === 'EADDRINUSE' && attempts > 1 && port !== 0) {
        resolve(listen(server, port + 1, attempts - 1));
      } else {
        reject(e);
      }
    });
    server.listen(port, '127.0.0.1', () => resolve(server.address().port));
  });
}

function openBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {
    // No browser available: the URL is printed anyway.
  }
}

function outline(store) {
  const numbers = store.numbers();
  const lines = [];
  const visit = (id, depth) => {
    const n = store.get(id);
    const mark = n.status === 'stub' ? ' ·' : n.status === 'na' ? ' (n/a)' : store.isStale(n) ? ' (stale)' : '';
    lines.push(`${'  '.repeat(depth)}${numbers.get(id)} ${n.title} [${id}]${mark}`);
    if (n.status !== 'stub') for (const c of n.children ?? []) if (store.has(c)) visit(c, depth + 1);
  };
  store.roots().forEach((id) => visit(id, 0));
  lines.push('', '· = not written yet; `lazyspec expand <id>` writes one.');
  return lines.join('\n');
}

function showNode(store, id) {
  const n = store.get(id);
  if (!n) fail(`Unknown node: ${id}`);
  const numbers = store.numbers();
  const ref = (rid) => `${numbers.get(rid) ?? '?'} ${store.get(rid)?.title ?? rid} [${rid}]`;
  const lines = [`${numbers.get(id)} ${n.title} [${id}]${n.status === 'na' ? ' (n/a)' : ''}${store.isStale(n) ? ' (stale)' : ''}`];
  if (n.summary) lines.push(n.summary);
  if (n.status === 'stub') {
    lines.push('', 'Not written yet.');
    return lines.join('\n');
  }
  lines.push('', n.description);
  if (n.children?.length) lines.push('', 'Parts:', ...n.children.filter((c) => store.has(c)).map((c) => `  ${ref(c)}`));
  if (n.links?.length) lines.push('', 'See also:', ...n.links.filter((l) => store.has(l.id)).map((l) => `  ${ref(l.id)}${l.why ? ` — ${l.why}` : ''}`));
  if (n.sources?.length) lines.push('', `Sources: ${n.sources.join(', ')}`);
  return lines.join('\n');
}

main().catch((e) => {
  process.stderr.write(`lazyspec: ${e.message}\n`);
  process.exit(1);
});
