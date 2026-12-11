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

## What is stored

```
.lazyspec/
  config.json        language, model, limits — commit it
  nodes/<id>.json    one file per node — commit them, so the team shares one spec
  spec.html          generated, git-ignored
  .gitignore
```

A node remembers which files it was written from. When those files change, the
node is marked **stale**, and the page offers to rewrite it. Nothing is rewritten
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
