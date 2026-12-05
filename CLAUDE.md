# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

`README.md` is the detailed reference for every feature: config, the planner, the renderer, the worker, auth and deploy. Read the matching section before changing a module.

## Commands

```sh
npm run dev                 # http://localhost:3000; DB migrations run on start
npm test                    # vitest (all *.test.ts)
npx vitest run src/planner/planner.test.ts -t "best-of"   # one file / one test
npm run typecheck           # next typegen && tsc --noEmit
npm run lint
npm run db:generate         # after editing src/db/schema.ts; commit the new drizzle/ file
```

Never edit a migration in `drizzle/` that has been applied anywhere. Always add a new one.

### Gates (parity checks against the old Python scripts)

`npm run gate:p1`, `gate:p2` and `gate:p3-render` **import a config into the database at `TESN_DB_PATH` (default `./data/tesn.db`) and replace everything in it**. Always run them against a scratch database, e.g. `TESN_DB_PATH=$TMP/gate.db npm run gate:p2`. They also need the old scripts copied into `ref/scripts/` (gitignored).

- P2 (`tools/shadow_scripts.py`): runs the scripts' `_build` and the TS planner on the recorded week in `src/planner/fixtures/` against a fake ErsatzTV, and compares every step.
- P3 (`tools/test_render.py`): replays the planner's renderer plan through the real `renderer/tesn_render.py` against the same fake. It also checks the saved-plan fallback, the day-grid fallback and the 15-minute alignment. Run it alone with `python tools/test_render.py ref/render-app.json` once `ref/render-app.json` exists (`npm run planner -- render <fixture> ref/render-app.json`).

## Architecture

The app is TESN Control (Next.js App Router + SQLite via drizzle/better-sqlite3). It plans a network of ErsatzTV channels around live VCT esports matches. ErsatzTV still plays everything: a Python scripted schedule (the renderer) asks the app what to play.

Data flow:

1. **Config** (`src/config/`): the shape is defined once, in `schema.ts` (zod), with defaults in `defaults.ts`. It is stored in SQLite and edited through Server Actions (`actions.ts`). Every edit validates the whole config and is refused as a whole on any error. Import/export is the whole config as YAML or JSON.
2. **Events** (`src/events/`): discovered from vlrggapi, then classified by `classify.ts`, a pure function. Classification uses configurable regex rules for scope, tier and region. Per-event overrides are the only manual input.
3. **Planner** (`src/planner/`): pure functions, ported from the old scripts.
   - `blocks.ts`: one live block per feed per local day; `bestOf()` sets each match's length.
   - `allocate.ts`: picks what the Main Event channel airs.
   - `build.ts`: each channel's build loop. It turns live blocks, the recap, anchored shows and the day grid into **steps** (`pad`, `count`, `epg_start`/`epg_stop`) on a simulated clock (`SimModel`).
   - `shows.ts`: custom shows (README → Shows). Simple shows (the built-in recap and post-game) compile to plain steps; richer ones to a `show` step that `run_show` in the renderer executes. Keep the two in step, and `tools/test_render.py`'s show checks with them.
   - `plan.ts` (`planNetwork`) ties it together.
   - Times are local **wall time** numbers (`time.ts`), as the Python scripts use aware datetimes, so DST days match.
4. **Runtime** (`src/runtime/`):
   - `plan-service.ts` serves `/api/etv/<channel>/content` (pools to declare, plus the day grid) and `/api/etv/<channel>/plan` (the steps). These are the renderer's two calls.
   - `worker.ts` runs in-process jobs: vlr refresh, the live-end watch via streamlink, and replan with a playout reset.
   - `xmltv.ts` rewrites ErsatzTV's guide.
5. **Renderer** (`renderer/tesn_render.py`, stdlib plus ErsatzTV's `etv_client` only): it runs inside ErsatzTV within a 30 s build limit and does no planning. It replays the steps, falls back to the last saved plan, then to the day grid. It also does the 15-minute alignment (`alignMinutes`) itself: whole items, each followed by a FILLER break to the next mark.

Planner changes have to stay consistent across three places: `build.ts` (simulation), `renderer/tesn_render.py` (what ErsatzTV actually does) and the fake ErsatzTV in `tools/`. The gates catch drift between them.

## Domain rules that are easy to break

- **Never store or display scores**: team names, times, best-of and stage only. This covers the DB, the guide and the fixtures.
- **FILLER** is the pool of short clips (ads, bumpers) that close gaps. In the renderer, breaks must be padded with ErsatzTV `filler_kind="PostRoll"`; ErsatzTV folds PostRoll clips into the previous programme's guide entry. Ads must never be added as programmes (`add_count` on FILLER) or reach the screen as a pool's `fallback`, because ErsatzTV doesn't tag fallback items as filler.
- Best-of: vlr's map-slot count; when unknown, Bo5 for a "Final" series, else Bo3 (`src/planner/blocks.ts`).
- Dispatcharr URLs are `http://`, never `https://` (config validation enforces this).
- Every page, Server Action and API route checks the session through `src/auth/dal.ts`. `src/proxy.ts` only redirects requests that carry no session cookie at all.

## Repo conventions

- Conventional-commit PR titles, squash-merged; Release Please manages versions and `CHANGELOG.md`.
- `ref/` is gitignored: local copies of the old scripts and the gate outputs, which hold LAN addresses and UUIDs.
