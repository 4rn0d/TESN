# TESN Control

Config and planning for the TESN channels. Next.js + SQLite, built to GHCR by
GitHub Actions and deployed as a docker containern. See the build plan for
phases; done so far: **P0 · Foundations**, **P1 · Config**, **P2 · Planner + timeline**.
**P3 · Bridge + runtime** is built (renderer, worker, guide; offline checks pass); its gate is
a match week on 199 TESN Lab driven by the app, then 102 and 101.

## Local

```sh
npm install
npm run dev            # http://localhost:3000 — migrations run on start
npm test               # config round-trip and validation tests
```

On first visit with an empty database you are sent to `/setup` to create the
admin account. To start from the VCT setup, import `config/sample.yaml` under
**Settings → Import / export**.

- `GET /api/health` → version and database status (503 if the DB is unusable). Public.
- Schema lives in `src/db/schema.ts`. After changing it: `npm run db:generate`
  and commit the new file in `drizzle/`. It is applied on the next start.
  **Never edit a migration that has been applied anywhere**; always add a new one.

## Config

Everything the old scripts kept as constants lives in SQLite and is edited in
the UI: services and timing (**Settings**), classification rules (**Events →
Classification rules**), regions and their official broadcasts (**Broadcasts**, one page
per broadcast), channels with their live broadcasts, schedule (day grid and anchored
shows) and pools, one tab each (**Channels**), and what channels draw from: shared pools,
shows and on-screen graphics presets (**Library**). The ErsatzTV API key and the
live-end watch settings are under **ErsatzTV**, next to the jobs they drive.

Every change validates the whole config (unknown pools, overlapping dayparts,
duplicate live keys, carrying a broadcast that has no relay search yet,
invalid regexes, `https://` Dispatcharr…) and is refused as a whole if anything is
wrong. The shape is defined once, in `src/config/schema.ts`; defaults in
`src/config/defaults.ts`.

### Pools

A **pool** is an ErsatzTV search or collection a channel draws programmes from: a key, a
kind, the query (or collection name), an order (shuffle or oldest first) and a note.

- **Shared pools** (**Library → Pools**; `pools` in the config) are defined once. A channel
  lists the pools it declares to ErsatzTV in `channels[].pools`: a shared pool by key, or a
  full pool of its own (a channel-only pool, or its own version of a shared one, e.g. a
  `SHOWS` without Plat Chat). The list is ErsatzTV's declaration order, which seeds each
  pool's shuffle, so new entries go last and swapping a version keeps its place.
- **Picked, then added:** picking a shared pool in a channel's day grid or anchored show,
  or placing a show that draws from one, adds it to that channel's list on save
  (`ensureChannelPools`, `src/config/pools.ts`). Removing or deleting a pool that still
  airs somewhere is refused, with what uses it.
- **Older configs** (every channel spelling out its pools): a pool defined the same way on
  every channel that has it becomes shared on import or on the first load; one defined
  differently stays each channel's own. What ErsatzTV declares doesn't change.
- **Query builder:** libraries, title, "released in the last…" and any other clause, with
  the query itself always visible, editable, and checked as you type (`src/config/query.ts`:
  unclosed quotes or parentheses, lower-case operators, misspelt fields, bad lengths).
  ErsatzTV's API can't run a search outside a playout build, so there is no live preview.
- **Trash left out:** ErsatzTV keeps a deleted file in its trash (`state:FileNotFound`),
  and a missing media-server item as `state:Unavailable`, and its search still returns
  them. The app sends every search as `(<query>) AND NOT state:FileNotFound AND NOT
  state:Unavailable` (`withoutTrash`, `src/runtime/plan-service.ts`); the config keeps the
  query as written.
- **Status:** at each build the renderer peeks every declared pool and sends what it found
  with its plan request (`pools=KEY:ok,KEY:empty,KEY:failed`); the Pools and Channels pages
  show it per channel.

### Events are discovered, not entered

1. **Discover:** `GET /v2/events?q=upcoming` and `?q=live` on vlrggapi, cached in
   the `vlr_event` table and refreshed when older than 10 minutes (or with the
   button on **Events**). `q=live` only marks events live; its short titles are ignored.
2. **Classify** (`src/events/classify.ts`, pure): a scope pattern keeps VCT events
   only; ordered tier rules on the title give T1–T5; ordered region patterns give
   the region and its rank. Events from T1 down to the live cut-off (T4) go live
   when their region has an official broadcast.
