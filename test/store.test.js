import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { SECTION_IDS } from '../src/sections.js';
import { slugify } from '../src/util.js';
import { Expander } from '../src/expand.js';
import { buildExpandPrompt, SYSTEM_PROMPT } from '../src/prompts.js';
import { parseClaudeOutput, buildClaudeArgs, claudeEnv, runWithTurnRetry } from '../src/llm.js';
import { renderHtml } from '../src/render.js';
import { scanProject } from '../src/scan.js';

const tmpDirs = [];
after(() => tmpDirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function tmpProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lazyspec-test-'));
  tmpDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'auth.js'), 'export function login() {}\n');
  fs.writeFileSync(path.join(dir, 'README.md'), '# Demo\nA demo app.\n');
  return dir;
}

test('slugify makes stable ascii kebab ids', () => {
  assert.equal(slugify('Guest → Account upgrade!'), 'guest-account-upgrade');
  assert.equal(slugify('Café déjà vu'), 'cafe-deja-vu');
  assert.match(slugify('Вход'), /^node-[0-9a-f]{8}$/);
});

test('a new spec starts with the fixed sections as stubs', () => {
  const dir = tmpProject();
  const store = new Store(dir).open({ language: 'ru' });
  assert.deepEqual(store.roots(), SECTION_IDS);
  assert.equal(store.get('purpose').status, 'stub');
  assert.equal(store.get('purpose').title, 'Назначение и пользователи');
  assert.equal(store.numbers().get('open-questions'), '8');
  assert.ok(fs.existsSync(path.join(dir, '.lazyspec', 'config.json')));
  assert.equal(fs.readFileSync(path.join(dir, '.lazyspec', '.gitignore'), 'utf8'), 'spec.html\ntmp/\n');
});

test('applyExpansion adds children, links, dedups and numbers', () => {
  const dir = tmpProject();
  const store = new Store(dir).open();
  store.applyExpansion('features', {
    applicable: true,
    description: 'Users sign in. See [[data]].',
    children: [
      { id: 'sign-in', title: 'Sign in', summary: 'Email and password' },
      { id: 'scenarios', title: 'Dup of a section', summary: '' },
    ],
    links: [
      { id: 'session-storage', title: 'Session storage', summary: 'Tokens kept on device', parent: 'data', why: 'login stores a token' },
      { id: 'sign-in', why: 'own part: dropped, it is listed as a part already' },
    ],
    sources: ['src/auth.js', '../outside.js', 'missing.js'],
  }, { costUsd: 0.01 });

  const f = store.get('features');
  assert.equal(f.status, 'expanded');
  assert.deepEqual(f.children, ['sign-in']);
  assert.deepEqual(f.sources, ['src/auth.js']);
  assert.ok(f.sourceHash);
  assert.deepEqual(f.links.map((l) => l.id).sort(), ['data', 'scenarios', 'session-storage']);
  assert.equal(store.get('session-storage').parent, 'data');
  assert.deepEqual(store.get('data').children, ['session-storage']);
  assert.equal(store.numbers().get('sign-in'), '3.1');
  assert.equal(store.numbers().get('session-storage'), '5.1');

  // Persisted, one file per node.
  const reopened = new Store(dir).open();
  assert.equal(reopened.get('sign-in').title, 'Sign in');
});

test('a node becomes stale when its source files change', () => {
  const dir = tmpProject();
  const store = new Store(dir).open();
  store.applyExpansion('purpose', { applicable: true, description: 'x', children: [], links: [], sources: ['src/auth.js'] });
  assert.equal(store.isStale(store.get('purpose')), false);
  fs.writeFileSync(path.join(dir, 'src', 'auth.js'), 'export function login(user) {}\n');
  fs.utimesSync(path.join(dir, 'src', 'auth.js'), new Date(), new Date(Date.now() + 5000));
  assert.equal(store.isStale(store.get('purpose')), true);
});

test('re-expansion keeps written children and drops unused stubs', () => {
  const dir = tmpProject();
  const store = new Store(dir).open();
  store.applyExpansion('features', {
    applicable: true, description: 'v1', links: [], sources: [],
    children: [{ id: 'a', title: 'A', summary: '' }, { id: 'b', title: 'B', summary: '' }],
  });
  store.applyExpansion('a', { applicable: true, description: 'A body', children: [], links: [], sources: [] });
  store.applyExpansion('features', {
    applicable: true, description: 'v2', links: [], sources: [],
    children: [{ id: 'c', title: 'C', summary: '' }],
  });
  assert.deepEqual(store.get('features').children, ['c', 'a']);
  assert.equal(store.has('b'), false);
});

