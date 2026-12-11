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

## Token economy

- The outline costs nothing: the 8 sections are fixed.
- Top-level sections get a deterministic scan (tree, manifests, README head);
  deeper nodes get the parent's description and the files it was written from.
- The model locates code with `Glob`/`Grep` and reads only ranges it needs;
  `--max-turns` caps each call.
- Written nodes are cached forever; staleness is detected by hashing, not by
  the LLM.
- Nested sessions are isolated from memory plugins (claude-mem), which would
  otherwise record observations and spend quota a second time.

## Page

One self-contained HTML file. Served by `lazyspec`, clicking a stub writes it;
opened from disk, it shows whatever has been written so far. Numbered outline,
click to expand, links as chips that navigate via `#id` (browser back works),
breadcrumbs, "stale" and "n/a" badges.

Keeping it tidy: ▸/▾ (or a click on the title) collapses an item; "hide text"
folds an open item's own text while its sub-items stay visible; "Collapse all"
closes everything; "Outline" mode folds all text and shows only structure, with
"show text" as a per-item exception. Fold state lives in the tab's session.

## Possible next steps

- Local overlay cache on top of the committed one.
- Search over written nodes.
- `lazyspec expand --all <id>` for a whole subtree when someone does want it.
- Use from agents: `lazyspec show` is already a cheap text interface.
