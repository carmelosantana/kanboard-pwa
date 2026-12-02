// Live check for Pwa P1 on the throwaway stack in docker-compose.e2e.yml (see README.md).
//   PLAYWRIGHT=~/.claude/render-harness/node_modules/playwright node Test/e2e/pwa-check.mjs
// Exits non-zero on the first failed assertion. Stops and restarts the root container for the offline check.
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const { chromium, webkit, devices } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || "playwright");

const ROOT = process.env.PWA_ROOT ?? "http://localhost:8086/";
const SUBDIR = process.env.PWA_SUBDIR ?? "http://localhost:8087/kanboard/";
const CONTAINER = process.env.PWA_CONTAINER ?? "kb-e2e-pwa";
const VIEWPORT = "width=device-width, initial-scale=1, viewport-fit=cover";
const SHOTS = new URL("shots/", import.meta.url).pathname;
const STATIC_PATH = base => new RegExp("^" + new URL(base).pathname + "(?:assets/|plugins/[^/]+/Assets/)");
const OFFLINE_QUERY = "controller=PwaController&action=offline&plugin=Pwa";
const VERSION = JSON.parse(readFileSync(new URL("../../plugin.json", import.meta.url), "utf8")).version;
const CACHE = "pwa-cache-" + VERSION + ":/";
const IOS_STEPS = ["Tap the Share button.", "Choose Add to Home Screen.", "Tap Add."];

const pass = (label, detail = "") => console.log("PASS", label, detail);

async function waitFor200(url) {
    for (let i = 0; i < 60; i++) {
        try {
            const res = await fetch(url, { redirect: "manual" });
            if (res.status < 500) return;
        } catch {}
        await new Promise(r => setTimeout(r, 500));
    }
    throw new Error("server did not come back: " + url);
}