test('not-applicable sections get no children', () => {
  const dir = tmpProject();
  const store = new Store(dir).open();
  store.applyExpansion('interfaces', {
    applicable: false, description: 'A library has no screens.',
    children: [{ id: 'x', title: 'X', summary: '' }], links: [], sources: [],
  });
  assert.equal(store.get('interfaces').status, 'na');
  assert.deepEqual(store.get('interfaces').children, []);
});

test('expander calls the runner once per node, with scan only at top level', async () => {
  const dir = tmpProject();
  const store = new Store(dir).open();
  const scan = scanProject(dir);
  const prompts = [];
  const runner = async ({ prompt }) => {
    prompts.push(prompt);
    return {
      output: { applicable: true, description: 'd', children: [{ id: 'kid', title: 'Kid', summary: 's' }], links: [], sources: [] },
      meta: { costUsd: 0.002, turns: 2 },
    };
  };
  const expander = new Expander({ store, scan, runner });
  await Promise.all([expander.expand('scenarios'), expander.expand('scenarios')]);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /Project scan/);
  assert.match(prompts[0], /README\.md/);
  await expander.expand('scenarios');
  assert.equal(prompts.length, 1, 'written nodes are not re-expanded without force');
  await expander.expand('kid');
  assert.doesNotMatch(prompts[1], /Project scan/);
  assert.match(prompts[1], /Parent description/);
});

test('prompt lists known nodes for reuse', () => {
  const dir = tmpProject();
  const store = new Store(dir).open();
  const prompt = buildExpandPrompt({ store, id: 'data', scan: { text: 'scan' } });
  assert.match(prompt, /5 \[data\]/);
  assert.match(prompt, /1 \[purpose\] Purpose and users/);
  assert.doesNotMatch(prompt, /5 \[data\] Data\n.*5 \[data\]/);
});

test('parseClaudeOutput reads structured output and usage', () => {
  const out = parseClaudeOutput(JSON.stringify({
    type: 'result', subtype: 'success', is_error: false, num_turns: 3, total_cost_usd: 0.012, duration_ms: 9000,
    usage: { input_tokens: 10, cache_read_input_tokens: 100, output_tokens: 50 },
    modelUsage: { 'claude-sonnet-x': {} },
    structured_output: { applicable: true, description: 'ok', children: [], links: [], sources: [] },
  }));
  assert.equal(out.output.description, 'ok');
  assert.equal(out.meta.turns, 3);
  assert.equal(out.meta.inputTokens, 110);
  assert.equal(out.meta.model, 'claude-sonnet-x');

  const fallback = parseClaudeOutput(JSON.stringify({ subtype: 'success', result: 'Here:\n```json\n{"applicable":true,"description":"f","children":[],"links":[],"sources":[]}\n```' }));
  assert.equal(fallback.output.description, 'f');

  assert.throws(() => parseClaudeOutput(JSON.stringify({ subtype: 'error_max_turns', is_error: true, result: '' })), /error_max_turns/);
  assert.throws(() => parseClaudeOutput('not json', { code: 1, stderr: 'boom' }), /boom/);
});

test('claude call is read-only and isolated from memory hooks', () => {
  const args = buildClaudeArgs({ model: 'sonnet', maxTurns: 5, systemPrompt: 'sp', schema: { type: 'object' } });
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Grep,Glob');
  assert.ok(args.includes('--strict-mcp-config'));
  assert.ok(args.includes('--no-session-persistence'));
  const env = claudeEnv({ CLAUDECODE: '1', PATH: '/bin' });
  assert.equal(env.CLAUDE_MEM_INTERNAL, '1');
  assert.equal(env.CLAUDECODE, undefined);
  assert.equal(env.PATH, '/bin');
});

