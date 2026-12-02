# iPhone prototype checklist (Pwa P2, Kanboard #7726)

The P1 app shell, with the worker URL served as a path, on your iPhone over HTTPS from a real site. You need no Mac
and no account.

## Start

1. On this machine, run `Test/device/iphone-tunnel.sh up`. It starts a fresh throwaway Kanboard with Harbor and
   Pwa, replaces `admin`/`admin` with a random password, seeds a "Phone Demo" project and prints an
   `https://….trycloudflare.com` URL.
2. Read the password from `Test/device/.run/admin-password` on this machine. Don't paste it into chat or onto the
   board.
3. The URL is public while the tunnel is up. Run `Test/device/iphone-tunnel.sh down` as soon as you finish.

Tunnel image: `cloudflare/cloudflared:2026.11.2`. `up` prints its digest; copy it here on the first run.

## Steps

| # | Step | Pass/Fail | Notes |
|---|---|---|---|
| 1 | Open the URL in Safari. Sign in as `admin` with **Remember Me** ticked. | | |
| 2 | Avatar menu → Settings → Pwa: Secure context, Manifest and Service worker all read **Passed**. | | |
| 3 | Share → **Add to Home Screen**: the name reads "Kanboard" and the icon is the Pwa default. Tap **Add**. | | |
| 4 | Launch from the home screen. No Safari bars appear, the status bar matches the theme, and the tab bar sits above the home indicator. | | |
| 5 | Swipe the app away in the app switcher, then reopen it. You're still signed in. | | |
| 6 | Tap Dashboard, Boards, Search, New and Me. Each one opens inside the app. | | |
| 7 | Turn on Airplane mode, then open Boards: "You're offline" shows. Turn Airplane mode off and tap **Retry**: the page loads. | | |
| 8 | Log out. Turn on Airplane mode and reopen the app: "You're offline" still shows. | | |
| 9 | Tap a link that leaves the site, such as the one in a task description. P1 has no standalone link handling, so write down what happens. This is the baseline for Task 4. | | |

Send the filled table back, then run `Test/device/iphone-tunnel.sh down`.

## Automated pre-check (not real iOS)

Run on 2026-12-01 with Playwright WebKit (1.62.1), `iPhone 15` device profile, against
`Test/device/iphone-tunnel.sh local` (`http://localhost:8086`, no tunnel):

| # | Result |
|---|---|
| 2 | Passed: `secure-context=ok`, `manifest=ok`, `service-worker=ok` |
| 4 | Tab bar padding-bottom is `0px`, which is expected because the emulator has no home indicator. Safe areas need a real device (step 4 above) or the iOS Simulator in P3. |
| 5 | Signing in with Remember Me sets `KB_RM` as a persistent cookie. A new context that has only `KB_RM` opens the dashboard signed in. |
| 6 | Dashboard → `/dashboard`, Boards → `/projects`, Search → `/search`, New and Me open their sheets. |
| 7 | The worker registers with scope `/`, served from the controller URL. With the container stopped, a navigation shows "Kanboard You're offline Retry". |
| 8 | Covered by `Test/e2e/pwa-check.mjs` (Chromium), which shows "You're offline" after logout. |

Steps 1, 3 and 9, the home-screen install, the status bar and iOS's separate cookie jar for home-screen apps can only
be checked on the phone.

## Release gate (1.0.0)

Run this on the release candidate (P3, Kanboard #7742), with the steps above. Start with `Test/device/iphone-tunnel.sh up`.
For row R2, sign in as admin and upload any square photo (at least 512 × 512) in Settings → Pwa *before* you add the
app to the home screen.

| # | Step | Pass/Fail | Notes |
|---|---|---|---|
| R1 | Avatar menu (or the Me tab) → **Install app** opens "Install on iPhone" with three steps. Close it. | | |
| R2 | After uploading a custom icon, Share → Add to Home Screen shows that icon, not the Kanboard one. Add it. | | |
| R3 | Open the app from the home screen. It starts **signed out**: iOS gives home-screen apps their own cookies. Sign in with Remember Me ticked. | | |
| R4 | Swipe the app away and reopen it. You are still signed in, which proves Remember Me survives a relaunch. | | |
| R5 | In a task, tap a link to another site. It opens in Safari and the app stays where it was. | | |
| R6 | Tap a `mailto:` link, for example an email in a task description. Mail opens. | | |
| R7 | Turn the phone to landscape on the board. The tab bar and content clear the notch and home indicator. | | |
| R8 | If you use 2FA: sign out, then sign in inside the app with the 6-digit code. You land on the dashboard. | | |
| R9 | Rows 7 and 8 above (offline before and after logout) pass inside the installed app. | | |

### Reconnect rows (added 2026-12-02 after row 7 failed, Kanboard #7742 c9855)

Run these in the installed app, with the same install as R3.

| # | Step | Pass/Fail | Notes |
|---|---|---|---|
| C1 | Turn on Airplane mode, then open Boards: "You're offline" shows with a **Retry** button. | | |
| C2 | Turn Airplane mode off and wait. Within about 30 seconds the app reloads Boards by itself, with no tap. | | |
| C3 | Repeat C1, then turn Airplane mode off and tap **Retry**: Boards loads, not the dashboard. | | |
| C4 | Repeat C1, then swipe the app away. Turn Airplane mode off and reopen the app: it loads normally. | | |
| C5 | Repeat C1, then send the app to the background, turn Airplane mode off and bring the app back: it reloads. | | |

**Device record:** commit `______`, worker version `______` (Settings → Pwa, or `pwa-static-<version>`), device `______`, iOS `______`.

Rows R3, R4 and R7 cover what the iOS Simulator lane cannot: the home-screen cookie jar, a relaunch, and the
landscape safe areas. See `README.md` in this folder.
