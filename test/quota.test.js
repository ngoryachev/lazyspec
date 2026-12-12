// Subscription quota from Claude Code's rate_limit_event messages, and the
// pause of "Write all" (by hand, or by itself when the quota runs out).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Expander } from '../src/expand.js';
import { parseClaudeOutput, buildClaudeArgs } from '../src/llm.js';
import { Quota, isQuotaError } from '../src/quota.js';

const tmpDirs = [];
after(() => tmpDirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lazyspec-quota-'));
  tmpDirs.push(dir);
  return dir;
}

const inAnHour = Math.floor(Date.now() / 1000) + 3600;
const limitEvent = (utilization, status = 'allowed', name = 'seven_day') => ({
  type: 'rate_limit_event',
  rate_limit_info: { status, resetsAt: inAnHour, rateLimitType: name, unifiedWindows: { [name]: { utilization, resetsAt: inAnHour, status } } },
});
const lines = (...messages) => messages.map((m) => JSON.stringify(m)).join('\n');

test('stream-json output gives the result and the quota events', () => {
  const out = parseClaudeOutput(lines(
    { type: 'system', subtype: 'init' },
    limitEvent(0.69),
    { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01, num_turns: 2, structured_output: { a: 1 } },
  ));
  assert.deepEqual(out.output, { a: 1 });
  assert.equal(out.meta.rateLimits[0].unifiedWindows.seven_day.utilization, 0.69);

  assert.throws(() => parseClaudeOutput(lines(
    limitEvent(1, 'rejected'),
    { type: 'result', subtype: 'success', is_error: true, result: "You've hit your usage limit" },
  )), (e) => e.rateLimits[0].status === 'rejected' && isQuotaError(e));

  const probe = parseClaudeOutput(lines({ type: 'result', subtype: 'success', result: 'ok' }), { requireOutput: false });
  assert.equal(probe.output, null);
});

test('claude args ask for stream-json; the probe has no schema and no tools', () => {
  const args = buildClaudeArgs({ maxTurns: 1, systemPrompt: 's', schema: null, tools: '' });
  assert.deepEqual(args.slice(0, 4), ['-p', '--output-format', 'stream-json', '--verbose']);
  assert.ok(!args.includes('--json-schema'));
  assert.equal(args[args.indexOf('--tools') + 1], '');
  assert.ok(!args.includes('--allowedTools'));
});

test('quota keeps the latest value per window, survives restarts, forgets reset windows', async () => {
  const file = path.join(tmpDir(), 'tmp', 'quota.json');
  const quota = new Quota({ file });
  assert.deepEqual(quota.snapshot().windows, []);
  assert.ok(quota.isStale(1000));

  const runner = quota.track(async () => ({ output: {}, meta: { rateLimits: [limitEvent(0.5).rate_limit_info, limitEvent(0.2, 'allowed', 'five_hour').rate_limit_info] } }));
  await runner({});
  const failing = quota.track(async () => { throw Object.assign(new Error('x'), { rateLimits: [limitEvent(0.71).rate_limit_info] }); });
  await assert.rejects(failing({}));

  const again = new Quota({ file });
  const byName = Object.fromEntries(again.snapshot().windows.map((w) => [w.name, w.utilization]));
  assert.deepEqual(byName, { seven_day: 0.71, five_hour: 0.2 });
  assert.ok(!again.isStale(60_000));
  assert.deepEqual(again.snapshot(Date.now() + 2 * 3600 * 1000).windows, [], 'windows past their reset are dropped');

  let calls = 0;
  const probing = new Quota({ runner: async (args) => { calls++; assert.equal(args.model, 'haiku'); return { output: null, meta: { rateLimits: [limitEvent(0.3).rate_limit_info] } }; } });
  await Promise.all([probing.probe(), probing.probe()]);
  assert.equal(calls, 1, 'one probe at a time');
  assert.equal(probing.snapshot().windows[0].utilization, 0.3);
});

function leafRunner({ refuse = () => false } = {}) {
  return async ({ prompt }) => {
    const id = prompt.match(/^Node to expand: \S+ \[([^\]]+)\]/m)[1];
    await new Promise((r) => setTimeout(r, 2));
    if (refuse(id)) throw Object.assign(new Error('usage limit'), { rateLimits: [limitEvent(1, 'rejected').rate_limit_info] });
    return { output: { applicable: true, description: 'd', children: [], links: [], sources: [] }, meta: { costUsd: 0.01 } };
  };
}

test('write all pauses, resumes, and pauses by itself when the quota runs out', async () => {
  const store = new Store(tmpDir()).open();
  const expander = new Expander({ store, scan: { text: 's' }, runner: leafRunner() });
  const job = expander.buildAll();
  expander.pauseBuild();
  await new Promise((r) => setTimeout(r, 30));
  const paused = expander.buildStatus();
  assert.equal(paused.running, true);
  assert.equal(paused.paused, true);
  assert.equal(paused.inFlight, 0);
  assert.equal(paused.written, 2, 'only the calls already started finished');
  expander.resumeBuild();
  await job.done;
  assert.equal(expander.buildStatus().reason, 'done');
  assert.equal(expander.buildStatus().written, 8);

  let out = true;
  const store2 = new Store(tmpDir()).open();
  const quotaRun = new Expander({ store: store2, scan: { text: 's' }, runner: leafRunner({ refuse: (id) => out && id === 'features' }) });
  const job2 = quotaRun.buildAll();
  for (let i = 0; i < 100 && !quotaRun.buildStatus().paused; i++) await new Promise((r) => setTimeout(r, 5));
  const status = quotaRun.buildStatus();
  assert.equal(status.pauseReason, 'quota');
  assert.equal(status.failed, 0, 'a refusal is not the node\'s failure');
  out = false;
  quotaRun.resumeBuild();
  await job2.done;
  assert.equal(store2.get('features').status, 'expanded', 'the refused node is retried after resume');
  assert.equal(quotaRun.buildStatus().left, 0);

  const store3 = new Store(tmpDir()).open();
  const stopped = new Expander({ store: store3, scan: { text: 's' }, runner: leafRunner() });
  const job3 = stopped.buildAll();
  stopped.pauseBuild();
  await new Promise((r) => setTimeout(r, 30));
  stopped.stopBuild();
  await job3.done;
  assert.equal(stopped.buildStatus().reason, 'stopped', 'stop also ends a paused run');
});
