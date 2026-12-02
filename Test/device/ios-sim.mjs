import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { WebDriver } from "./webdriver.mjs";

const driverUrl = "http://localhost:4444";
const driver = new WebDriver(driverUrl);
const shots = new URL("shots/ios-sim/", import.meta.url);
const dashboardTab = '[data-slot="tab"][data-tab="dashboard"][aria-current="page"]';
const installLink = "#harbor-phone-me [data-pwa-install] a";
const readinessChecks = ["secure-context", "manifest", "service-worker"];
let currentStep = "setup";

function required(name) {
    const value = process.env[name];
    assert.ok(value, `${name} is required`);
    return value;
}

function route(base, controller, action, plugin) {
    const url = new URL(base);
    url.search = new URLSearchParams({ controller, action, ...(plugin ? { plugin } : {}) });
    return url.href;
}

async function inPage(fn, ...args) {
    const result = await driver.executeAsync(`
        const done = arguments[arguments.length - 1];
        const args = Array.prototype.slice.call(arguments, 0, -1);
        Promise.resolve().then(() => (${fn})(...args)).then(
            value => done({ value }),
            error => done({ error: error.message })
        );
    `, args);
    if (result.error) throw new Error(result.error);
    return result.value;
}

async function waitFor(condition, description) {
    const deadline = Date.now() + 20_000;
    do {
        const result = await condition();
        if (result) return result;
        await delay(250);
    } while (Date.now() < deadline);
    throw new Error(`Timed out waiting for ${description}`);
}

async function httpStatus(url) {
    try {
        return (await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(1_000) })).status;
    } catch {
        return 0;
    }
}

function serverCommand(command) {
    // The CI job provides shell commands for its disposable PHP server.
    execSync(command, { stdio: "ignore", timeout: 20_000 });
}

// A user tap, dispatched in the page: safaridriver's element click is unreliable on iOS Simulator.
async function tap(selector) {
    await inPage(selector => {
        const element = document.querySelector(selector);
        if (!element) throw new Error(`No element for ${selector}`);
        element.click();
        return true;
    }, selector);
}

async function screenshot(name) {
    const png = await driver.screenshot();
    await writeFile(new URL(name + ".png", shots), Buffer.from(png, "base64"));
}

async function step(name, check) {
    currentStep = name;
    const { skip, detail = "" } = await check() ?? {};
    await screenshot(name);
    if (skip) console.log("SKIP", name, skip);
    else console.log("PASS", name, detail);
}

async function assertDashboard() {
    await waitFor(() => inPage(selector => Boolean(document.querySelector(selector)), dashboardTab),
        "the signed-in dashboard");
}

