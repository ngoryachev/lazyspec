import { languageName } from './sections.js';
import { truncate } from './util.js';

// Bump when the writing rules change in a way that makes earlier nodes
// untrustworthy: nodes written under an older version are shown as stale.
// 2: behavior must be confirmed by code (docs are only a map); no length caps.
export const PROMPT_VERSION = 2;

export const SYSTEM_PROMPT = `You are lazyspec. You document a software project as a behavioral specification, one node at a time, on demand.
A behavioral spec says what the system does for its users and clients: behavior, rules, states, inputs and outcomes. It does not describe code structure; code appears only in "sources".
The spec is a projection of the code: the code is the source of truth. Documentation (README, docs/, comments) may be outdated; use it only as a map to find where behavior lives, never as proof of behavior.
Every behavior you state must be confirmed by code you actually read. If the docs claim something you cannot find in the code, do not state it as behavior: mention briefly that it is documented but not found in code.
Accuracy and completeness matter more than speed or tokens. You have read-only file tools and run in the project root. Locate with Glob/Grep, then read all the code that implements this node's scope: entry points, branches, defaults, limits, error paths. Do not read code unrelated to this node.
Never invent behavior. If the code does not show something, say so briefly or put it under open questions.
Answer only with the structured output.`;

export const NODE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['applicable', 'description', 'children', 'links', 'sources'],
  properties: {
    applicable: { type: 'boolean' },
    description: { type: 'string' },
    children: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'title', 'summary'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          summary: { type: 'string' },
        },
      },
    },
    links: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'why'],
        properties: {
          id: { type: 'string' },
          why: { type: 'string' },
          title: { type: 'string' },
          summary: { type: 'string' },
          parent: { type: 'string' },
        },
      },
    },
    sources: { type: 'array', items: { type: 'string' } },
  },
};

export function buildExpandPrompt({ store, id, scan }) {
  const node = store.get(id);
  const numbers = store.numbers();
  const chain = store.ancestors(id);
  const parent = node.parent ? store.get(node.parent) : null;
  const language = languageName(store.config.language);

  const lines = [
    `Spec language: ${language}. Write every title, summary and description in ${language}; ids stay English kebab-case.`,
    '',
    `Node to expand: ${numbers.get(id)} [${id}] "${node.title}"${node.summary ? ` — ${node.summary}` : ''}`,
    `Path: ${chain.map((n) => `${numbers.get(n.id)} ${n.title}`).join(' > ')}`,
  ];

  if (parent) {
    lines.push('', `Parent description (${parent.title}):`, truncate(parent.description || parent.summary, 6000));
    const siblings = (parent.children ?? []).filter((c) => c !== id).map((c) => store.get(c)).filter(Boolean);
    if (siblings.length) {
      lines.push('Siblings (do not repeat their content):', ...siblings.map((s) => `- [${s.id}] ${s.title}${s.summary ? ` — ${s.summary}` : ''}`));
    }
    const hints = chain.flatMap((n) => n.sources ?? []);
    if (hints.length) lines.push(`Files the parent nodes were written from: ${[...new Set(hints)].slice(0, 30).join(', ')}`);
  } else {
    lines.push('', 'This is a top-level section. Project scan (no file contents were read yet):', scan.text);
  }

  const catalog = store.catalog(id).filter((c) => c.id !== id);
  lines.push(
    '',
    'Known spec nodes. Reuse these ids in links and children instead of creating duplicates:',
    ...catalog.map((c) => `${c.number} [${c.id}] ${c.title}`),
    '',
    'Return:',
    '- applicable: false only if this node does not apply to this project at all; then description is one sentence saying why, and children/links are empty.',
    '- description: the behavior of this node, concrete and checkable (states, rules, defaults, limits, errors, who/when), complete for its scope: every option, rule and outcome the code implements here is either stated or covered by a child. No length limit; the length comes from facts, never from repetition: short paragraphs, **bold** labels and "- " bullet lines. Describe the node at its own level and move separable behaviors into children rather than dropping them. What a child covers gets one line here with its [[id]], not a retelling. No recap or summary sections. Behavior that belongs to another section gets a link, not a description here. You may reference known nodes inline as [[id]].',
    '- children: narrower behaviors that together cover this node completely, without overlapping siblings; as many as the code has (usually 0–12). Empty if the node is atomic. id is a new English kebab-case id, or an existing id when it is the same thing. title: a few words. summary: one line for the outline, at most ~15 words.',
    '- links: cross-references to related behaviors elsewhere in the spec, each with a short "why"; only real dependencies. Prefer existing ids. For a target not in the list, also give title, summary (at most ~15 words) and parent (an existing id where it belongs).',
    '- sources: repo-relative paths of the code files that confirm the behavior you describe. Documentation files may be added only alongside code, never alone, unless applicable is false.',
  );
  return lines.join('\n');
}
