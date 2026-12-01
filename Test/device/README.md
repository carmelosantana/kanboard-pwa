# Device lanes

| Lane | What it proves | Where it runs |
|---|---|---|
| `iphone-tunnel.sh` with `iphone-checklist.md` | The real thing on Carmelo's iPhone: install, standalone mode, the home-screen icon, Remember Me in the app's own cookie jar, offline, safe areas | This host plus a Cloudflare quick tunnel, with a person present |
| `.github/workflows/ios-simulator.yml` with `ios-sim.mjs` | Mobile Safari on an iPhone simulator: sign-in, the readiness checks, the worker, Install app and the how-to, offline, Remember Me after Safari is killed, the landscape safe area | GitHub Actions on `macos-15`: on demand, on `v*` tags, and on pull requests that touch the lane, `Assets/` or `Template/` |

## iOS Simulator lane

The workflow:
- serves stock Kanboard v1.2.47 with Harbor v2.5.0 and this checkout from `php -S localhost:8080`, with URL rewriting off. The simulator shares the runner's network, so `localhost` counts as a secure context;
- replaces the `admin` password with a random one;
- boots the newest available iPhone simulator;
- drives Mobile Safari through `safaridriver` (`safari:useSimulator`).

`ios-sim.mjs` speaks raw W3C WebDriver through `webdriver.mjs`, with no npm dependencies. Screenshots and the PHP and
safaridriver logs are uploaded as the `ios-sim` artifact.

**Run it:** open a pull request that touches the lane, `Assets/` or `Template/`. Once the workflow is on `main`, you can also use Actions → ios-simulator → Run workflow on any branch. A `v*` tag push also runs it.

**Cost:**
- macOS minutes are free while the repo is public. On a private repo they bill at a higher rate, and the triggers above keep them bounded.
- Each run takes about 10 to 15 minutes.
- Standing chore: Xcode and simulator image updates on GitHub's runners can break the lane, and the boot step picks the newest iPhone runtime each time.

**Last run:** not yet run. The first run needs `p3-ios` pushed (Task 3).
