import { buildExpandPrompt, NODE_SCHEMA, SYSTEM_PROMPT } from './prompts.js';
import { runClaude, runWithTurnRetry } from './llm.js';
import { isQuotaError } from './quota.js';

// One "write everything" run writes at most this many nodes; pressing the
// button again continues. A guard against a spec that keeps growing, not a
// quota policy.
export const BUILD_LIMIT = 200;

// Serializes LLM work: one in-flight call per node, a few calls at most overall.
export class Expander {
  constructor({ store, scan, runner = runClaude, log = () => {} }) {
    this.store = store;
    this.scan = scan;
    this.runner = runner;
    this.log = log;
    this.inFlight = new Map();
    this.queue = [];
    this.running = 0;
    this.build = null;
  }

  expand(id, { force = false } = {}) {
    const node = this.store.get(id);
    if (!node) return Promise.reject(new Error(`Unknown node: ${id}`));
    if (node.status !== 'stub' && !force) return Promise.resolve([]);
    if (this.inFlight.has(id)) return this.inFlight.get(id);
    const promise = new Promise((resolve, reject) => {
      this.queue.push({ id, resolve, reject });
      this.pump();
    }).finally(() => this.inFlight.delete(id));
    this.inFlight.set(id, promise);
    return promise;
  }

  pending() {
    return [...this.inFlight.keys()];
  }

  // Writes every stub, then the stubs those create, until none is left, the
  // run is stopped, or BUILD_LIMIT nodes were started. Runs in the background;
  // `buildStatus()` reports progress. A node that fails is not tried again in
  // the same run. A pause starts nothing new until resumed; when the quota
  // runs out the run pauses by itself and the refused node is retried on resume.
  buildAll({ limit = BUILD_LIMIT, onProgress = () => {} } = {}) {
    if (this.build?.running) return this.build;
    const job = {
      running: true, stopping: false, paused: false, pauseReason: null, limit, started: 0, written: 0, failed: [],
      costUsd: 0, startedAt: Date.now(), finishedAt: null, reason: null, wake: () => {},
    };
    this.build = job;
    this.log('write all: started');
    job.done = this.runBuild(job, onProgress);
    return job;
  }

  stopBuild() {
    if (this.build?.running) {
      this.build.stopping = true;
      this.build.wake();
      this.log('write all: stopping after the nodes already being written');
    }
  }

  pauseBuild(reason = 'user') {
    const job = this.build;
    if (!job?.running || job.paused) return;
    job.paused = true;
    job.pauseReason = reason;
    this.log(`write all: paused (${reason === 'quota' ? 'quota ran out' : 'by request'})`);
  }

  resumeBuild() {
    const job = this.build;
    if (!job?.running || !job.paused) return;
    job.paused = false;
    job.pauseReason = null;
    job.wake();
    this.log('write all: resumed');
  }

  buildStatus() {
    if (!this.build) return null;
    const { running, stopping, paused, pauseReason, limit, written, failed, costUsd, startedAt, finishedAt, reason } = this.build;
    return {
      running, stopping, paused, pauseReason, limit, written, failed: failed.length, costUsd, startedAt, finishedAt, reason,
      inFlight: this.inFlight.size,
      left: this.stubs().length,
    };
  }

  // Stubs in outline order: earlier sections and shallower items first.
  stubs() {
    const numbers = this.store.numbers();
    const key = (id) => (numbers.get(id) ?? '999').split('.').map(Number);
    const order = (a, b) => {
      const x = key(a);
      const y = key(b);
      if (x.length !== y.length) return x.length - y.length;
      for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
      return 0;
    };
    return [...this.store.nodes.values()].filter((n) => n.status === 'stub').map((n) => n.id).sort(order);
  }

  async runBuild(job, onProgress) {
    const tried = new Set();
    const active = new Set();
    const width = () => Math.max(1, this.store.config.maxConcurrent ?? 2);
    for (;;) {
      while (!job.stopping && !job.paused && active.size < width() && job.started < job.limit) {
        const id = this.stubs().find((s) => !tried.has(s));
        if (!id) break;
        tried.add(id);
        job.started++;
        const p = this.expand(id)
          .then(() => {
            job.written++;
            job.costUsd += this.store.get(id)?.meta?.costUsd ?? 0;
          }, (e) => {
            if (isQuotaError(e)) {
              // Not the node's fault: try it again after the pause.
              tried.delete(id);
              job.started--;
              this.pauseBuild('quota');
            } else {
              job.failed.push({ id, error: String(e.message || e) });
            }
            this.log(`write all: ${id} failed: ${e.message || e}`);
          })
          .finally(() => {
            active.delete(p);
            onProgress();
          });
        active.add(p);
      }
      const woken = new Promise((r) => { job.wake = r; });
      if (!active.size) {
        if (!job.paused || job.stopping) break;
        onProgress();
        await woken; // paused with nothing in flight: wait for resume or stop
        continue;
      }
      await Promise.race([...active, woken]);
    }
    const left = this.stubs().some((s) => !tried.has(s));
    job.reason = job.stopping ? 'stopped' : job.started >= job.limit && left ? 'limit' : 'done';
    job.running = false;
    job.stopping = false;
    job.paused = false;
    job.finishedAt = Date.now();
    this.log(`write all: ${job.reason}, ${job.written} written, ${job.failed.length} failed, ~$${job.costUsd.toFixed(2)}`);
    onProgress();
  }

  pump() {
    const limit = Math.max(1, this.store.config.maxConcurrent ?? 2);
    while (this.running < limit && this.queue.length > 0) {
      const job = this.queue.shift();
      this.running++;
      this.run(job.id)
        .then(job.resolve, job.reject)
        .finally(() => {
          this.running--;
          this.pump();
        });
    }
  }

  async run(id) {
    const { store } = this;
    const prompt = buildExpandPrompt({ store, id, scan: this.scan });
    const started = Date.now();
    this.log(`expanding ${id}…`);
    const { output, meta } = await runWithTurnRetry(this.runner, {
      cwd: store.projectDir,
      prompt,
      systemPrompt: SYSTEM_PROMPT,
      schema: NODE_SCHEMA,
      model: store.config.model,
      maxTurns: store.config.maxTurns,
    }, (msg) => this.log(`${id}: ${msg}`));
    const changed = store.applyExpansion(id, output, meta);
    const cost = meta.costUsd != null ? `, ~$${meta.costUsd.toFixed(3)}` : '';
    this.log(`expanded ${id} in ${((Date.now() - started) / 1000).toFixed(1)}s (${meta.turns ?? '?'} turns${cost})`);
    return changed;
  }
}
