# lazyspec

A behavioral spec of any software project, written lazily: one node per click.

Run it in a project and you get a minimal page with a numbered table of contents.
Nothing is written up front. Click a heading and lazyspec asks Claude to read
just the code that node needs, writes a short description of the behavior, and
adds sub-items and links to related nodes. Everything written is cached, so a
second click is free. Tokens go only to what someone actually looked at.

```
1  Purpose and users
2  User scenarios
3  Features and business rules
   3.1 Checkpoint questionnaire flow
   3.2 Zone recommendation rules        ← click: written now, ~10 s
   ...
8  Open questions and ambiguities
```

## Requirements

- Node.js 20+ (no npm dependencies)
- [Claude Code](https://claude.com/claude-code) CLI, logged in (`claude`). Calls run on your own Claude login.

## Usage

```sh
npm link                         # once, puts `lazyspec` on PATH
cd my-project && lazyspec        # serve the page and open the browser
```

| Command | What it does |
|---|---|
| `lazyspec [dir]` | Serve the page (live: clicking a stub writes it) |
| `lazyspec build [dir]` | Only write `.lazyspec/spec.html`, a static read-only copy |
| `lazyspec show [id] [dir]` | Print the outline, or one node, as text (handy for agents) |
| `lazyspec expand <id> [dir]` | Write one node from the terminal; `--force` rewrites it |

Options: `--port`, `--no-open`, `--model`, `--lang`, `--cache-dir`, `--max-turns`.

`--lang ru` on an existing spec switches its language: the 8 section titles are
renamed at once, new nodes are written in the new language, and already written
nodes stay as they are until you rewrite them (`expand <id> --force` or
**Rewrite** on the page).

### Write all

The red **⚠ Write all** button on the live page gives up laziness on purpose: it
writes every unwritten item, then the items those create, until nothing is
left. That can be dozens or hundreds of model calls (about 20 s and $0.1 each
with Sonnet), all out of your Claude quota, so it asks first. It runs in the
background, two items at a time (`maxConcurrent`), sections first; the button
turns into **Stop** with the progress, next to **Pause**. Both let the items
already being written finish; a paused run goes on with **Resume**. When the
Claude quota runs out, the run pauses by itself and retries the refused item on
resume. Written items are not rewritten, an item that fails is skipped for the
rest of the run, and one run writes at most 200 items: press it again to go on.

### Quota

The live page shows your Claude subscription quota in the top right corner:
each window Claude Code reports (five hours, a week) with how much of it is
used, yellow from 75%, red from 90% or when it ran out. It comes from the
`rate_limit_event` messages every `claude -p` call prints, so it updates with
each written item and each answer. On start, if the last known value is older
than 15 minutes, lazyspec makes one tiny Haiku call (about $0.001) to learn it;
clicking the quota does the same. The last value is kept in
`.lazyspec/tmp/quota.json`, which is not committed.

## Working with a written item

The spec only ever comes from the code. Two buttons under a written item help
you act on it without changing it:

- **Request change** opens a field for what should be different. **Copy change**
  puts a ready prompt on the clipboard: your request, the item's text, path,
  neighbours and source files, and a note that the code is the source of truth.
  Paste it into a coding session such as Claude Code. lazyspec's part ends
  there; once the code changes, the item turns **stale** and **Rewrite**
  updates it. With the field empty, the prompt just opens a discussion of that
  part of the system.
- **Ask** (live page only) answers a question about the item in a small chat.
  Each question is one read-only `claude -p` call that checks the code when the
  text does not settle it. Answers never change the spec and are kept only
  until the tab is closed.

The page interface follows the spec language (`en` and `ru` for now; others
fall back to English).

## What is stored

```
.lazyspec/
  config.json        language, model, limits — commit it (configs from the first
                     version move to the new defaults once, choices kept)
  nodes/<id>.json    one file per node — commit them, so the team shares one spec
  spec.html          generated, git-ignored
  .gitignore
```

Defaults favour a correct spec over saving quota: up to 40 tool turns per
node (retried once with 80 if needed) and no length caps on the text; its
length comes from facts, while what a sub-item covers is not retold. Model
`sonnet` by default (about 20 s per node); `--model opus` for sections that
deserve it (about a minute, several times the quota). Documentation only helps the model find code: every statement must be
confirmed by the code, and the code files are what a node lists as sources.

A node remembers which files it was written from. When those files change, the
node is marked **stale**, and the page offers to rewrite it. Nodes written by an
older lazyspec under looser rules are marked stale too. Nothing is rewritten
automatically.

## How a node is written

One headless call: `claude -p` with read-only tools (`Read`, `Grep`, `Glob`),
a JSON schema for the answer, no MCP servers, no saved session. The prompt
carries only the node's path, its parent's description, its siblings and a
catalog of known node ids (so links reuse nodes instead of duplicating them).
Top-level sections also get a cheap file-tree scan. The model reads the rest
itself.

Memory plugins such as claude-mem are told to ignore these nested sessions
(`CLAUDE_MEM_INTERNAL=1`), so they do not spend quota a second time.

See [DESIGN.md](DESIGN.md) for the reasoning.
