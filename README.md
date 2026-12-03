# TESN Control

Config and planning for the TESN channels. Next.js + SQLite, built to GHCR by
GitHub Actions and deployed as a docker containern. See the build plan for
phases; done so far: **P0 · Foundations**, **P1 · Config**, **P2 · Planner + timeline**
(offline gate passed; the week-long shadow on 199 needs P3's renderer).

## Local

```sh
npm install
npm run dev            # http://localhost:3000 — migrations run on start
npm test               # config round-trip and validation tests
```

On first visit with an empty database you are sent to `/setup` to create the
admin account. To start from the VCT setup, import `config/sample.yaml` under
**Import / export**.

- `GET /api/health` → version and database status (503 if the DB is unusable). Public.
- Schema lives in `src/db/schema.ts`. After changing it: `npm run db:generate`
  and commit the new file in `drizzle/`. It is applied on the next start.
  **Never edit a migration that has been applied anywhere**; always add a new one.

## Config

Everything the old scripts kept as constants lives in SQLite and is edited in
the UI: services and timing (**Settings**), classification rules (**Rules**),
regions and their official broadcasts (**Broadcasts**, one page per broadcast), channels with
their content pools, day grid and anchored shows (**Channels**), and on-screen
graphics presets (**Graphics**).

Every change validates the whole config (unknown pools, overlapping dayparts,
duplicate live keys, carrying a broadcast that has no relay search yet,
invalid regexes, `https://` Dispatcharr…) and is refused as a whole if anything is
wrong. The shape is defined once, in `src/config/schema.ts`; defaults in
`src/config/defaults.ts`.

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
   `deploy/komodo/compose.yaml`) and saves the UUID, file and relay search on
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
   `main` + `sha-<short>` = every merge to `main`.
2. Komodo stack `tesn` on Odin uses `deploy/komodo/compose.yaml`; the
   definition is kept in `4rn0d/HomeLab`. Data lives in `./data` of the stack.
3. Remote access only through NetBird / netbird-traefik. Never public.

| Env | Default | |
|---|---|---|
| `TESN_DB_PATH` | `/data/tesn.db` (image) | SQLite file |
| `TESN_MIGRATIONS_DIR` | `/app/drizzle` (image) | migrations folder |
| `TESN_ADMIN_USERNAME` / `TESN_ADMIN_PASSWORD` | unset | create the first account on start (10+ char password) |
| `TESN_COOKIE_SECURE` | auto (`X-Forwarded-Proto: https`) | force `true`/`false` for the session cookie |
| `PORT` | `3000` | container port |
| `PUID` / `PGID` | `1000` / `1000` | user the app runs as; the entrypoint gives it `/data` on start, then drops root |
