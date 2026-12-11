// On-disk spec: one JSON file per node under <cacheDir>/nodes/, so teammates
// expanding different nodes never touch the same file.
//
// Node shape:
//   id, parent (null for top-level sections), title, summary,
//   status: 'stub' | 'expanded' | 'na',
//   description, children: [id], links: [{ id, why }],
//   sources: [repo-relative paths], sourceHash, meta: { model, costUsd, ... }

import fs from 'node:fs';
import path from 'node:path';
import { SECTIONS, SECTION_IDS, sectionText } from './sections.js';
import { sha1, slugify } from './util.js';
import { PROMPT_VERSION } from './prompts.js';

// Room to read all the code a node needs. Sonnet under the code-only rules
// was as accurate as Opus on a test node at a sixth of the cost; `--model
// opus` is there for sections that deserve it.
export const DEFAULT_CONFIG = {
  version: 2,
  language: 'en',
  model: 'sonnet',
  maxTurns: 40,
  maxConcurrent: 2,
};

// Version 1 wrote its defaults into every config; those were never a choice.
const V1_DEFAULTS = { maxTurns: 15 };

const CACHE_GITIGNORE = 'spec.html\ntmp/\n';

export class Store {
  constructor(projectDir, cacheDir) {
    this.projectDir = path.resolve(projectDir);
    this.dir = path.resolve(this.projectDir, cacheDir ?? '.lazyspec');
    this.nodesDir = path.join(this.dir, 'nodes');
    this.nodes = new Map();
    this.config = { ...DEFAULT_CONFIG };
    this.fileHashCache = new Map();
  }

  // Creates the cache layout on first run and loads everything.
  // `initialConfig` is only written when no config exists yet.
  open(initialConfig = {}) {
    fs.mkdirSync(this.nodesDir, { recursive: true });
    const configPath = path.join(this.dir, 'config.json');
    this.notices = [];
    let languageChangedFrom = null;
    if (fs.existsSync(configPath)) {
      this.config = { ...DEFAULT_CONFIG, ...JSON.parse(fs.readFileSync(configPath, 'utf8')) };
      if ((this.config.version ?? 1) < 2) {
        const moved = [];
        for (const [key, old] of Object.entries(V1_DEFAULTS)) {
          if (this.config[key] === old) {
            this.config[key] = DEFAULT_CONFIG[key];
            moved.push(`${key} ${old} → ${DEFAULT_CONFIG[key]}`);
          }
        }
        this.config.version = DEFAULT_CONFIG.version;
        writeJson(configPath, this.config);
        if (moved.length) this.notices.push(`Config updated to the new defaults: ${moved.join(', ')}.`);
      }
      if (initialConfig.language && initialConfig.language !== this.config.language) {
        languageChangedFrom = this.config.language;
        this.config.language = initialConfig.language;
        writeJson(configPath, this.config);
      }
    } else {
      this.config = { ...DEFAULT_CONFIG, ...initialConfig };
      writeJson(configPath, this.config);
    }
    const gitignore = path.join(this.dir, '.gitignore');
    if (!fs.existsSync(gitignore)) fs.writeFileSync(gitignore, CACHE_GITIGNORE);

    this.nodes.clear();
    for (const f of fs.readdirSync(this.nodesDir)) {
      if (!f.endsWith('.json')) continue;
      const node = JSON.parse(fs.readFileSync(path.join(this.nodesDir, f), 'utf8'));
      this.nodes.set(node.id, node);
    }
    for (const section of SECTIONS) {
      const { title, summary } = sectionText(section, this.config.language);
      const existing = this.nodes.get(section.id);
      if (!existing) {
        this.save(newStub(section.id, null, title, summary));
      } else if (languageChangedFrom && (existing.title !== title || existing.summary !== summary)) {
        // Section titles are fixed text, so they can follow the language for free.
        existing.title = title;
        existing.summary = summary;
        this.save(existing);
      }
    }
    if (languageChangedFrom) this.notices.push(this.languageNotice(languageChangedFrom));
    const outdated = [...this.nodes.values()].filter((n) => this.staleReason(n) === 'rules');
    if (outdated.length) {
      this.notices.push(`${outdated.length} node(s) were written under older rules (docs could count as proof) and are marked stale: ${outdated.map((n) => n.id).join(', ')}. They are rewritten when you click "Rewrite" (or \`lazyspec expand <id> --force\`).`);
    }
    return this;
  }