3. **Feeds come from the region:** a match airs on the first broadcast listing one
   of its streams, so regional qualifiers in other languages never air.
   Each broadcast holds its **ErsatzTV relay search** (the search that finds its
   Dispatcharr remote stream); channels just tick the broadcasts they may air.
   The live key is an internal name for that relay, generated when left empty
   (`LIVE_EMEA`, `LIVE_PACIFIC_2`, `LIVE_REDBULL` from a suffix).
   Each broadcast's page has a **Relay** section that walks through a new remote
   stream: create the Dispatcharr channel, paste its UUID, then **Check relay and
   write remote stream** checks that the relay answers, writes the YAML
   (`url: http://…/proxy/ts/stream/<uuid>`, `is_live: true`) into the
   **Remote streams folder** (Settings; mounted into the container, see
   `docker-compose.yaml`) and saves the UUID, file and relay search on
   the feed. Then scan the Remote Streams library in ErsatzTV.
4. **Overrides** (`eventOverrides`, per vlr event id) are the only manual part:
   ignore, force tier/region, block title, extra feeds (e.g. a Red Bull feed).

`npm run config:events -- [--offline] [file]` prints the classified list as JSON.
`src/events/classify.test.ts` checks the rules against the real 2026-12-02 list.

- **Export / import:** the whole config as one YAML (or JSON) file, from the
  UI or `npm run config:export -- [--json] [file]` / `npm run config:import -- <file>`.
  Import replaces everything. Accounts and the ErsatzTV API key are never exported.
- `config/sample.yaml`: the VCT setup with placeholder hostnames.

### Importing the old scripts (P1 gate)

Copy the scripts from Odin into `ref/scripts/` (gitignored: they hold LAN
addresses), then:

```sh
npm run gate:p1
```

