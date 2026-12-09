# Deploying Sandbag to Production

Production runs at **`https://sandbag.novaden.dev`** on Proxmox host `pve`, LXC `101` (`services`), in `/opt/novaden/services/sandbag`.

* **Reach the host:** `ssh root@pve "pct exec 101 -- ..."` (Tailscale policy refuses SSH as `kayra`).
* **Not a git checkout:** The server directory is plain files copied over via `tar`.
* **Never overwrite on the server:** `deploy/.env`, `deploy/.firebase`, `.signing`, and `deploy/data`.
* **Backups directory:** `/opt/novaden/services/sandbag-backups/`
* **GitHub push account:** Make sure `gh` is switched to the repo owner before pushing:
  ```sh
  gh auth switch --user KayraNafi
  git push origin pr8-integration
  ```

---

## 1. Take Backups First

Pick a short tag (e.g. `TAG=ux-20261209`) and back up DB, code, web, and current Docker images:

```sh
TAG=my-release
ssh root@pve "pct exec 101 -- bash -euo pipefail -c '
  cd /opt/novaden/services/sandbag
  mkdir -p /opt/novaden/services/sandbag-backups
  docker compose -f deploy/compose.yaml exec -T db pg_dump -U sandbag -Fc sandbag > /opt/novaden/services/sandbag-backups/db-${TAG}.dump
  tar -czf /opt/novaden/services/sandbag-backups/code-${TAG}.tgz \
    --exclude=./deploy/data --exclude=./deploy/.env --exclude=./deploy/.firebase --exclude=./deploy/web --exclude=./node_modules .
  tar -czf /opt/novaden/services/sandbag-backups/web-${TAG}.tgz -C deploy web
  for img in sandbag-api sandbag-push sandbag-imports; do
    docker image inspect \"\${img}:latest\" >/dev/null 2>&1 && docker tag \"\${img}:latest\" \"\${img}:rollback-${TAG}\" || true
  done
'"
```

> **Note:** Always use `./`-prefixed `--exclude` paths with `tar`, and never chain `pg_dump` and `psql` via `exec -T` in a single heredoc command.

---

## 2. Deploy API & Workers (when `apps/api`, `packages/shared`, or `package*.json` changed)

Copy the changed server/shared files from git into `/opt/novaden/services/sandbag` (never copying `deploy/.env` or `deploy/data`):

```sh
git archive HEAD apps/api packages/shared package.json package-lock.json tsconfig.base.json Dockerfile \
  | ssh root@pve "pct exec 101 -- tar -C /opt/novaden/services/sandbag -xf -"
```

Rebuild and restart `api`, `push`, and `imports` (DB migrations run automatically on API startup):

```sh
ssh root@pve "pct exec 101 -- bash -euo pipefail -c '
  cd /opt/novaden/services/sandbag
  docker compose -f deploy/compose.yaml build api push imports
  docker compose -f deploy/compose.yaml up -d --no-deps api push imports
'"
```

Verify the API is healthy:

```sh
curl -sf https://sandbag.novaden.dev/api/healthz
```

---

## 3. Export & Deploy Web App (`deploy/web`)

Export locally with `EXPO_PUBLIC_API_URL` **unset** (so the web app calls `/api` on its own origin):

```sh
cd apps/mobile
env -u EXPO_PUBLIC_API_URL npx expo export -p web --output-dir ../../deploy/web
```

`deploy/web` is a bind mount into Caddy—update it **in place** (never swap the directory), and upload **non-HTML assets first**, then **`index.html` last** so clients never request a JS bundle that doesn't exist yet. Keep old `_expo/` bundles so active tabs don't break mid-session:

```sh
# 1. Upload non-HTML assets first
tar -C deploy/web --exclude=./index.html -cf - . \
  | ssh root@pve "pct exec 101 -- tar -C /opt/novaden/services/sandbag/deploy/web -xf -"

# 2. Upload index.html last
tar -C deploy/web -cf - index.html \
  | ssh root@pve "pct exec 101 -- tar -C /opt/novaden/services/sandbag/deploy/web -xf -"
```

---

## 4. Android Release APK (when shipping mobile changes)

* Build from a clean worktree (copy git-ignored `apps/mobile/google-services.json` into it).
* Release keystore: `novaden-v2/secrets/sandbag-release.keystore` (password in `.sandbag-keystore-password` beside it).
* Use JDK 17 (`JAVA_HOME=~/.gradle/jdks/eclipse_adoptium-17-amd64-linux.2` with `-Porg.gradle.java.installations.auto-detect=false -Porg.gradle.java.installations.paths=$JAVA_HOME`) and `EXPO_PUBLIC_API_URL=https://sandbag.novaden.dev/api`.
* Always deploy API changes **before** installing a new APK that depends on new routes.

---

## Rollback

To roll back containers:
```sh
ssh root@pve "pct exec 101 -- bash -euo pipefail -c '
  cd /opt/novaden/services/sandbag
  for img in sandbag-api sandbag-push sandbag-imports; do
    docker tag \"\${img}:rollback-${TAG}\" \"\${img}:latest\"
  done
  docker compose -f deploy/compose.yaml up -d --no-deps --no-build api push imports
'"
```
To roll back web: extract `/opt/novaden/services/sandbag-backups/web-${TAG}.tgz` into `/opt/novaden/services/sandbag/deploy/`.