  languageNotice(from) {
    const sectionIds = new Set(SECTION_IDS);
    const written = [...this.nodes.values()].filter((n) => n.status !== 'stub');
    const stubs = [...this.nodes.values()].filter((n) => n.status === 'stub' && !sectionIds.has(n.id));
    const lines = [`Spec language changed: ${from} → ${this.config.language}. Section titles were updated.`];
    if (written.length) {
      lines.push(`${written.length} written node(s) are still in "${from}": ${written.map((n) => n.id).join(', ')}.`);
      lines.push('Rewrite one with `lazyspec expand <id> --force` (or "Rewrite" on the page).');
    }
    if (stubs.length) {
      lines.push(`${stubs.length} unwritten sub-item title(s) stay in "${from}" until their parent is rewritten.`);
    }
    return lines.join('\n');
  }

  get(id) {
    return this.nodes.get(id);
  }

  has(id) {
    return this.nodes.has(id);
  }

  save(node) {
    this.nodes.set(node.id, node);
    writeJson(path.join(this.nodesDir, `${node.id}.json`), node);
  }

  remove(id) {
    this.nodes.delete(id);
    fs.rmSync(path.join(this.nodesDir, `${id}.json`), { force: true });
  }

  roots() {
    return SECTION_IDS.filter((id) => this.nodes.has(id));
  }