async function rpc(base, method, params) {
    const res = await fetch(base + "jsonrpc.php", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Basic " + Buffer.from("admin:admin").toString("base64") },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const body = await res.json();
    assert.ok(body.result, `${method} failed: ${JSON.stringify(body)}`);
    return body.result;
}

async function open(base, { width = 1280, height = 800, colorScheme = "light" } = {}) {
    const profile = mkdtempSync(join(tmpdir(), "pwa-e2e-"));
    const ctx = await chromium.launchPersistentContext(profile, { channel: "chromium", viewport: { width, height }, colorScheme });
    const page = ctx.pages()[0] ?? await ctx.newPage();
    const errors = [];
    page.on("console", msg => { if (msg.type() === "error" && /plugins\/Pwa|PWA/.test(msg.text() + msg.location().url)) errors.push(msg.text()); });
    page.on("pageerror", err => errors.push(String(err)));
    return { ctx, page, errors, close: async () => { await ctx.close(); rmSync(profile, { recursive: true, force: true }); } };
}

async function login(page, base) {
    await page.goto(base + "?controller=AuthController&action=login");
    await page.fill("input[name=username]", "admin");
    await page.fill("input[name=password]", "admin");
    await Promise.all([page.waitForNavigation(), page.click("button[type=submit]")]);
    assert.ok(!/action=login|\/login/.test(page.url()), "signed in");
}

async function cacheState(page) {
    return page.evaluate(async () => {
        const out = {};
        for (const name of await caches.keys()) out[name] = (await (await caches.open(name)).keys()).map(r => r.url);
        return out;
    });
}

async function shellChecks(page, ctx, base, label) {
    const cdp = await ctx.newCDPSession(page);
    const manifest = await cdp.send("Page.getAppManifest");
    assert.ok(manifest.url, "page links a manifest");
    assert.deepEqual(manifest.errors, [], "manifest parses cleanly");
    const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
    assert.deepEqual(installabilityErrors, [], "no installability errors");
    pass(`${label}: installable`, "Page.getInstallabilityErrors = []");

    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    const reg = await page.evaluate(async () => {
        const r = await navigator.serviceWorker.ready;
        return { scope: r.scope, script: r.active?.scriptURL, controlled: !!navigator.serviceWorker.controller };
    });
    assert.equal(reg.script, base + "?controller=PwaController&action=worker&plugin=Pwa", "worker URL is the controller URL");
    assert.equal(reg.scope, base, "scope is the base path");
    assert.ok(reg.controlled, "worker controls the page");
    pass(`${label}: worker`, JSON.stringify(reg));

    const viewports = await page.$$eval('meta[name="viewport"]', tags => tags.map(t => t.content));
    assert.deepEqual(viewports, [VIEWPORT], "exactly one viewport tag with the frozen content");
    pass(`${label}: viewport`, JSON.stringify(viewports));
}

async function rootRun() {
    const project = await rpc(ROOT, "createProject", { name: "E2E Demo" });
    const task = await rpc(ROOT, "createTask", { title: "Sample task", project_id: project });

    const { ctx, page, errors, close } = await open(ROOT);
    await login(page, ROOT);
    await shellChecks(page, ctx, ROOT, "root");

    await page.goto(ROOT + "?controller=DashboardController&action=show");
    await page.goto(ROOT + `?controller=TaskViewController&action=show&task_id=${task}&project_id=${project}`);
    const caches1 = await cacheState(page);
    assert.deepEqual(Object.keys(caches1), [CACHE], "one versioned cache");
    const urls = caches1[CACHE];
    const offline = urls.filter(u => u.includes(OFFLINE_QUERY));
    const other = urls.filter(u => !u.includes(OFFLINE_QUERY) && !STATIC_PATH(ROOT).test(new URL(u).pathname));
    assert.equal(offline.length, 1, "offline page is precached");
    assert.deepEqual(other, [], "nothing but static assets and the offline page is cached");
    pass("root: cache", `${urls.length} entries, offline page + static assets only`);

    execFileSync("docker", ["stop", CONTAINER], { stdio: "ignore" });
    try {
        await page.goto(ROOT + "?controller=DashboardController&action=show");
        const text = (await page.textContent("body")).replace(/\s+/g, " ").trim();
        assert.match(text, /You're offline/, "offline page shown");
        assert.equal(await page.locator("main a").textContent(), "Retry", "the precached page, not the plain 503");
        pass("root: offline", text.slice(0, 80));
        await shot(page, "offline-desktop-light");
    } finally {
        execFileSync("docker", ["start", CONTAINER], { stdio: "ignore" });
        await waitFor200(ROOT);
    }
    // Coming back online reloads the requested page by itself (real-iPhone row 7).
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.waitForFunction(() => !document.querySelector('meta[name="pwa-offline-page"]')
        && /controller=DashboardController/.test(location.href), null, { timeout: 20_000 });
    pass("root: reconnect", "the online event reloads the dashboard with no tap");

    await page.goto(ROOT + "?controller=DashboardController&action=show");
    const logout = await page.$$eval("a[href]", links => links.map(a => a.getAttribute("href")).find(h => /logout/.test(h)));
    assert.ok(logout, "logout link present");
    await page.evaluate(href => {
        const link = [...document.querySelectorAll("a[href]")].find(a => a.getAttribute("href") === href);
        link.click();
    }, logout);
    await page.waitForURL(/login/);
    await page.waitForLoadState("load");
    // Logout drops every signed-in entry but keeps the precache (offline page, its reconnect script and the icon). Anything else left in the
    // cache must be a file the login page itself just loaded.
    const caches2 = await cacheState(page);
    assert.deepEqual(Object.keys(caches2), [CACHE], "one versioned cache after logout");
    const after = caches2[CACHE];
    const loginLoaded = new Set(await page.evaluate(() => performance.getEntriesByType("resource").map(e => e.name)));
    const precached = u => u.includes(OFFLINE_QUERY) || u.endsWith("plugins/Pwa/Assets/icons/icon-192.png")
        || u.includes("plugins/Pwa/Assets/offline.js?v=");
    assert.ok(after.some(u => u.includes(OFFLINE_QUERY)), "offline page survives logout");
    assert.ok(after.some(u => u.endsWith("plugins/Pwa/Assets/icons/icon-192.png")), "precached icon survives logout");
    assert.ok(after.some(u => u.includes("plugins/Pwa/Assets/offline.js?v=")), "reconnect script survives logout");
    const leftover = after.filter(u => !precached(u) && !loginLoaded.has(u));
    assert.deepEqual(leftover, [], "no signed-in entries survive logout");
    pass("root: logout", `${urls.length} entries before, ${after.length} after (precache + login page assets)`);

    execFileSync("docker", ["stop", CONTAINER], { stdio: "ignore" });
    try {
        await page.goto(ROOT + "?controller=DashboardController&action=show");
        const text = (await page.textContent("body")).replace(/\s+/g, " ").trim();
        assert.match(text, /You're offline/, "offline page shown after logout");
        pass("root: offline after logout", text.slice(0, 80));
    } finally {
        execFileSync("docker", ["start", CONTAINER], { stdio: "ignore" });
        await waitFor200(ROOT);
    }

    assert.deepEqual(errors, [], "no Pwa console errors");
    await close();
}

async function subdirRun() {
    const { ctx, page, errors, close } = await open(SUBDIR);
    await login(page, SUBDIR);
    await shellChecks(page, ctx, SUBDIR, "subdir");
    assert.deepEqual(errors, [], "no Pwa console errors");
    await close();
}

async function shot(page, name) {
    mkdirSync(SHOTS, { recursive: true });
    const png = SHOTS + name + ".png";
    await page.screenshot({ path: png });
    execFileSync("convert", [png, "-strip", "-quality", "80", png.replace(/png$/, "webp")]);
    rmSync(png);
    const kb = Math.round(statSync(png.replace(/png$/, "webp")).size / 1024);
    assert.ok(kb <= 120, `${name}.webp is ${kb} KB`);
    pass("shot", `${name}.webp ${kb} KB`);
}

// Harbor paints from its own settings, not prefers-color-scheme: the signed-in user's theme and,
// for the login page, the harbor_guest_theme config. Set both so each half of the matrix is real.
function setGuestTheme(mode) {
    const php = `$db = new PDO("sqlite:/var/www/app/data/db.sqlite");`
        + `$db->prepare("DELETE FROM settings WHERE option = ?")->execute(["harbor_guest_theme"]);`
        + `$db->prepare("INSERT INTO settings (option, value) VALUES (?, ?)")->execute(["harbor_guest_theme", "${mode}"]);`;
    execFileSync("docker", ["exec", CONTAINER, "php", "-r", php]);
}

async function setUserTheme(page, mode) {
    // Post Harbor's own theme form (its CSRF token included); the toggle is tucked away at phone width.
    const status = await page.evaluate(async mode => {
        const form = document.querySelector("details.harbor-theme-toggle form");
        const button = [...form.querySelectorAll("button[formaction]")]
            .find(b => /(?:mode=|\/theme\/)(\w+)$/.exec(b.getAttribute("formaction"))?.[1] === mode);
        const res = await fetch(button.getAttribute("formaction"), { method: "POST", body: new FormData(form), redirect: "manual" });
        return res.type === "opaqueredirect" ? 302 : res.status;
    }, mode);
    assert.ok([200, 302].includes(status), `theme save returned ${status}`);
}

async function matrix() {
    for (const mode of ["light", "dark"]) {
        setGuestTheme(mode);
        const { page, errors, close } = await open(ROOT, { width: 390, height: 844, colorScheme: mode });
        await page.goto(ROOT + "?controller=AuthController&action=login");
        assert.ok(await page.$(`html.theme-${mode}`), `login page paints ${mode}`);
        await shot(page, `login-phone-${mode}`);
        await login(page, ROOT);
        await page.goto(ROOT + "?controller=DashboardController&action=show");
        await setUserTheme(page, mode);
        await page.goto(ROOT + "?controller=DashboardController&action=show");
        assert.ok(await page.$(`html.theme-${mode}`), `dashboard paints ${mode}`);
        await shot(page, `dashboard-phone-${mode}`);
        const theme = await page.$$eval('meta[name="theme-color"]', tags => tags.map(t => `${t.media} ${t.content}`));
        pass(`matrix ${mode}: theme-color`, JSON.stringify(theme));
        assert.deepEqual(errors, [], "no Pwa console errors");
        await close();
    }
}

function pngSize(buffer) {
    assert.equal(buffer.subarray(1, 4).toString("latin1"), "PNG", "is a PNG");
    return [buffer.readUInt32BE(16), buffer.readUInt32BE(20)];
}

async function fetchPng(request, url) {
    const res = await request.get(url);
    assert.equal(res.status(), 200, `${url} status`);
    assert.match(res.headers()["content-type"], /^image\/png/, `${url} content type`);
    return pngSize(await res.body());
}

// WebKit with the iPhone 15 profile: Safari's engine on Linux, not real iOS (see README).
async function webkitRun() {
    const browser = await webkit.launch();
    try {
        for (const mode of ["light", "dark"]) {
            setGuestTheme(mode);
            const ctx = await browser.newContext({ ...devices["iPhone 15"], colorScheme: mode });
            const page = await ctx.newPage();
            const errors = [];
            page.on("pageerror", err => errors.push(String(err)));
            await login(page, ROOT);
            await page.goto(ROOT + "?controller=DashboardController&action=show");
            await setUserTheme(page, mode);
            await page.goto(ROOT + "?controller=DashboardController&action=show");

            assert.equal(await page.getAttribute('link[rel="manifest"]', "href"), "/?controller=PwaController&action=manifest&plugin=Pwa");
            assert.ok(await page.getAttribute('meta[name="apple-mobile-web-app-title"]', "content"), "apple title");
            const touchLinks = await page.$$eval('link[rel="apple-touch-icon"]', links => links.map(l => l.getAttribute("href")));
            assert.equal(touchLinks.length, 1, `exactly one apple-touch-icon (core's are removed): ${JSON.stringify(touchLinks)}`);
            const touch = new URL(touchLinks[0], ROOT).href;
            assert.deepEqual(await fetchPng(page.request, touch), [180, 180], "apple-touch-icon is 180×180");

            await page.click('[data-slot="tab"][data-tab="me"]');
            const item = page.locator('#harbor-phone-me [data-pwa-install]');
            await item.waitFor({ state: "visible" });
            await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished)));
            assert.match(await item.textContent(), /Install app/);
            await shot(page, `webkit-me-sheet-${mode}`);
            await item.locator("a").click();
            const howTo = page.locator("#pwa-ios-howto");
            await howTo.waitFor({ state: "visible" });
            await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished)));
            assert.deepEqual((await howTo.locator("ol li").allTextContents()).map(t => t.trim()), IOS_STEPS);
            assert.match(await howTo.locator("h2").textContent(), /Install on iPhone/);
            if (mode === "light") await shot(page, "webkit-ios-howto-light");
            pass(`webkit ${mode}: install`, "Me sheet item opens the iOS how-to");

            if (mode === "light") {
                await page.reload();
                const reg = await page.evaluate(async () => {
                    const r = await navigator.serviceWorker.ready;
                    return { scope: r.scope, controlled: !!navigator.serviceWorker.controller };
                });
                assert.deepEqual(reg, { scope: ROOT, controlled: true }, "webkit worker controls the page");
                pass("webkit: worker", JSON.stringify(reg));

                execFileSync("docker", ["stop", CONTAINER], { stdio: "ignore" });
                try {
                    await page.goto(ROOT + "?controller=DashboardController&action=show").catch(() => {});
                    assert.match((await page.textContent("body")).replace(/\s+/g, " "), /You're offline/, "webkit offline page");
                    assert.equal(await page.locator("main a").textContent(), "Retry", "webkit precached offline page");
                    pass("webkit: offline", "You're offline");
                    // Row 7: silence the reconnect probe before the server returns, so only a tap on Retry can recover.
                    await page.evaluate(() => {
                        window.fetch = () => Promise.reject(new TypeError("probe disabled for the Retry check"));
                    });
                } finally {
                    execFileSync("docker", ["start", CONTAINER], { stdio: "ignore" });
                    await waitFor200(ROOT);
                }
                assert.ok(await page.evaluate(() => Boolean(document.querySelector('meta[name="pwa-offline-page"]'))),
                    "still on the offline page before the tap");
                await page.locator("main a").tap();
                await page.waitForFunction(() => !document.querySelector('meta[name="pwa-offline-page"]')
                    && /controller=DashboardController/.test(location.href)
                    && Boolean(document.querySelector('[data-slot="tab"]')), null, { timeout: 20_000 });
                pass("webkit: retry", "a tap on Retry loads the signed-in dashboard");

                const { cookies } = await ctx.storageState();
                const remember = cookies.filter(c => c.name === "KB_RM");
                assert.equal(remember.length, 1, "Remember Me cookie set");
                const relaunch = await browser.newContext({ ...devices["iPhone 15"], storageState: { cookies: remember, origins: [] } });
                const again = await relaunch.newPage();
                await again.goto(ROOT + "?controller=DashboardController&action=show");
                assert.ok(!/login/.test(again.url()), "Remember Me signs a fresh context back in");
                pass("webkit: remember me", again.url());
                await relaunch.close();
            }
            assert.deepEqual(errors, [], "no page errors in WebKit");
            await ctx.close();
        }
    } finally {
        await browser.close();
    }
}

