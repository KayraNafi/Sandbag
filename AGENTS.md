# Sandbag Agent Guidelines

## Local Web Dev Server (Same-Origin Required)

The API (`apps/api`) intentionally has **no CORS** headers.

- **Do NOT** run Expo web with `EXPO_PUBLIC_API_URL=http://localhost:8080` and tell the user to open `http://localhost:8081` — cross-origin requests will fail in the browser with `"Can’t reach the server. Check your connection."`.
- **DO** run all three pieces together and give the user **`http://localhost:3000`**:
  1. API (`@sandbag/api`): `npm run dev:memory -w @sandbag/api` (listens on `127.0.0.1:8080`; set `DATA_DIR=...` when using persisted/loaded local data).
  2. Expo web (`@sandbag/mobile`): `npm run web -w @sandbag/mobile` with **`EXPO_PUBLIC_API_URL` unset**, so `apps/mobile/src/api/client.ts` calls `/api` on its own origin.
  3. A local HTTP + WebSocket reverse proxy on `http://localhost:3000` forwarding `/api/*` (stripping the `/api` prefix) to `127.0.0.1:8080` and everything else (including WebSocket upgrades for Metro HMR) to `127.0.0.1:8081`.

## Loading Production Data for Local Dev

When the user asks to load production data into the local dev server:

1. Dump only public data from production (`ssh root@pve "pct exec 101 -- docker compose -f /opt/novaden/services/sandbag/deploy/compose.yaml exec -T db pg_dump -U sandbag --schema=public --data-only --inserts --disable-triggers ... sandbag"`), **excluding** sensitive/side-effect tables:
   - `push_tokens`
   - `web_push_subscriptions`
   - `integrations`
   - `integration_imports`
   - `api_keys`
   - `auth_sessions`
2. Load into a fresh local PGlite directory (outside git, e.g. scratch dir):
   - Run Drizzle migrations (`apps/api/migrations`) first.
   - Strip any leading `\` psql meta-commands (such as `\restrict` / `\unrestrict`).
   - Execute wrapped in:
     ```sql
     SET session_replication_role = 'replica';
     -- dump SQL here
     SET session_replication_role = 'origin';
     SET search_path TO public;
     ```
     (`pg_dump` clears `search_path`, so resetting `search_path` is required before subsequent queries.)
   - Reset all user passwords in the local PGlite copy to `demo-password-123` using `@node-rs/argon2` (`UPDATE users SET password_hash = $1`).
   - Call `await pglite.close()` before starting the API against that `DATA_DIR`.
3. Remove the temporary SQL dump file after loading, and never commit production data.
4. Never open the same PGlite `DATA_DIR` from two processes at once, and always stop the API with `SIGINT`/`SIGTERM` (not `SIGKILL`).

## Deployment & Releases

Always follow [docs/DEPLOY.md](docs/DEPLOY.md) for backups, API/web deploys, Android APK builds, and GitHub pushes (`gh auth switch --user KayraNafi`).
