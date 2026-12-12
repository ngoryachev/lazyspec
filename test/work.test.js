// Change requests and Ask: everything that works around the spec without
// changing it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { nodeContext, changePrompt } from '../src/client/context.js';
import { buildAskPrompt, askAboutNode, ASK_SCHEMA, MAX_HISTORY } from '../src/ask.js';
import { runClaude } from '../src/llm.js';
import { createServer, fromOwnPage } from '../src/server.js';
import { renderHtml } from '../src/render.js';

const tmpDirs = [];
after(() => tmpDirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lazyspec-work-'));
  tmpDirs.push(dir);
  return dir;
}

// A small written spec: features → sign-in (stale) ↔ session-storage.
function writtenStore(language = 'en') {
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'auth.js'), 'export function login() {}\n');
  const store = new Store(dir).open({ language });
  store.applyExpansion('features', {
    applicable: true, description: 'Features text.', sources: [],
    children: [{ id: 'sign-in', title: 'Sign in', summary: 'Email and password' }],
    links: [],
  });
  store.applyExpansion('sign-in', {
    applicable: true, description: 'Users sign in with email.\n- three attempts', sources: ['src/auth.js'],
    children: [{ id: 'lockout', title: 'Lockout', summary: 'After three failures' }],
    links: [{ id: 'session-storage', title: 'Session storage', summary: 'Tokens on device', parent: 'data', why: 'stores the token' }],
  });
  fs.writeFileSync(path.join(dir, 'src', 'auth.js'), 'export function login() { return 1; }\n');
  return store;
}

const snapshotNodes = (store) => new Map(store.snapshot('demo').nodes.map((n) => [n.id, n]));

test('node context carries path, text, neighbours and sources', () => {
  const store = writtenStore();
  const nodes = snapshotNodes(store);
  const ctx = nodeContext(nodes, 'sign-in');
  assert.match(ctx, /^Path: 3 Features and business rules › 3\.1 Sign in$/m);
  assert.match(ctx, /^Node id: sign-in$/m);
  assert.match(ctx, /^Status: stale/m, 'source file changed after writing');
  assert.match(ctx, /Users sign in with email\.\n- three attempts/);
  assert.match(ctx, /Parts:\n- 3\.1\.1 Lockout — After three failures/);
  assert.match(ctx, /See also:\n- 5\.1 Session storage — stores the token/);
  assert.match(ctx, /Sources \(files this node was written from\):\n- src\/auth\.js/);
  assert.match(nodeContext(nodes, 'session-storage'), /Referenced by:\n- 3\.1 Sign in/);
  assert.equal(nodeContext(nodes, 'missing'), '');
});

