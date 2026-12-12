// The Claude subscription quota, as Claude Code itself reports it: every
// `claude -p` call in stream-json mode emits `rate_limit_event` messages with
// the utilization of the window that binds right now (five hours, seven
// days, ...). lazyspec keeps the latest value per window, so the page can show
// how much a big run has eaten. Nothing is asked for it separately except an
// explicit probe: one tiny Haiku call with no tools.

import fs from 'node:fs';
import path from 'node:path';
import { runClaude } from './llm.js';

const PROBE = {
  prompt: 'Reply with just: ok',
  systemPrompt: 'Reply with just: ok',
  model: 'haiku',
  maxTurns: 1,
  tools: '',
  schema: null,
};

export class Quota {
  constructor({ file, runner = runClaude, cwd, log = () => {} } = {}) {
    this.file = file;
    this.runner = runner;
    this.cwd = cwd;
    this.log = log;
    this.windows = {};
    this.status = null;
    this.updatedAt = null;
    this.probing = null;
    this.load();
  }

  load() {
    if (!this.file || !fs.existsSync(this.file)) return;
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.windows = saved.windows || {};
      this.status = saved.status || null;
      this.updatedAt = saved.updatedAt || null;
    } catch {
      // A broken cache file only means "unknown".
    }
  }

  save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify({ windows: this.windows, status: this.status, updatedAt: this.updatedAt }));
  }

  // `infos`: the `rate_limit_info` objects of one call, oldest first.
  update(infos) {
    if (!infos || !infos.length) return;
    for (const info of infos) {
      const windows = { ...(info.unifiedWindows || {}) };
      if (info.rateLimitType && !windows[info.rateLimitType]) {
        windows[info.rateLimitType] = { status: info.status, resetsAt: info.resetsAt, utilization: info.utilization };
      }
      for (const [name, w] of Object.entries(windows)) {
        this.windows[name] = {
          utilization: typeof w.utilization === 'number' ? w.utilization : this.windows[name]?.utilization ?? null,
          resetsAt: w.resetsAt ?? null,
          status: w.status ?? null,
        };
      }
      this.status = info.status ?? this.status;
    }
    this.updatedAt = Date.now();
    this.save();
  }

  // Wraps a runner so that every call, successful or not, updates the quota.
  track(runner) {
    return async (args) => {
      try {
        const result = await runner(args);
        this.update(result.meta?.rateLimits);
        return result;
      } catch (e) {
        this.update(e.rateLimits);
        throw e;
      }
    };
  }

  // One minimal call, only to learn the current quota.
  probe() {
    if (!this.probing) {
      this.probing = this.track(this.runner)({ ...PROBE, cwd: this.cwd, requireOutput: false })
        .then(() => this.log('quota checked'), (e) => this.log(`quota check failed: ${e.message}`))
        .finally(() => { this.probing = null; });
    }
    return this.probing;
  }

  isStale(maxAgeMs) {
    return !this.updatedAt || Date.now() - this.updatedAt > maxAgeMs;
  }

  snapshot(now = Date.now()) {
    const windows = Object.entries(this.windows)
      // A window that has reset since we last heard says nothing any more.
      .filter(([, w]) => !w.resetsAt || w.resetsAt * 1000 > now)
      .map(([name, w]) => ({ name, ...w }));
    return { windows, status: this.status, updatedAt: this.updatedAt, probing: Boolean(this.probing) };
  }
}

// True when a failed call was refused because the quota ran out.
export function isQuotaError(e) {
  if ((e?.rateLimits || []).some((i) => i.status === 'rejected')) return true;
  return /usage limit|rate.?limit|\b429\b/i.test(String(e?.message || ''));
}
