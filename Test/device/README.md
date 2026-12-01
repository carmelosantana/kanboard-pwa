# Device lanes

| Lane | What it proves | Where it runs |
|---|---|---|
| `iphone-tunnel.sh` with `iphone-checklist.md` | The real thing on Carmelo's iPhone: install, standalone mode, the home-screen icon, Remember Me in the app's own cookie jar, offline, safe areas | This host plus a Cloudflare quick tunnel, with a person present |
| `.github/workflows/ios-simulator.yml` with `ios-sim.mjs` | Mobile Safari on an iPhone simulator: sign-in, the readiness checks, the worker, Install app and the how-to, offline, and Remember Me within one session. The landscape safe area is attempted and skips; see Known limits. | GitHub Actions on `macos-15`: on demand, on pull requests that touch the lane or browser-facing code, and after a `v*` tag as a post-release check (the PR run is the gate) |

## iOS Simulator lane

The workflow:
- serves stock Kanboard v1.2.47 with Harbor v2.5.0 and this checkout from `php -S localhost:8080`, with URL rewriting off. The simulator shares the runner's network, so `localhost` counts as a secure context;
- replaces the `admin` password with a random one;
- boots the newest available iPhone simulator that is not an SE, so it has a notch and safe areas;
- drives Mobile Safari through `safaridriver` (`safari:useSimulator`).

`ios-sim.mjs` speaks raw W3C WebDriver through `webdriver.mjs`, with no npm dependencies. Screenshots and the PHP and
safaridriver logs are uploaded as the `ios-sim` artifact.

**Run it:** open a pull request that touches the lane, `Assets/`, `Template/`, `Controller/`, `Service/` or `Plugin.php`. Once the workflow is on `main`, you can also use Actions → ios-simulator → Run workflow on any branch. A `v*` tag push also runs it.

**Cost:**
- macOS minutes are free while the repo is public. On a private repo they bill at a higher rate, and the triggers above keep them bounded.
- Each run takes about 10 to 15 minutes.
- Standing chore: Xcode and simulator image updates on GitHub's runners can break the lane, and the boot step picks the newest iPhone runtime each time.

**Last green run:** [46579410582](https://github.com/carmelosantana/kanboard-pwa/actions/runs/46579410582),
2026-12-01, `p3-ios` 6bac506, on an iPhone 16 Plus simulator. The first green run,
[46578376974](https://github.com/carmelosantana/kanboard-pwa/actions/runs/46578376974), used an iPhone SE.

```
PASS login Remember Me cookie is persistent
PASS readiness secure-context=ok manifest=ok service-worker=ok
PASS worker http://localhost:8080/
PASS me-sheet
PASS install
PASS offline You're offline
PASS remember-me KB_RM alone signs the user back in (relaunch: real-iPhone gate)
SKIP safe-area Screen Orientation lock is unsupported
```

**Known limits, all checked on the real iPhone instead (`iphone-checklist.md`, release gate):**
- **Relaunch persistence:** safaridriver gives each new session clean storage, so it cannot test Remember Me surviving
  an app relaunch. The lane drops `KB_SID` within one session instead.
- **Safe areas:** Mobile Safari cannot lock landscape under automation, and an SE has no notch. The boot step now
  avoids SE models; the check still skips while orientation can't be locked.
- **Lessons from the first five runs:**
  - safaridriver needs Remote Automation turned on in the simulator's Safari defaults;
  - its element click does not submit forms on iOS, so the lane taps and submits in the page;
  - Harbor's `.form-login` is a `<section>`, and the form is inside it.

## Home-screen install in the Simulator (P3 Task 4)

This was not attempted on a runner. A web clip can only reach the home screen through Safari's Share sheet or a
configuration profile, and both need taps in the simulator's UI. `xcrun simctl` has no command to install a profile
or add a web clip, and WebDriver drives web content, not Safari's native UI. Automating it would take an XCUITest
target driving SpringBoard, which is a native Xcode project the plan rules out. Standalone mode, the home-screen
cookie jar and Remember Me after a relaunch therefore stay on the real-iPhone release gate.