test('change prompt puts the request first and points at the code', () => {
  const nodes = snapshotNodes(writtenStore());
  const prompt = changePrompt(nodes, 'sign-in', '  Allow five attempts  ');
  assert.match(prompt, /^# Change request: 3\.1 Sign in/);
  assert.match(prompt, /code is the source of truth: make changes in the code, not in the spec/);
  assert.match(prompt, /## Request\nAllow five attempts\n\n## Spec node\nPath: /);

  const empty = changePrompt(nodes, 'sign-in', '   ');
  assert.match(empty, /^# Discussion: 3\.1 Sign in/);
  assert.match(empty, /## Request\nNothing specific yet/);
});

test('ask prompt has language, node context, recent history and the question', () => {
  const store = writtenStore('ru');
  const history = Array.from({ length: MAX_HISTORY + 2 }, (_, i) => ({ q: `q${i}`, a: `a${i}` }));
  const prompt = buildAskPrompt({ store, id: 'sign-in', question: 'Why three?', history });
  assert.match(prompt, /^Answer in Russian\./);
  assert.match(prompt, /Node id: sign-in/);
  assert.doesNotMatch(prompt, /Q: q1\n/, 'oldest turns are dropped');
  assert.match(prompt, new RegExp(`Q: q${MAX_HISTORY + 1}\\nA: a${MAX_HISTORY + 1}`));
  assert.match(prompt, /Question: Why three\?$/);
});

test('askAboutNode makes one read-only call and leaves the spec alone', async () => {
  const store = writtenStore();
  const before = JSON.stringify(store.get('sign-in'));
  const calls = [];
  const runner = async (args) => {
    calls.push(args);
    return { output: { answer: '  Because of `MAX_ATTEMPTS`.  ' }, meta: { costUsd: 0.01 } };
  };
  const result = await askAboutNode({ store, id: 'sign-in', question: 'Why?', history: [], runner });
  assert.deepEqual(result, { answer: 'Because of `MAX_ATTEMPTS`.', costUsd: 0.01 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].schema, ASK_SCHEMA);
  assert.equal(calls[0].cwd, store.projectDir);
  assert.equal(JSON.stringify(store.get('sign-in')), before);
});

test('askAboutNode works through a claude binary (fake one here)', async () => {
  const store = writtenStore();
  const bin = path.join(tmpDir(), 'fake-claude');
  // Answers with the question it found in the prompt, and records its argv.
  fs.writeFileSync(bin, `#!/usr/bin/env node
let input = '';
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => {
  const q = (input.match(/Question: (.*)$/m) || [])[1];
  process.stdout.write(JSON.stringify({
    type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.004, num_turns: 1,
    structured_output: { answer: 'echo: ' + q + ' | tools ' + process.argv[process.argv.indexOf('--tools') + 1] },
  }));
});
`, { mode: 0o755 });
  const runner = (args) => runClaude({ ...args, bin });
  const result = await askAboutNode({ store, id: 'sign-in', question: 'What locks?', history: [], runner });
  assert.equal(result.answer, 'echo: What locks? | tools Read,Grep,Glob');
  assert.equal(result.costUsd, 0.004);
});

async function withServer(options, fn) {
  const store = writtenStore();
  const expander = { pending: () => [], expand: async () => [] };
  const server = createServer({ store, expander, projectName: 'demo', ...options });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

test('server answers questions and refuses posts from other sites', async () => {
  const seen = [];
  const ask = async (args) => {
    seen.push(args);
    return { answer: `about ${args.id}`, costUsd: 0.02 };
  };
  await withServer({ ask }, async (base) => {
    const post = (p, body, headers = {}) => fetch(base + p, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
    });
    const history = Array.from({ length: MAX_HISTORY + 3 }, () => ({ q: 'q', a: 'a' })).concat([{ q: 1 }]);
    const ok = await post('/api/ask/sign-in', { question: ' Why? ', history });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { answer: 'about sign-in', costUsd: 0.02 });
    assert.equal(seen[0].question, 'Why?');
    assert.equal(seen[0].history.length, MAX_HISTORY, 'malformed turns dropped, history capped');

    assert.equal((await post('/api/ask/sign-in', { question: '  ' })).status, 400);
    assert.equal((await post('/api/ask/nope', { question: 'x' })).status, 404);
    assert.equal((await post('/api/ask/sign-in', { question: 'x' }, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await post('/api/expand/sign-in', {}, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await post('/api/build-all', {}, { origin: 'https://evil.example' })).status, 403);
    assert.equal(seen.length, 1, 'refused requests never reach the model');
  });
});

test('only local hosts and same-origin posts count as the page', () => {
  const req = (host, origin) => ({ headers: origin ? { host, origin } : { host } });
  assert.ok(fromOwnPage(req('127.0.0.1:4870')));
  assert.ok(fromOwnPage(req('127.0.0.1:4870', 'http://127.0.0.1:4870')));
  assert.ok(fromOwnPage(req('localhost:4871', 'http://localhost:4871')));
  assert.ok(!fromOwnPage(req('127.0.0.1:4870', 'http://127.0.0.1:9999')));
  assert.ok(!fromOwnPage(req('attacker.example:4870')), 'DNS rebinding');
  assert.ok(!fromOwnPage(req('127.0.0.1:4870', 'null')));
});

test('page script includes the shared context code and parses', () => {
  const html = renderHtml(writtenStore('ru').snapshot('demo'));
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 1);
  assert.match(scripts[0], /function changePrompt\(/);
  assert.doesNotMatch(scripts[0], /^export /m);
  assert.doesNotThrow(() => new Function(scripts[0]));
});
