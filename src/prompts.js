import { languageName } from './sections.js';
import { truncate } from './util.js';

export const SYSTEM_PROMPT = `You are lazyspec. You document a software project as a behavioral specification, one node at a time, on demand.
A behavioral spec says what the system does for its users and clients: behavior, rules, states, inputs and outcomes. It does not describe code structure; code appears only in "sources".
You have read-only file tools and run in the project root. Be economical: locate with Glob/Grep, then Read only the ranges you need. Stop reading as soon as you can describe the node accurately.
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
    lines.push('', `Parent description (${parent.title}):`, truncate(parent.description || parent.summary, 800));
    const siblings = (parent.children ?? []).filter((c) => c !== id).map((c) => store.get(c)).filter(Boolean);
    if (siblings.length) {
      lines.push('Siblings (do not repeat their content):', ...siblings.map((s) => `- [${s.id}] ${s.title}`));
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
    '- description: the behavior of this node, concrete and checkable (states, rules, limits, who/when). At most ~180 words, short paragraphs or "- " bullet lines. You may reference known nodes inline as [[id]].',
    '- children: 0–8 narrower behaviors that together cover this node completely, without overlapping siblings. Empty if the node is atomic. id is a new English kebab-case id, or an existing id when it is the same thing.',
    '- links: 0–6 cross-references to related behaviors elsewhere in the spec, each with a short "why". Prefer existing ids. For a target not in the list, also give title, summary and parent (an existing id where it belongs).',
    '- sources: repo-relative paths of the files you actually used.',
  );
  return lines.join('\n');
}
