// "Ask": a question about one node, answered by one read-only `claude -p` call.
// Answers only clarify; they never change the spec. The page keeps the
// conversation (until the tab closes) and sends earlier turns with each question.

import { nodeContext } from './client/context.js';
import { runClaude, runWithTurnRetry } from './llm.js';
import { languageName } from './sections.js';
import { truncate } from './util.js';

export const ASK_SYSTEM_PROMPT = `You answer questions about one node of a software project's behavioral spec, written by lazyspec.
The spec is a projection of the code; the code is the source of truth. You have read-only file tools and run in the project root.
When the spec text does not settle the question, check the code: locate with Glob/Grep, then Read only the ranges you need.
If the code contradicts the spec, say so plainly. Never invent behavior. Answer fully but without filler: short paragraphs or "- " bullet lines, \`code\` for identifiers.
Answer only with the structured output.`;

export const ASK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['answer'],
  properties: { answer: { type: 'string' } },
};

export const MAX_HISTORY = 8;

export function buildAskPrompt({ store, id, question, history = [] }) {
  const nodes = new Map(store.snapshot('').nodes.map((n) => [n.id, n]));
  const language = languageName(store.config.language);
  const lines = [
    `Answer in ${language}.`,
    '',
    'Spec node:',
    nodeContext(nodes, id),
  ];
  const turns = history.slice(-MAX_HISTORY);
  if (turns.length) {
    lines.push('', 'Earlier in this conversation:');
    for (const t of turns) lines.push(`Q: ${truncate(t.q, 1000)}`, `A: ${truncate(t.a, 1500)}`);
  }
  lines.push('', `Question: ${question}`);
  return lines.join('\n');
}

export async function askAboutNode({ store, id, question, history, runner = runClaude }) {
  const { output, meta } = await runWithTurnRetry(runner, {
    cwd: store.projectDir,
    prompt: buildAskPrompt({ store, id, question, history }),
    systemPrompt: ASK_SYSTEM_PROMPT,
    schema: ASK_SCHEMA,
    model: store.config.model,
    maxTurns: store.config.maxTurns,
  });
  return { answer: String(output.answer ?? '').trim(), costUsd: meta.costUsd };
}