  ancestors(id) {
    const chain = [];
    const seen = new Set();
    let cur = this.nodes.get(id);
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift(cur);
      cur = cur.parent ? this.nodes.get(cur.parent) : undefined;
    }
    return chain;
  }

  topSection(id) {
    return this.ancestors(id)[0]?.id ?? SECTION_IDS[SECTION_IDS.length - 1];
  }

  numbers() {
    const numbers = new Map();
    const visit = (id, prefix) => {
      if (numbers.has(id)) return;
      numbers.set(id, prefix);
      const node = this.nodes.get(id);
      (node?.children ?? []).forEach((child, i) => {
        if (this.nodes.has(child)) visit(child, `${prefix}.${i + 1}`);
      });
    };
    this.roots().forEach((id, i) => visit(id, String(i + 1)));
    return numbers;
  }

  // Known nodes for the prompt, nearest section first, capped.
  catalog(forId, limit = 400) {
    const numbers = this.numbers();
    const section = this.topSection(forId);
    const all = [...this.nodes.values()].filter((n) => numbers.has(n.id));
    all.sort((a, b) => {
      const sa = this.topSection(a.id) === section ? 0 : 1;
      const sb = this.topSection(b.id) === section ? 0 : 1;
      return sa - sb || compareNumbers(numbers.get(a.id), numbers.get(b.id));
    });
    return all.slice(0, limit).map((n) => ({ id: n.id, number: numbers.get(n.id), title: n.title }));
  }

  // --- staleness -----------------------------------------------------------

  fileHash(rel) {
    const abs = path.join(this.projectDir, rel);
    let stat;
    try {
      stat = fs.statSync(abs);
    } catch {
      return 'missing';
    }
    if (stat.isDirectory()) return 'dir';
    const key = `${stat.mtimeMs}:${stat.size}`;
    const cached = this.fileHashCache.get(abs);
    if (cached?.key === key) return cached.hash;
    const hash = sha1(fs.readFileSync(abs));
    this.fileHashCache.set(abs, { key, hash });
    return hash;
  }

  hashSources(sources) {
    if (!sources?.length) return null;
    return sha1([...sources].sort().map((s) => `${s}:${this.fileHash(s)}`).join('\n'));
  }

  // null when the node can be trusted; 'rules' when it was written under older
  // writing rules; 'sources' when its source files changed since.
  staleReason(node) {
    if (node.status === 'stub') return null;
    if ((node.meta?.promptVersion ?? 1) < PROMPT_VERSION) return 'rules';
    if (!node.sourceHash) return null;
    return this.hashSources(node.sources) !== node.sourceHash ? 'sources' : null;
  }

  isStale(node) {
    return this.staleReason(node) !== null;
  }

  normalizeSources(sources) {
    const out = [];
    for (const s of sources ?? []) {
      if (typeof s !== 'string' || !s.trim()) continue;
      const abs = path.resolve(this.projectDir, s.trim().replace(/:\d+(-\d+)?$/, ''));
      const rel = path.relative(this.projectDir, abs);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
      if (!fs.existsSync(abs)) continue;
      const posix = rel.split(path.sep).join('/');
      if (!out.includes(posix)) out.push(posix);
    }
    return out;
  }

  // --- expansion -----------------------------------------------------------

  // Merges one LLM answer into the graph. Returns the ids of changed nodes.
  applyExpansion(id, result, meta = {}) {
    const node = this.nodes.get(id);
    if (!node) throw new Error(`Unknown node: ${id}`);
    const changed = new Set([id]);
    const ancestorIds = new Set(this.ancestors(id).map((n) => n.id));

    const previousChildren = node.children ?? [];
    const links = new Map();
    const addLink = (targetId, why) => {
      if (targetId === id || links.has(targetId)) return;
      links.set(targetId, { id: targetId, why: String(why ?? '').trim() });
    };

    node.status = result.applicable === false ? 'na' : 'expanded';
    node.description = String(result.description ?? '').trim();
    node.sources = this.normalizeSources(result.sources);
    node.sourceHash = this.hashSources(node.sources);
    node.meta = { ...meta, promptVersion: PROMPT_VERSION, expandedAt: new Date().toISOString() };

    const children = [];
    if (node.status === 'expanded') {
      for (const c of result.children ?? []) {
        if (!c?.title) continue;
        const childId = slugify(c.id || c.title);
        if (childId === id || ancestorIds.has(childId)) continue;
        const existing = this.nodes.get(childId);
        if (existing && existing.parent !== id) {
          // Already lives elsewhere: reference it instead of duplicating it.
          addLink(childId, c.summary);
          continue;
        }
        if (!existing) {
          this.save(newStub(childId, id, c.title, c.summary));
        } else if (existing.status === 'stub') {
          existing.title = String(c.title).trim();
          existing.summary = String(c.summary ?? '').trim();
          this.save(existing);
        }
        changed.add(childId);
        if (!children.includes(childId)) children.push(childId);
      }
    }

    // Re-expansion: keep previously expanded children (their content cost
    // tokens) and stubs that other nodes still link to; drop the rest.
    for (const old of previousChildren) {
      if (children.includes(old)) continue;
      const oldNode = this.nodes.get(old);
      if (!oldNode) continue;
      if (oldNode.status !== 'stub' || this.isLinkedFrom(old, id)) {
        children.push(old);
      } else {
        this.remove(old);
        changed.add(old);
      }
    }
    node.children = children;

    for (const l of result.links ?? []) {
      if (!l?.id && !l?.title) continue;
      const targetId = slugify(l.id || l.title);
      if (targetId === id) continue;
      if (!this.nodes.has(targetId)) {
        if (!l.title) continue;
        const parentId = l.parent && this.nodes.has(slugify(l.parent)) ? slugify(l.parent) : this.topSection(id);
        const parent = parentId === id ? node : this.nodes.get(parentId);
        this.save(newStub(targetId, parent.id, l.title, l.summary));
        parent.children = [...(parent.children ?? []), targetId];
        if (parent !== node) this.save(parent);
        changed.add(targetId);
        changed.add(parent.id);
      }
      addLink(targetId, l.why);
    }

    // [[id]] references inside the description also count as links.
    for (const m of node.description.matchAll(/\[\[([a-z0-9-]+)\]\]/g)) {
      if (this.nodes.has(m[1])) addLink(m[1], '');
    }

    // A node's own parts are already listed as parts; [[id]] mentions of them
    // in the text are not cross-references.
    const own = new Set(node.children ?? []);
    node.links = [...links.values()].filter((l) => !own.has(l.id));
    this.save(node);
    return [...changed];
  }

  isLinkedFrom(targetId, exceptId) {
    for (const n of this.nodes.values()) {
      if (n.id !== exceptId && n.links?.some((l) => l.id === targetId)) return true;
    }
    return false;
  }

  // Everything the page needs, with derived fields.
  snapshot(projectName) {
    const numbers = this.numbers();
    const nodes = [...this.nodes.values()]
      .filter((n) => numbers.has(n.id))
      .map((n) => {
        const staleReason = this.staleReason(n);
        return { ...n, number: numbers.get(n.id), stale: staleReason !== null, staleReason };
      });
    nodes.sort((a, b) => compareNumbers(a.number, b.number));
    return {
      project: projectName,
      language: this.config.language,
      model: this.config.model,
      roots: this.roots(),
      nodes,
    };
  }
}

function newStub(id, parent, title, summary) {
  return {
    id,
    parent,
    title: String(title ?? id).trim(),
    summary: String(summary ?? '').trim(),
    status: 'stub',
    description: '',
    children: [],
    links: [],
    sources: [],
    sourceHash: null,
  };
}

function writeJson(file, data) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

export function compareNumbers(a = '', b = '') {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? -1) - (pb[i] ?? -1);
    if (d !== 0) return d;
  }
  return 0;
}
