// Runs one headless Claude Code call (`claude -p`) on the user's own Claude
// login. Read-only tools, structured output, no MCP servers, no session saved.
// Output is stream-json: besides the final result it carries the
// `rate_limit_event` messages that tell how much subscription quota is left.

import { spawn } from 'node:child_process';

// claude-mem (and similar memory plugins) hook into every Claude Code session.
// A nested call must not record observations: that would spend the same quota
// a second time. CLAUDE_MEM_INTERNAL is what claude-mem sets for its own
// observer; the DISABLE_* switches cover the hook paths explicitly.
const ISOLATION_ENV = {
  CLAUDE_MEM_INTERNAL: '1',
  CLAUDE_MEM_DISABLE_TOOL_HOOKS: '1',
  CLAUDE_MEM_DISABLE_OBSERVATION: '1',
  CLAUDE_MEM_DISABLE_SUMMARY: '1',
};

const READ_ONLY_TOOLS = 'Read,Grep,Glob';

export function buildClaudeArgs({ model, maxTurns, systemPrompt, schema, tools = READ_ONLY_TOOLS }) {
  const args = ['-p', '--output-format', 'stream-json', '--verbose'];
  if (schema) args.push('--json-schema', JSON.stringify(schema));
  args.push(
    '--system-prompt', systemPrompt,
    '--tools', tools,
  );
  if (tools) args.push('--allowedTools', tools);
  args.push(
    '--strict-mcp-config',
    '--no-session-persistence',
    '--max-turns', String(maxTurns),
  );
  if (model) args.push('--model', model);
  return args;
}

export function claudeEnv(base = process.env) {
  const env = { ...base, ...ISOLATION_ENV };
  // Started from inside a Claude Code session, these would make the child
  // believe it is part of that session.
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  return env;
}

export function runClaude({
  cwd, prompt, systemPrompt, schema, model, maxTurns, tools, requireOutput = true,
  bin = process.env.LAZYSPEC_CLAUDE_BIN || 'claude',
}) {
  const args = buildClaudeArgs({ model, maxTurns, systemPrompt, schema, tools });
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, env: claudeEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => reject(new Error(`Cannot start ${bin}: ${e.message}`)));
    child.on('close', (code) => {
      try {
        resolve(parseClaudeOutput(stdout, { code, stderr, requireOutput }));
      } catch (e) {
        reject(e);
      }
    });
    child.stdin.end(prompt);
  });
}

// A node that needs more reading than the turn limit allows should still get
// written: retry once with twice the turns instead of failing.
export async function runWithTurnRetry(runner, args, log = () => {}) {
  try {
    return await runner(args);
  } catch (e) {
    if (!/error_max_turns/.test(String(e.message))) throw e;
    const maxTurns = args.maxTurns * 2;
    log(`turn limit ${args.maxTurns} reached, retrying with ${maxTurns}`);
    return runner({ ...args, maxTurns });
  }
}

// Reads stream-json (one JSON message per line, the `result` message last)
// and, for older callers and fakes, a single JSON envelope.
export function parseClaudeOutput(stdout, { code = 0, stderr = '', requireOutput = true } = {}) {
  const messages = [];
  for (const line of String(stdout).split('\n')) {
    if (!line.trim()) continue;
    try {
      messages.push(JSON.parse(line));
    } catch {
      // Not a message line.
    }
  }
  if (!messages.length) {
    try {
      messages.push(JSON.parse(stdout));
    } catch {
      // handled below
    }
  }
  const rateLimits = messages.filter((m) => m && m.type === 'rate_limit_event' && m.rate_limit_info)
    .map((m) => m.rate_limit_info);
  const envelope = [...messages].reverse().find((m) => m && m.type === 'result')
    ?? (messages.length === 1 && messages[0] && !messages[0].type ? messages[0] : null);
  if (!envelope) {
    throw Object.assign(new Error(`claude exited with ${code}: ${tail(stderr || stdout)}`), { rateLimits });
  }
  const meta = {
    model: Object.keys(envelope.modelUsage ?? {})[0],
    costUsd: envelope.total_cost_usd,
    durationMs: envelope.duration_ms,
    turns: envelope.num_turns,
    inputTokens: sumUsage(envelope.usage, ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens']),
    outputTokens: envelope.usage?.output_tokens,
    rateLimits,
  };
  if (envelope.is_error || (envelope.subtype && envelope.subtype !== 'success')) {
    throw Object.assign(
      new Error(`claude failed (${envelope.subtype ?? 'error'}): ${tail(String(envelope.result ?? stderr))}`),
      { rateLimits },
    );
  }
  let output = envelope.structured_output;
  if (!output && typeof envelope.result === 'string') output = extractJson(envelope.result);
  if (!output || typeof output !== 'object') {
    if (!requireOutput) return { output: null, meta };
    throw Object.assign(new Error(`claude returned no structured output: ${tail(String(envelope.result ?? ''))}`), { rateLimits });
  }
  return { output, meta };
}
function extractJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  try {
    return JSON.parse(candidate);
  } catch {
    return null;
  }
}

function sumUsage(usage, keys) {
  if (!usage) return undefined;
  return keys.reduce((s, k) => s + (usage[k] ?? 0), 0);
}

function tail(s, n = 600) {
  const t = String(s).trim();
  return t.length > n ? `…${t.slice(-n)}` : t;
}