async function standaloneRun() {
    const { ctx, page, errors, close } = await open(ROOT, { width: 390, height: 844 });
    await ctx.route("https://example.test/**", route => route.fulfill({ status: 200, contentType: "text/plain", body: "outside" }));
    const project = await rpc(ROOT, "createProject", { name: "Links Demo" });
    const task = await rpc(ROOT, "createTask", { title: "Has a link", project_id: project, description: "[Outside](https://example.test/page)" });
    await login(page, ROOT);
    // Chromium's CDP media emulation has no display-mode feature, so report standalone to the page the way an
    // installed app would, before register.js reads it.
    await ctx.addInitScript(() => {
        const original = window.matchMedia.bind(window);
        window.matchMedia = query => /display-mode:\s*standalone/.test(query)
            ? { matches: true, media: query, addEventListener() {}, removeEventListener() {} }
            : original(query);
    });
    const url = ROOT + `?controller=TaskViewController&action=show&task_id=${task}&project_id=${project}`;
    await page.goto(url);
    assert.ok(await page.evaluate(() => matchMedia("(display-mode: standalone)").matches), "standalone emulated");
    assert.ok(await page.locator("[data-pwa-install]").evaluate(li => li.hidden), "Install app hidden off iOS");
    const [popup] = await Promise.all([ctx.waitForEvent("page"), page.click('a[href="https://example.test/page"]')]);
    await popup.waitForLoadState();
    assert.equal(popup.url(), "https://example.test/page", "off-origin link opened outside the app");
    assert.equal(page.url(), url, "app page kept its URL");
    pass("chromium standalone: links", `opened ${popup.url()}, app stayed on the task`);
    assert.deepEqual(errors, [], "no Pwa console errors");
    await close();
}