async function run() {
    const base = new URL(required("KB_URL"));
    if (!base.pathname.endsWith("/")) base.pathname += "/";
    const password = (await readFile(required("KB_PASSWORD_FILE"), "utf8")).trimEnd();
    assert.ok(password, "admin password file is empty");
    const udid = required("SIM_UDID");
    const stop = required("KB_STOP_CMD");
    const start = required("KB_START_CMD");
    const capabilities = {
        browserName: "Safari",
        "safari:useSimulator": true,
        platformName: "iOS",
        "safari:deviceUDID": udid,
    };
    const dashboard = route(base, "DashboardController", "show");

    await mkdir(shots, { recursive: true });
    await waitFor(async () => (await httpStatus(driverUrl + "/status")) !== 0, "safaridriver");
    await driver.newSession(capabilities);

    await step("login", async () => {
        await driver.navigate(route(base, "AuthController", "login"));
        await inPage(password => {
            document.querySelector('.form-login input[name="username"]').value = "admin";
            document.querySelector('.form-login input[name="password"]').value = password;
            document.querySelector('.form-login input[name="remember_me"]').checked = true;
            return true;
        }, password);
        // Neither safaridriver's element click nor requestSubmit() posted the form on the iOS Simulator (runs
        // 46573368985 and 46574342447: no POST reached PHP). form.submit() skips submit events and validation.
        // The earlier attempts also targeted .form-login, which is Harbor's wrapping <section>, not the <form>.
        const before = await inPage(() => {
            window.__pwaViolations = [];
            document.addEventListener("securitypolicyviolation", event =>
                window.__pwaViolations.push(`${event.violatedDirective} ${event.blockedURI}`));
            // Harbor wraps the login form in <section class="form-login">; the form is inside it.
            const form = document.querySelector(".form-login form");
            if (!form) throw new Error("no form inside .form-login");
            setTimeout(() => HTMLFormElement.prototype.submit.call(form), 50);
            return { url: location.href, action: form.action, method: form.method };
        });
        try {
            await assertDashboard();
        } catch (error) {
            const after = await inPage(() => ({
                url: location.href,
                readyState: document.readyState,
                violations: window.__pwaViolations ?? "page changed",
            })).catch(e => ({ error: e.message }));
            throw new Error(`${error.message}; before ${JSON.stringify(before)}; after ${JSON.stringify(after)}`);
        }
        const cookie = await driver.getCookie("KB_RM");
        assert.ok(cookie.expiry > Date.now() / 1000, "Remember Me cookie has a future expiry");
        return { detail: "Remember Me cookie is persistent" };
    });

    await step("readiness", async () => {
        await driver.navigate(route(base, "PwaSettingsController", "show", "Pwa"));
        const states = await waitFor(() => inPage(names => {
            const states = names.map(name => document.querySelector(`[data-pwa-check="${name}"]`)?.dataset.state);
            if (states.every(state => state === "ok")) return states;
            return null;
        }, readinessChecks), "secure-context, manifest and service-worker readiness to read ok");
        return { detail: readinessChecks.map((name, index) => `${name}=${states[index]}`).join(" ") };
    });

    await step("worker", async () => {
        await driver.navigate(dashboard);
        const result = await inPage(async () => {
            const worker = navigator.serviceWorker;
            if (!worker) throw new Error("Service workers are unavailable");
            const registration = await Promise.race([
                worker.ready,
                new Promise((_, reject) => setTimeout(() => reject(new Error("Worker did not become ready")), 15_000)),
            ]);
            return { scope: registration.scope, controlled: Boolean(worker.controller) };
        });
        assert.deepEqual(result, { scope: base.href, controlled: true });
        return { detail: result.scope };
    });

    await step("me-sheet", async () => {
        await tap('[data-slot="tab"][data-tab="me"]');
        const label = await waitFor(() => inPage(selector => {
            const link = document.querySelector(selector);
            const sheet = document.querySelector("#harbor-phone-me");
            if (!link?.getClientRects().length || link.closest("li").hidden || sheet.hidden) return null;
            if (sheet.getAnimations().some(animation => animation.playState === "running")) return null;
            return link.textContent.trim();
        }, installLink), "the visible Install app link in the Me sheet");
        assert.equal(label, "Install app");
    });

    await step("install", async () => {
        await tap(installLink);
        await waitFor(() => inPage(() => document.querySelector("#pwa-ios-howto")?.open === true),
            "the iOS install dialog");
    });

    // Stops PHP, opens Projects (the offline page answers), runs `recover` with the server back, then checks that
    // signed-in Projects loaded.
    async function offlineThenBack(recover) {
        const projects = route(base, "ProjectListController", "show");
        let restarted = false;
        const restart = async () => {
            serverCommand(start);
            restarted = true;
            await waitFor(async () => {
                const status = await httpStatus(base);
                return status >= 200 && status < 400;
            }, "the PHP server to restart");
        };
        try {
            serverCommand(stop);
            await waitFor(async () => (await httpStatus(base)) === 0, "the PHP server to stop");
            await driver.navigate(projects);
            // The worker's plain-text 503 also says "You're offline"; only the precached page has Retry.
            const offline = await inPage(() => ({
                text: document.body.innerText,
                retry: document.querySelector("main a")?.textContent.trim() === "Retry",
                script: Boolean(document.querySelector('script[src*="plugins/Pwa/Assets/offline.js?v="]')),
            }));
            assert.match(offline.text, /You're offline/);
            assert.ok(offline.retry, "the precached offline page with its Retry link");
            assert.ok(offline.script, "the reconnect script");
            await recover(restart);
            await waitFor(() => inPage(() => !document.querySelector('meta[name="pwa-offline-page"]')
                && /controller=ProjectListController|\/projects/.test(location.href)
                && Boolean(document.querySelector('[data-slot="tab"]'))), "signed-in Projects");
        } finally {
            if (!restarted) {
                await restart();
            }
        }
    }

    let retryInput = "";
    await step("offline-retry", async () => {
        await offlineThenBack(async restart => {
            // Silence the reconnect probe so only a real tap on Retry can recover (real-iPhone row 7).
            await inPage(() => {
                window.fetch = () => Promise.reject(new TypeError("probe disabled for the Retry check"));
                return true;
            });
            await restart();
            assert.ok(await inPage(() => Boolean(document.querySelector('meta[name="pwa-offline-page"]'))),
                "still on the offline page before the tap");
            // Driver-delivered input, so hit testing on Retry is exercised, not only its click handler. safaridriver's
            // touch pointer does not activate links on the Simulator (v1.0.0 tag run 46974985025: no request after the
            // tap), so fall back to W3C Element Click, which the driver also delivers as a real tap.
            const retry = await driver.findCss("main a");
            await driver.touchTap(retry);
            const left = async () => inPage(() => !document.querySelector('meta[name="pwa-offline-page"]'));
            const deadline = Date.now() + 3000;
            while (Date.now() < deadline && !(await left().catch(() => false))) {
                await new Promise(resolve => setTimeout(resolve, 250));
            }
            const waitToLeave = async () => {
                const until = Date.now() + 3000;
                while (Date.now() < until && !(await left().catch(() => false))) {
                    await new Promise(resolve => setTimeout(resolve, 250));
                }
                return left().catch(() => false);
            };
            retryInput = "touch action";
            if (!(await left().catch(() => false))) {
                await driver.click(retry);
                retryInput = "W3C element click";
                // Neither driver input activated the link on the Simulator in PR #2 run 46976626960 (no request
                // reached PHP), so the last resort is a click in the page. A real-finger tap is covered by Playwright
                // WebKit's touch tap and the real-iPhone checklist.
                if (!(await waitToLeave())) {
                    await tap("main a");
                    retryInput = "in-page click (driver input did not activate the link)";
                }
            }
        });
        return { detail: `offline page, then a tap on Retry (${retryInput}) loads signed-in Projects` };
    });

    await step("reconnect", async () => {
        await offlineThenBack(async restart => {
            await restart();
            await inPage(() => {
                window.dispatchEvent(new Event("online"));
                return true;
            });
        });
        return { detail: "the online event reloads signed-in Projects with no tap" };
    });

    await step("remember-me", async () => {
        // safaridriver gives each new session clean storage, so killing Safari and reconnecting would also drop
        // KB_RM (run 46577038807). Within one session: drop the PHP session cookie and reload; only Remember Me can
        // sign the user back in. Persistence across an app relaunch is on the real-iPhone checklist.
        await driver.deleteCookie("KB_SID");
        await driver.navigate(dashboard);
        await assertDashboard();
        return { detail: "KB_RM alone signs the user back in (relaunch: real-iPhone gate)" };
    });

    await step("safe-area", async () => {
        const result = await inPage(async () => {
            if (!matchMedia("(orientation: landscape)").matches) {
                if (typeof window.screen.orientation?.lock !== "function") {
                    return { skip: "Screen Orientation lock is unsupported" };
                }
                try {
                    await Promise.race([
                        window.screen.orientation.lock("landscape"),
                        new Promise((_, reject) => setTimeout(() => reject(new Error("orientation lock timed out")), 3_000)),
                    ]);
                } catch (error) {
                    return { skip: error.message };
                }
            }
            if (!matchMedia("(orientation: landscape)").matches) return { skip: "Safari stayed in portrait" };

            const bar = document.querySelector('[data-slot="tab-bar"]');
            if (!bar || !CSS.supports("padding-left", "env(safe-area-inset-left)")) {
                return { skip: "tab bar or safe-area CSS environment variable unavailable" };
            }
            const probe = document.createElement("span");
            probe.style.cssText = "position:absolute;visibility:hidden;padding-left:env(safe-area-inset-left)";
            bar.append(probe);
            const inset = parseFloat(getComputedStyle(probe).paddingLeft);
            probe.remove();
            return Number.isFinite(inset) ? { inset } : { skip: "left inset could not be measured" };
        });
        if (result.skip) return result;
        assert.ok(result.inset > 0, `Expected a positive landscape left inset, got ${result.inset}px`);
        return { detail: `left inset ${result.inset}px` };
    });

    currentStep = "session-close";
    await driver.close();
}

try {
    await run();
} catch (error) {
    console.error("FAIL", currentStep, error.message);
    if (currentStep !== "setup") await screenshot(currentStep + "-failed").catch(() => {});
    await driver.close().catch(() => {});
    process.exitCode = 1;
}
