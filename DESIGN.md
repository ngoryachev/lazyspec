# lazyspec design

## Goal

A universal tool that documents a software project as a simple but complete
specification, processed as lazily as possible: information is produced only
for what someone needs right now, so few tokens are spent and only what matters
gets written.

## Decisions

| Topic | Decision | Why |
|---|---|---|
| Perspective | Behavioral: what the system does for users and clients | Readable by PM and QA; code appears only as sources |
| Top level | Fixed 8 sections; the LLM may mark one "not applicable" and names sub-items in the domain's words | Completeness is visible in the outline before anything is written; numbering is stable; specs of different projects look alike |
| Model access | `claude -p` on the user's Claude login | No separate API key; laziness keeps quota use low |
| Quality over quota | 40 tool turns per node (doubled once if a node needs more), no length caps on text, children or links; only an outline summary is capped (~15 words) | A spec that is short or partly guessed is worse than none; laziness, not stinginess, is what saves quota |
| Model | `sonnet` by default, `opus` on request | On a test node under the code-only rules both were equally accurate; Opus structured better, Sonnet cost a sixth and took 21 s instead of 51 s. Rules against retelling children close most of the gap |
| Length | No word cap on a description; no retelling of children, no recaps, other sections linked | A cap made the model drop facts; without one, text grew by repetition. Decomposition, not a cap, keeps a node readable |
| Truth | Code is the only proof; documentation is a map | Docs drift; a node built on code turns stale when that code changes |
| Storage | `.lazyspec/` committed to the project repo; `--cache-dir` allows a local-only cache later | The team shares one spec; one file per node keeps merge conflicts rare |
| Language | English by default, `language` in config | Specs live in repos whose rules may require English |
| Stack | Node 20+, no dependencies | Runs anywhere `claude` runs |

## Node lifecycle

| Stage | Has | Cost |
|---|---|---|
| stub | number, title, one-line summary | none: created by its parent |
| expanded | description, children (as stubs), links, sources | one LLM call, on click |
| not applicable | one-sentence reason | one LLM call |
| stale | as expanded, but source files changed | none until the user asks to rewrite |

## Node model

```
id          stable kebab-case slug, unique
parent      parent id, null for the 8 sections
title, summary, description
status      stub | expanded | na
children    [id]
links       [{ id, why }]
sources     repo-relative files the model used
sourceHash  hash of those files' contents, for staleness
meta        model, cost, turns, tokens, time
```

The number (`3.2.1`) comes from the node's position in the tree and is not stored,
so links survive reordering.

## Uniqueness of links

Every expansion prompt carries a catalog of known nodes (number, id, title),
nearest section first. The model must reuse these ids. A child id that already
exists elsewhere becomes a link instead of a duplicate. A link to a new target
creates a stub under the parent the model names (or under the current section).
Backlinks are computed on the page.

## Where quota goes

Laziness decides *what* gets written; each written node is done properly. On
one project a node took about 20 s and $0.08 at API prices with Sonnet ($0.50
and a minute with Opus; on a subscription, that is quota, not money) and came
out several times more complete than under the earlier, capped rules.

- The outline costs nothing: the 8 sections are fixed.
- Top-level sections get a deterministic scan (tree, manifests, README head);
  deeper nodes get the parent's description and the files it was written from.
- The model locates code with `Glob`/`Grep` and reads all the code in the
  node's scope, and nothing outside it. A call that hits `--max-turns` is
  retried once with twice the turns instead of failing.
- Documentation is a map, the code is the proof: the model may use README or
  docs to find where behavior lives, but states only what code confirms, and
  lists code files as sources. This costs a few more turns per node (on one
  project, 8 instead of 4), and in exchange "stale" follows the code rather
  than the docs.
- Written nodes are cached forever; staleness is detected by hashing, not by
  the LLM. A node is also stale when it was written under older writing rules
  (`PROMPT_VERSION` in `src/prompts.js`), so a rule change never leaves
  untrustworthy text looking current.
- Nested sessions are isolated from memory plugins (claude-mem), which would
  otherwise record observations and spend quota a second time.
- "Write all" is the one deliberate exception to laziness: a red button with a
  confirmation that writes every stub, and the stubs they create, in outline
  order (`Expander.buildAll`). It runs in the background within
  `maxConcurrent`, can be paused, resumed or stopped (calls already started
  finish), tries each node at most once per run, never rewrites written nodes,
  and pauses after `BUILD_LIMIT` (200) nodes as a guard against a spec that
  keeps growing. A call refused for quota pauses the run instead of failing
  node after node, and that node is retried on resume.
- The quota is shown, not guessed: calls use `--output-format stream-json`,
  whose `rate_limit_event` messages carry the utilization and reset time of
  each subscription window (`src/quota.js`). lazyspec never reads Claude
  credentials or calls the usage API itself; the only extra spend is a
  one-turn Haiku probe on start (when the saved value is over 15 minutes old)
  or on click.

## Page

One self-contained HTML file. Served by `lazyspec`, clicking a stub writes it;
opened from disk, it shows whatever has been written so far. Numbered outline,
click to expand, links as chips that navigate via `#id` (browser back works),
breadcrumbs, "stale" and "n/a" badges.

Keeping it tidy: ▸/▾ (or a click on the title) collapses an item; "hide text"
folds an open item's own text while its sub-items stay visible; "Collapse all"
closes everything; "Outline" mode folds all text and shows only structure, with
"show text" as a per-item exception. Fold state lives in the tab's session. Interface labels follow the spec
language.

## Acting on an item

The spec is a projection of the code, so nothing a reader writes goes back into
it: the code is changed, then the item is rewritten from the code.

- **Request change** builds a prompt from the item's context (path, text,
  parts, links both ways, sources) plus the reader's request, and copies it.
  Where it goes and what happens next is outside lazyspec. The draft lives in
  the tab's session. It works on the static copy too, since it needs no model.
- **Ask** is a chat about one item. Each question is one read-only `claude -p`
  call with the item's context and the earlier turns (last 8); the code is
  checked when the text is not enough. The conversation lives in the tab's
  session and is never stored with the spec.
- The context is built by one function (`src/client/context.js`) used both by
  the page and by the server, so the copied prompt and the Ask prompt describe
  an item the same way.
- lazyspec does not depend on any review tool. A reader who wants to review the
  copied prompt can run one on it.
- The local server accepts POST requests only from its own page (local Host,
  same Origin), so another site open in the browser cannot spend the user's
  quota through it.

## Known gaps

- Staleness only sees the files a node lists as sources. Behavior added in a
  new file (a new integration module, say) does not mark the section stale
  until someone rewrites it.

## Possible next steps

- Local overlay cache on top of the committed one.
- Search over written nodes.
- `lazyspec expand --all <id>` for a whole subtree from the terminal (the page
  already has "Write all" for the whole spec).
- Use from agents: `lazyspec show` is already a cheap text interface.
