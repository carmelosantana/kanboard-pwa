# Pwa live check

A throwaway stack (kanboard:e2e) with stock Kanboard, Harbor 2.5.0 (`v2.5.0`, 2e6f4ed) and Pwa mounted read-only.
There is no Caddy route and no web-server config for the worker.

| Stack | URL | Server |
|---|---|---|
| root install | `http://localhost:8086/` | the image's nginx |
| subdirectory install | `http://localhost:8087/kanboard/` | `php -S`, URL rewriting off |

The paths in `docker-compose.e2e.yml` assume the harness layout: this repo at `kanboard-plugins/Pwa`, with Harbor beside it.

## Run

```bash
docker compose -f Test/e2e/docker-compose.e2e.yml up -d
PLAYWRIGHT=~/.claude/render-harness/node_modules/playwright node Test/e2e/pwa-check.mjs
docker compose -f Test/e2e/docker-compose.e2e.yml down -v
```

The script seeds one made-up project and task over JSON-RPC (admin/admin), so run it on a fresh stack. For the
offline check it stops and restarts the `kb-e2e-pwa` container. Harbor paints from its own settings, not from
`prefers-color-scheme`, so the phone matrix sets `harbor_guest_theme` and the user's Harbor theme for each half.

## What it checks

- Root and subdirectory: `Page.getInstallabilityErrors` is `[]`. The worker script is the controller URL, its
  scope is the base path, and it controls the page. The page has exactly one viewport tag, with the frozen content.
- Root, after the dashboard and a task view: one cache, `pwa-static-0.1.0`, holding only `assets/` and
  `plugins/*/Assets/` entries plus the offline page.
- Root, with the container stopped: a navigation shows "You're offline".
- Root, after clicking the logout link: every signed-in entry is dropped, and the precache (offline page and icon)
  stays. Anything else left in the cache is a file the login page itself loaded. With the container stopped again,
  a navigation still shows "You're offline".
- Phone matrix, 390×844, light and dark: the login page and the dashboard, WebP shots under `shots/`.

## Last run (2026-11-30)

Exit code 0.

```
PASS root: installable Page.getInstallabilityErrors = []
PASS root: worker {"scope":"http://localhost:8086/","script":"http://localhost:8086/?controller=PwaController&action=worker&plugin=Pwa","controlled":true}
PASS root: viewport ["width=device-width, initial-scale=1, viewport-fit=cover"]
PASS root: cache 17 entries, offline page + static assets only
PASS root: offline Kanboard You're offline Retry
PASS shot offline-desktop-light.webp 4 KB
PASS root: logout 17 entries before, 4 after (precache + login page assets)
PASS root: offline after logout Kanboard You're offline Retry
PASS subdir: installable Page.getInstallabilityErrors = []
PASS subdir: worker {"scope":"http://localhost:8087/kanboard/","script":"http://localhost:8087/kanboard/?controller=PwaController&action=worker&plugin=Pwa","controlled":true}
PASS subdir: viewport ["width=device-width, initial-scale=1, viewport-fit=cover"]
PASS shot login-phone-light.webp 6 KB
PASS shot dashboard-phone-light.webp 15 KB
PASS matrix light: theme-color ["(prefers-color-scheme: light) #f9f7f5","(prefers-color-scheme: dark) #080f17"]
PASS shot login-phone-dark.webp 6 KB
PASS shot dashboard-phone-dark.webp 15 KB
PASS matrix dark: theme-color ["(prefers-color-scheme: light) #f9f7f5","(prefers-color-scheme: dark) #080f17"]
ALL PASS
```