This converts the scripts' constants to a config file
(`tools/scripts_to_config.py`: each script event's first feed becomes its
region's broadcast, the rest an override), imports it, exports it again,
classifies the live vlrggapi event list, and rebuilds every constant from the
export plus the classified events (`tools/check_config.py`), comparing each with
the scripts' real values. Tier and region are not imported: the rules must find
them. Extra events the app carries are listed as INFO. Needs vlrggapi
reachable; uses `TESN_DB_PATH`, so point it at a scratch database.
Not imported on purpose: the vlrggapi details-cache tuning and log/EPG file
paths (the app replaces those mechanisms in P2–P3).

## Planner (P2)

`src/planner/` is the scripts' planning, ported to TypeScript as pure functions:

- **Matches** of the live events come from `/v2/events/matches`, stream lists
  and best-of from the light `/v2/match/details` call (3.2 s apart: vlrggapi allows 20 a
  minute). Cached in `vlr_match`, team names only: **scores are never stored**.
  Refreshed in the background when older than 10 minutes, or with
  **Refresh matches** on the Timeline.
- **Blocks** (`blocks.ts`): one per feed per local day. Start = first match
  minus the pre-show, floored to the quarter-hour; end = last match + its
  best-of length + overrun buffer, ceiled. A match goes to the first feed listing
  one of its streams, else a catch-all `*` feed; no streams listed yet = the
  first feed (rule 10); non-English feeds never go live (rule 11). Best-of =
  the number of map slots vlr lists (`include=streams,economy_by_map`, length
  only); only if that's unavailable, Bo5 when the series name has "Final",
  else Bo3.
- **Allocation** (`allocate.ts`): the Main Event channel airs the best-ranked
  block (tier, region rank, feed order) the VCT channel isn't showing, else the
  VCT channel's; a resumed block is "(continued)".
- **Build** (`build.ts`): the scripts' build loop per channel. Live, then the
  VCT Recap, anchored shows (moved after the recap when a live block covered
  them), the day grid in between. Output: the steps the renderer will replay
  (`pad`, `count`, `epg_start`/`epg_stop`), on a simulated clock.
- **Timeline** page: 3 days per channel, live blocks with their matches.
  Matches with no stream list yet are flagged (assumed official).

Times are handled as local wall time, as Python does with aware datetimes, so
DST days plan the same as the scripts.

### Shows

A **show** (**Library → Shows**; `shows` in the config) is one guide entry with its own
rundown and ad breaks. It airs where a daypart's pool or an anchored show names its key
(anchored: for its length), or around live blocks (`liveShows`): **pre-game** (ending at a
block's start; not for a "(continued)" or back-to-back block), **recap** (after live coverage,
Timing → recap minutes) and **post-game** (the rest of a slot whose broadcast ended early).

- **Rundown:** segments from the airing channel's pools, each `count n` items,
  `minutes n` of whole items, or `fill` until the end; an optional fallback pool each.
- **Breaks:** whole ads from Settings → Filler (the FILLER pool), each between min and max
  seconds, between items or between segments. The last break before the ending gets the
  spare time (up to its max), so the final gap stays small.
- **Ending:** `ads` until the end, `cut` (the last item cut at the end), `bumper` (ads, then a
  bumper landing on the end) or `overrun` (the whole rundown, then one more item past the end).
- **Conditions:** `when` (always, matchesToday, matchesYesterday, liveToday, poolHasItems) and
  `otherwise` (another show). The planner decides the match/live ones from vlrggapi data;
  poolHasItems is checked by the renderer in ErsatzTV, so such a show goes out with its
  fallbacks as candidates. Nothing can air: the placement's own pool.
- **Templates:** titles and descriptions take `{date}`, `{teams}`, `{matches}` (today's),
  `{matchesYesterday}` and `{block}` (around live blocks); team names and times only. A pool
  whose query has `{teams}` is declared once per day as `POOL@YYYY-MM-DD` with that day's
  teams (`title:"A" OR title:"B"`), and can only be used inside shows.
- **Guide:** the XMLTV rewrite adds a show's description and categories to its programme.
- **Built-ins:** `VCT_RECAP` and `POST_GAME` are what the planner always aired after live
  blocks. A show that is one `fill` segment, no breaks, ads or cut ending compiles to the same
  plain steps as before, so the P2 gate still matches the scripts; anything richer is one
  `show` step the renderer runs (`run_show` in `renderer/tesn_render.py`).

### Shadow check against the scripts (P2 gate)

```sh
npm run gate:p2
```

Imports the scripts' config, plans from a recorded vlrggapi week
(`src/planner/fixtures/`), then runs the scripts' own `_build` on the same data
with a fake ErsatzTV (`tools/shadow_scripts.py`) and compares every step, per
channel. Record a new fixture with
`npm run planner -- capture <file.json> [eventId…]` (no scores). Uses
`TESN_DB_PATH`: point it at a scratch database.

## ErsatzTV bridge and runtime (P3)

ErsatzTV keeps playing; it just asks the app what to play. Everything is on the
**ErsatzTV** page.

- **Renderer** (`renderer/tesn_render.py`, stdlib + `etv_client`): the scripted
  schedule of each channel, through a two-line wrapper `tesn_render_<number>.py`
  (both downloadable from the ErsatzTV page). It fetches
  `GET /api/etv/<number>/content` (pools to declare, relays included, and the day grid)
  and `GET /api/etv/<number>/plan?from=&to=&pools=` (the build window, ISO with offset, and
  what each declared pool had: see Pools → Status), then
  replays the steps: `pad_until_exact`, `add_count`, EPG groups. No planning and no
  vlrggapi call in the 30 s build. App unreachable: the last plan saved in
  `/config/tesn/plan_<number>.json`, else the day grid. App URL and token in
  `/config/tesn/render.json`. Log: `/tmp/tesn_render.log` (plan version per build).
- **Service token**: `Authorization: Bearer` for the renderer, `?token=` for the guide.
  Generated in the app, rotated from the ErsatzTV page, not in the config export.
- **Renderer-driven channels**: a channel counts as driven by the renderer once its playout
  has fetched a plan (last 2 days). Only those are ever reset, so 101/102 stay with
  the scripts until their playout is switched.
- **Worker** (in-process, `src/runtime/worker.ts`; off with `TESN_WORKER=off`):
  - `vlr` every 5 min: events and matches refreshed when stale (replaces the `warm` cron);
  - `live-watch` every 2 min: port of `tesn_live_watch.py`. Each block on air whose
    broadcast has a Twitch channel is checked with streamlink (in the image); offline on
    N checks in a row, never in its first minutes → the real end is saved (`live_end`)
    and the renderer-driven channels carrying it are reset. **The block keeps its slot**,
    like a TV network filling an event's window: the rest of it is post-game (the
    `POSTGAME` pool, by default the channel's RECAP query) under the block's guide entry,
    then the day goes on exactly as published (see *Same schedule after a reset*);
  - `replan` every 5 min: when the live stretches a renderer-driven channel was built
    with change (a match added or moved, a feed swapped), the channel is reset, at most
    once per 10 min.
  Runs are in the job log on the ErsatzTV page.
- **Ads until live** (optional, **Settings → Filler → Ads stream**): the URL of an ErsatzTV
  channel that plays only ads. Set, each broadcast's remote stream is written to point at
  `GET /api/etv/relay/<liveKey>?token=…` instead of Dispatcharr (write it again after setting
  it, or after rotating the token). The playout and guide stay as planned; per connection, the
  relay passes the Dispatcharr stream through when the broadcast's Twitch channel is online,
  else the ads stream. The live watch then also checks blocks from 5 min before their start
  (status only, never an end); once online, the ads response ends and ErsatzTV, still on the
  live item, reopens the URL onto the live stream. Dispatcharr not answering: ads, live tried
  again after 2 min. No Twitch channel, or an unclear check: the relay as before.
- **Same schedule after a reset.** ErsatzTV rebuilds a reset playout from now but keeps
  its playout history, and puts each pool back where it was. Two things make the
  rebuild air the same programmes as before after the reset point:
  - the planner never re-times the day after an early end (post-game fills the slot,
    from `POSTGAME`, which has its own place in the history);
  - the renderer wraps each shuffled pool (FILLER aside) in a one-entry ErsatzTV
    playlist (`<KEY>__PL`, `stableShuffle` in the content), declared after every pool so
    no pool's shuffle seed moves. ErsatzTV's history saves a playlist's shuffle seed but
    only the position of a plain search, so without the wrapper a pool that has played
    through all its items once comes back in a different order after a reset.
  What still changes: pools whose items change (new downloads, `released_inthelast`
  searches) draw from a new list. Turning it on changes every pool's order once.
- **ErsatzTV API key** (for resets): `TESN_ERSATZTV_API_KEY` in the compose file, or
  entered under **ErsatzTV → Setup**. Never in the config export.
- **Guide**: `GET /xmltv.xml?token=…` is ErsatzTV's XMLTV with each `LIVE · …`
  programme rewritten: prefix removed, block title, match-ups as sub-title (the stage
  for a match without teams yet), one line per match as description
  (`5:00 PM Cloud9 vs YFP · Best of 3 · Upper Semifinals`, `src/planner/describe.ts`,
  shared with the Timeline), Sports/Esports categories, `<live />`.
  **Downloaded videos as episodes** (Settings → Videos folder, mounted read-only,
  see `docker-compose.yaml`): a downloader such as Youtarr writes each video as a
  standalone movie with an `.nfo` (title, `<studio>` = the channel, `<premiered>`),
  so ErsatzTV guides it as a one-off. `src/runtime/video-index.ts` reads those
  `.nfo` files (every 10 minutes at most), and a programme on a TESN channel whose
  title matches one becomes `<title>` = the channel, `<sub-title>` = the video, and
  episode N (`xmltv_ns` `.N-1.`, `onscreen` `EN`) plus its date (`original-air-date`).
  N counts that channel's videos in the folder by upload date, the oldest being 1
  (`numberEpisodes`): a video downloaded later with an older date moves the ones
  after it up by one. Titles match without
  case, punctuation or emoji. A title found on two channels is left alone.
  Channel name: `<showtitle>`, else `<studio>`, else the channel folder. Team names, times, best-of and
  stage only: never scores. Replaces the `tesn-epg` stack once Jellyfin points here.

Checks: `npm test` (plan API, live watch, reset signature, XMLTV) and
`npm run gate:p3-render` (replays the fixture plan through the real `tesn_render.py`
against the P2 gate's fake ErsatzTV: same steps as the planner, which the P2 gate
compared with the scripts; plus the saved-plan and day-grid fallbacks). Uses
`TESN_DB_PATH`: point it at a scratch database.

### Switching a channel over

1. Add 199 TESN Lab under **Channels** (a copy of 102), create it in ErsatzTV with a
   Scripted schedule `tesn_render_199`, write `render.json`, reset its playout.
2. A match week on 199: compare it with 102 (blocks, recap, Plat Chat moves).
3. Switch 102's playout to `tesn_render_102`, then 101's. The old scripts stay in
   ErsatzTV's folder for one rollback.
4. Retire: the `warm` and `tesn_live_watch.py` crons, the `tesn-epg` stack, the
   `epg_*.json` / `live_end.json` files; point Jellyfin at `/xmltv.xml`.

## Sign-in

Built-in username + password (scrypt hash in SQLite, 30-day session cookie;
only a SHA-256 of the session token is stored). Every page, Server Action and
API route checks the session through `src/auth/dal.ts`; `src/proxy.ts` only
redirects requests that carry no session cookie at all.

- **First account:** either open `/setup` once (only works while no account
  exists), or set `TESN_ADMIN_USERNAME` / `TESN_ADMIN_PASSWORD` so the account
  is created on start. The env pair is ignored once an account exists.
- **Change password:** `/account`. Changing it signs out every other browser.
- **OIDC (later, optional):** sessions record their sign-in `method` and
  `user.password_hash` may be null, so an OIDC provider (e.g. Authentik) can be
  added as a configurable extra method without changing the session layer.

## Branches, commits and releases

Versions and `CHANGELOG.md` are managed by [Release Please](https://github.com/googleapis/release-please).

1. Work on a branch (`feat/config-editor`, `fix/session-expiry`, …) and open a PR to `main`.
2. The PR title must be a [conventional commit](https://www.conventionalcommits.org/)
   (checked by `pr-title.yml`): `feat: event editor`, `fix(planner): Bo5 length`.
   PRs are **squash-merged**, so the title is the commit release-please reads.
3. Each merge to `main` updates an open **release PR** (version bump + changelog).
4. Merging the release PR tags `vX.Y.Z`, creates the GitHub release and publishes
   the image as `X.Y.Z`, `X.Y` and `latest`.

| Commit type | Version bump (while 0.x) | In changelog |
|---|---|---|
| `feat` | minor (0.1.0 → 0.2.0) | Features |
| `fix`, `perf` | patch | Bug Fixes / Performance |
| `feat!` / `BREAKING CHANGE:` footer | minor (major once ≥ 1.0) | ⚠ Breaking |
| `refactor`, `revert` | patch | Refactoring / Reverts |
| `docs`, `chore`, `ci`, `build`, `test`, `style` | none | hidden |

To force a version, add a `Release-As: 1.0.0` footer to a commit on `main`.

**Repo settings needed once:** Settings → General → Pull Requests: allow only
squash merging, default message "Pull request title". Settings → Actions →
General → Workflow permissions: "Read and write" and "Allow GitHub Actions to
create and approve pull requests" (release-please opens the release PR).

**Release PR checks without approval:** add a fine-grained personal access token
(this repo only; Contents and Pull requests: read and write) as the repo secret
`RELEASE_PLEASE_TOKEN`. Without it the release PR comes from `github-actions[bot]`
and GitHub waits for a maintainer to approve its checks on every update.

## Deploy

1. Images in `ghcr.io/4rn0d/tesn`: `latest` / `X.Y.Z` / `X.Y` = releases,
   `main` + `sha-<short>` = every merge to `main`, `dev` + `dev-<short>` = a push to
   the `dev` branch or **Actions → Build → Run workflow** on any branch.
2. Komodo stack `tesn` on Odin uses `docker-compose.yaml`; the
   definition is kept in `4rn0d/HomeLab`. Data lives in `./data` of the stack.
3. Remote access only through NetBird / netbird-traefik. Never public.
4. **Test before releasing:** the `tesn-dev` stack (`deploy/docker-compose.dev.yaml`,
   `deploy/komodo/tesn-dev.toml`) runs the `dev` image next to the real one, on its own
   port (8412) and data, with `TESN_ERSATZTV_RESETS=off` so it never resets a playout.
   Build a branch as `dev`, redeploy `tesn-dev`, try it, then merge.

The version tells builds apart (`next.config.ts`): `0.3.0` is a release;
`0.3.0-dev.7+e4df364` a `dev` build 7 commits after v0.3.0 at commit `e4df364`
(`-main.7`, `-pr.7`, `-local.7` likewise). The sidebar shows a DEV / MAIN / LOCAL badge
on anything but a release; hover it for the branch and build time. `/api/health`
reports `version` and `channel`.

| Env | Default | |
|---|---|---|
| `TESN_DB_PATH` | `/data/tesn.db` (image) | SQLite file |
| `TESN_MIGRATIONS_DIR` | `/app/drizzle` (image) | migrations folder |
| `TESN_ADMIN_USERNAME` / `TESN_ADMIN_PASSWORD` | unset | create the first account on start (10+ char password) |
| `TESN_COOKIE_SECURE` | auto (`X-Forwarded-Proto: https`) | force `true`/`false` for the session cookie |
| `PORT` | `3000` | container port |
| `TESN_ERSATZTV_API_KEY` | unset | ErsatzTV API key for playout resets (or enter it under Settings) |
| `TESN_WORKER` | on | `off` stops the background jobs (a second instance on the same DB) |
| `TESN_ERSATZTV_RESETS` | (on) | `off`: never reset ErsatzTV playouts (test instances) |
| `TESN_STREAMLINK` | `streamlink` | streamlink binary for the live-end watch (installed in the image) |
| `PUID` / `PGID` | `1000` / `1000` | user the app runs as; the entrypoint gives it `/data` on start, then drops root |
