// The context of one spec node as markdown: its path, text, neighbours and
// source files. Shared by the page (render.js inlines this file into the page
// script, dropping `export`) and the server (Ask prompts), so both describe a
// node the same way. Works on snapshot nodes: a Map of id → node with
// `number` and `stale` already filled in. Plain functions only, no imports.

export function nodeContext(nodes, id) {
  const n = nodes.get(id);
  if (!n) return '';
  const chain = [];
  for (let cur = n; cur; cur = cur.parent ? nodes.get(cur.parent) : null) chain.unshift(cur);
  const ref = (x) => `${x.number} ${x.title}`;

  const lines = [`Path: ${chain.map(ref).join(' › ')}`, `Node id: ${id}`];
  if (n.status === 'na') lines.push('Status: not applicable to this project');
  if (n.stale) {
    lines.push(n.staleReason === 'rules'
      ? 'Status: stale — written under older rules that let documentation count as proof; check the code'
      : 'Status: stale — source files changed after this was written, the code may differ from the text');
  }
  if (n.summary) lines.push(`Summary: ${n.summary}`);
  lines.push('', n.description || '(not written yet)');

  const list = (title, items) => {
    if (items.length) lines.push('', `${title}:`, ...items);
  };
  list('Parts', (n.children || []).map((c) => nodes.get(c)).filter(Boolean)
    .map((c) => `- ${ref(c)}${c.summary ? ` — ${c.summary}` : ''}`));
  list('See also', (n.links || []).filter((l) => nodes.has(l.id))
    .map((l) => `- ${ref(nodes.get(l.id))}${l.why ? ` — ${l.why}` : ''}`));
  list('Referenced by', [...nodes.values()].filter((o) => (o.links || []).some((l) => l.id === id))
    .map((o) => `- ${ref(o)}`));
  list('Sources (files this node was written from)', (n.sources || []).map((s) => `- ${s}`));
  return lines.join('\n');
}

// What "Copy change" puts on the clipboard: a prompt for a coding session.
// lazyspec's part ends here; the work itself happens elsewhere.
export function changePrompt(nodes, id, request) {
  const n = nodes.get(id);
  if (!n) return '';
  const text = (request || '').trim();
  return [
    `# ${text ? 'Change request' : 'Discussion'}: ${n.number} ${n.title}`,
    '',
    "Below is one node of this project's behavioral spec, written by lazyspec from the code.",
    'The spec is a projection of the code, and the code is the source of truth: make changes in the code, not in the spec',
    '(the spec is rewritten from the code later). If the spec itself looks inaccurate, say so.',
    '',
    '## Request',
    text || "Nothing specific yet: let's discuss this part of the system first.",
    '',
    '## Spec node',
    nodeContext(nodes, id),
  ].join('\n');
}