test('rendered page embeds data safely', () => {
  const dir = tmpProject();
  const store = new Store(dir).open();
  store.applyExpansion('purpose', { applicable: true, description: '</script><b>x', children: [], links: [], sources: [] });
  const html = renderHtml(store.snapshot('demo'));
  assert.equal(html.split('</script>').length, 3, 'only the two real closing tags');
  assert.match(html, /<title>demo — spec<\/title>/);
});

test('--lang on an existing spec switches language and renames sections only', () => {
  const dir = tmpProject();
  const first = new Store(dir).open();
  first.applyExpansion('features', {
    applicable: true, description: 'English text', links: [], sources: [],
    children: [{ id: 'sign-in', title: 'Sign in', summary: '' }],
  });
  assert.deepEqual(first.notices, []);

  const store = new Store(dir).open({ language: 'ru' });
  assert.equal(store.config.language, 'ru');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, '.lazyspec', 'config.json'), 'utf8')).language, 'ru');
  assert.equal(store.get('purpose').title, 'Назначение и пользователи');
  assert.equal(store.get('features').title, 'Функции и бизнес-правила');
  assert.equal(store.get('features').description, 'English text', 'written content is kept');
  assert.equal(store.get('sign-in').title, 'Sign in');
  assert.equal(store.notices.length, 1);
  assert.match(store.notices[0], /en → ru/);
  assert.match(store.notices[0], /1 written node\(s\).*features/);

  // Same language again: nothing to report.
  assert.deepEqual(new Store(dir).open({ language: 'ru' }).notices, []);
});

test('expansion prompt treats docs as a map and code as proof', () => {
  const dir = tmpProject();
  const store = new Store(dir).open();
  assert.match(SYSTEM_PROMPT, /code is the source of truth/);
  assert.match(SYSTEM_PROMPT, /never as proof of behavior/);
  const prompt = buildExpandPrompt({ store, id: 'scenarios', scan: { text: 'scan' } });
  assert.match(prompt, /code files that confirm the behavior/);
  assert.match(prompt, /never alone/);
  assert.match(prompt, /No length limit/);
  assert.match(prompt, /not a retelling/);
  assert.match(prompt, /No recap or summary sections/);
  assert.match(prompt, /summary: one line for the outline, at most ~15 words/);
  assert.doesNotMatch(prompt, /At most ~\d+ words/);
});

test('a v1 config moves off its written-in defaults, explicit choices stay', () => {
  const dir = tmpProject();
  fs.mkdirSync(path.join(dir, '.lazyspec'), { recursive: true });
  const cfg = path.join(dir, '.lazyspec', 'config.json');
  fs.writeFileSync(cfg, JSON.stringify({ version: 1, language: 'ru', model: 'sonnet', maxTurns: 15, maxConcurrent: 2 }));
  const store = new Store(dir).open();
  assert.equal(store.config.model, 'sonnet');
  assert.equal(store.config.maxTurns, 40);
  assert.equal(store.config.language, 'ru');
  assert.equal(JSON.parse(fs.readFileSync(cfg, 'utf8')).version, 2);
  assert.match(store.notices.join('\n'), /maxTurns 15 → 40/);
  assert.deepEqual(new Store(dir).open().notices, [], 'migrates once');

  fs.writeFileSync(cfg, JSON.stringify({ version: 1, model: 'haiku', maxTurns: 25 }));
  const custom = new Store(dir).open();
  assert.equal(custom.config.model, 'haiku');
  assert.equal(custom.config.maxTurns, 25);
});

test('nodes written under older rules are stale until rewritten', () => {
  const dir = tmpProject();
  const store = new Store(dir).open();
  store.applyExpansion('purpose', { applicable: true, description: 'from README', children: [], links: [], sources: ['README.md'] });
  assert.equal(store.staleReason(store.get('purpose')), null);
  // What a node written by an earlier lazyspec looks like: no promptVersion.
  const old = store.get('purpose');
  old.meta = { model: 'sonnet' };
  store.save(old);

  const reopened = new Store(dir).open();
  assert.equal(reopened.staleReason(reopened.get('purpose')), 'rules');
  assert.match(reopened.notices.join('\n'), /1 node\(s\) were written under older rules.*purpose/);
  const snap = reopened.snapshot('demo').nodes.find((n) => n.id === 'purpose');
  assert.equal(snap.stale, true);
  assert.equal(snap.staleReason, 'rules');
  assert.equal(reopened.staleReason(reopened.get('scenarios')), null, 'stubs are never stale');

  reopened.applyExpansion('purpose', { applicable: true, description: 'from code', children: [], links: [], sources: ['src/auth.js'] });
  assert.equal(reopened.staleReason(reopened.get('purpose')), null);
});

