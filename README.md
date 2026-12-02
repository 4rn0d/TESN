# TESN Control

Config and planning for the TESN channels (101, 102, 199). Next.js + SQLite,
built to GHCR by GitHub Actions and deployed as a Komodo stack on Odin. See the
build plan for phases; this is **P0 · Foundations**.

## Local

```sh
npm install
npm run dev            # http://localhost:3000 — migrations run on start
```

On first visit with an empty database you are sent to `/setup` to create the
admin account.

- `GET /api/health` → version and database status (503 if the DB is unusable). Public.
- Schema lives in `src/db/schema.ts`. After changing it: `npm run db:generate`
  and commit the new file in `drizzle/`. It is applied on the next start.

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

## Deploy

1. Push to `main` → `ghcr.io/4rn0d/tesn:latest` (+ `sha-<short>`).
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
