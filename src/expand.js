import { buildExpandPrompt, NODE_SCHEMA, SYSTEM_PROMPT } from './prompts.js';
import { runClaude, runWithTurnRetry } from './llm.js';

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