test('a call that hits the turn limit is retried once with twice the turns', async () => {
  const seen = [];
  const runner = async (args) => {
    seen.push(args.maxTurns);
    if (args.maxTurns < 80) throw new Error('claude failed (error_max_turns): ');
    return { output: { ok: true }, meta: {} };
  };
  const out = await runWithTurnRetry(runner, { maxTurns: 40 });
  assert.deepEqual(seen, [40, 80]);
  assert.deepEqual(out.output, { ok: true });

  const failing = async () => { throw new Error('claude failed (error_max_turns): '); };
  await assert.rejects(runWithTurnRetry(failing, { maxTurns: 40 }), /error_max_turns/);
  const other = async () => { throw new Error('boom'); };
  await assert.rejects(runWithTurnRetry(other, { maxTurns: 40 }), /boom/);
});

test('mentions of a node\'s own parts are not cross-references', () => {
  const dir = tmpProject();
  const store = new Store(dir).open();
  store.applyExpansion('features', {
    applicable: true,
    description: 'Sign-in details in [[sign-in]]; data in [[data]].',
    children: [{ id: 'sign-in', title: 'Sign in', summary: '' }],
    links: [{ id: 'sign-in', why: 'dup' }],
    sources: [],
  });
  assert.deepEqual(store.get('features').children, ['sign-in']);
  assert.deepEqual(store.get('features').links.map((l) => l.id), ['data']);
});

// A runner that writes each section with two parts and each part as a leaf;
// `fail` names nodes whose call throws.
function treeRunner({ fail = [], calls = [] } = {}) {
  return async ({ prompt }) => {
    const id = prompt.match(/^Node to expand: \S+ \[([^\]]+)\]/m)[1];
    calls.push(id);
    await new Promise((r) => setTimeout(r, 1));
    if (fail.includes(id)) throw new Error(`no luck with ${id}`);
    const children = id.includes('-part-') ? [] : [1, 2].map((i) => ({ id: `${id}-part-${i}`, title: `${id} part ${i}`, summary: '' }));
    return { output: { applicable: true, description: 'd', children, links: [], sources: [] }, meta: { costUsd: 0.01 } };
  };
}

test('write all writes every stub and the stubs they create, once each', async () => {
  const dir = tmpProject();
  const store = new Store(dir).open();
  const calls = [];
  const fail = ['purpose-part-1'];
  const progress = [];
  const expander = new Expander({ store, scan: { text: 'scan' }, runner: treeRunner({ fail, calls }) });
  const job = expander.buildAll({ onProgress: () => progress.push(1) });
  assert.equal(expander.buildAll(), job, 'a second press joins the running job');
  assert.equal(expander.buildStatus().running, true);
  await job.done;

  const status = expander.buildStatus();
  assert.equal(status.running, false);
  assert.equal(status.reason, 'done');
  assert.equal(status.written, SECTION_IDS.length * 3 - 1);
  assert.equal(status.failed, 1);
  assert.equal(status.left, 1, 'only the failed node is still a stub');
  assert.equal(calls.length, new Set(calls).size, 'no node is tried twice');
  assert.deepEqual(calls.slice(0, SECTION_IDS.length), SECTION_IDS, 'sections first, in order');
  assert.ok(Math.abs(status.costUsd - status.written * 0.01) < 1e-9);
  assert.equal(progress.length, calls.length + 1);
});

test('write all stops on request and pauses at its limit', async () => {
  const store = new Store(tmpProject()).open();
  const expander = new Expander({ store, scan: { text: 'scan' }, runner: treeRunner() });
  const job = expander.buildAll();
  expander.stopBuild();
  await job.done;
  assert.equal(expander.buildStatus().reason, 'stopped');
  assert.ok(job.written <= store.config.maxConcurrent, 'only the calls already started finish');

  const limited = expander.buildAll({ limit: 3 });
  await limited.done;
  assert.equal(expander.buildStatus().reason, 'limit');
  assert.equal(limited.written, 3);
});