async function iconRun() {
    const dir = mkdtempSync(join(tmpdir(), "pwa-icons-"));
    const small = join(dir, "icon-600.png");
    const large = join(dir, "icon-4096.jpg");
    execFileSync("convert", ["-size", "600x600", "gradient:#2d6a4f-#f4a261", small]);
    execFileSync("convert", ["-size", "4096x4096", "gradient:#264653-#e9c46a", "-quality", "85", large]);

    const { page, errors, close } = await open(ROOT);
    await login(page, ROOT);
    const settings = ROOT + "?controller=PwaSettingsController&action=show&plugin=Pwa";
    const manifestUrl = ROOT + "?controller=PwaController&action=manifest&plugin=Pwa";
    const upload = async file => {
        await page.goto(settings);
        await page.setInputFiles('input[name="icon"]', file);
        await Promise.all([page.waitForNavigation(), page.locator('form[action*="uploadIcon"] button[type="submit"]').click()]);
        assert.ok(!(await page.locator(".alert-error").count()), `upload of ${file} shows no error`);
    };

    await upload(small);
    const manifest = await (await page.request.get(manifestUrl)).json();
    for (const icon of manifest.icons) {
        assert.match(icon.src, /controller=PwaController&action=icon&plugin=Pwa&name=[a-z0-9-]+&v=[0-9a-f]+$/, "icon via the endpoint");
        const [w, h] = await fetchPng(page.request, new URL(icon.src, ROOT).href);
        assert.equal(`${w}x${h}`, icon.sizes, `${icon.src} matches its stated size`);
    }
    await page.goto(ROOT + "?controller=DashboardController&action=show");
    const touch = await page.getAttribute('link[rel="apple-touch-icon"]', "href");
    assert.match(touch, /name=apple-touch-icon-180&v=/, "apple-touch-icon via the endpoint");
    assert.deepEqual(await fetchPng(page.request, new URL(touch, ROOT).href), [180, 180]);
    pass("icons: custom 600×600 PNG", `${manifest.icons.length} manifest icons + apple-touch-icon served at their sizes`);
    await page.goto(settings);
    await setUserTheme(page, "light");
    await page.goto(settings);
    await shot(page, "settings-custom-icon-desktop-light");

    await upload(large);
    const big = await (await page.request.get(manifestUrl)).json();
    assert.notEqual(big.icons[0].src, manifest.icons[0].src, "new version after a new upload");
    pass("icons: 4096×4096 JPEG", "accepted and re-encoded within the memory limit");

    await page.goto(settings);
    await Promise.all([page.waitForNavigation(), page.locator('form[action*="removeIcon"] button[type="submit"]').click()]);
    const reset = await (await page.request.get(manifestUrl)).json();
    assert.ok(reset.icons.every(i => i.src.startsWith("/plugins/Pwa/Assets/icons/")), "Remove restores the default icons");
    pass("icons: remove", "manifest back on the default paths");

    assert.deepEqual(errors, [], "no Pwa console errors");
    await close();
    rmSync(dir, { recursive: true, force: true });
}

await rootRun();
await subdirRun();
await matrix();
await webkitRun();
await standaloneRun();
await iconRun();
console.log("ALL PASS");
