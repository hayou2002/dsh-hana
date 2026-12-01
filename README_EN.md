![hana memory: layered long-term memory + an experience library, stored locally](assets/readme/hero.svg)

# dsh-hana · hana memory

A layered long-term memory and experience library for [DeepSeek Harness](https://github.com/deepseek-ai) (DSH), ported from [OpenHanako (hana)](https://github.com/liliMozi/openhanako).

The model calls `recall_experience` / `record_experience` on its own; session events drive incremental compilation; everything is stored as Markdown / JSON under `~/.dsh/hana/` on your machine.

## Panels

| Panel | Contents |
| --- | --- |
| **Settings → hana experience & memory** | Pinned / compiled memory / facts / experience tabs; memory and experience switches; provider & model for auto-compile; tick interval; prompt budget; S3 push / pull / merge |
| **Settings → Storage & cleanup** | Archived sessions (restore / delete), process-record usage, retention and auto-cleanup thresholds; destructive actions move data to a local trash folder first |

## Tools

`pin_memory`, `unpin_memory`, `search_memory`, `memory_status`, `recall_experience`, `record_experience`.

## Memory layout

```text
~/.dsh/hana/
  memory/{memory,facts,today,week,longterm,pinned}.md
  memory/daily/{date}.md
  memory/summaries/{id}.json
  experience.md + experience/{category}.md
  sync/ · config.json · cleanup.config.json
```

The layout intentionally mirrors Hana's directory organisation so data can be read on either side.

## Auto-compile

- Event-driven (`turn/end`), gated by "un-summarised messages ≥ threshold" so a reload or a dropped event cannot stall it.
- Falls back to `ctx.setTimeout / ctx.setInterval` from the injected cordis `timer` service (native timers do not fire inside a plugin sandbox).
- Heartbeat files (`ticker-heartbeat.json`, `ticker-status.json`) make it obvious whether compilation is actually running.
- A "compile now" button triggers a single tick.

Compilation only calls a model when `provider` / `model` are set explicitly.

## Optional S3 sync

Content-addressed objects + an index (restic-style), not whole-archive uploads: only changed files are transferred, superseded objects are pruned on push, and "clean remote" prunes orphans. Credentials stay on your machine.

## Install (desktop)

The desktop profile is owned by the Electron app, so the `dsh plugin --profile desktop ...` CLI refuses to touch it. Either:

1. **Plugins page (recommended)** — install a local plugin and pick this directory, then restart DSH.
2. **Profile manifest** — add `"dsh-hana": "link:<this-dir>"` to the desktop profile `package.json` dependencies, add `"dsh-hana"` to `dsh.profile.bundles`, run `pnpm install` in the profile directory, restart DSH.

## Config

`memoryEnabled`, `experienceEnabled`, `autoCompile`, `provider`, `model`, `turnsPerSummary` (10), `tickIntervalSeconds` (60), `dailyWindowDays` (6), `maxMemoryChars` (8000), `experienceMaxChars` (4000).

## Related

Cards live in [dsh-hana-cards](https://github.com/hayou2002/dsh-hana-cards); both plugins can be installed together.

## License

MIT
