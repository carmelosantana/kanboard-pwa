// Live check for Pwa P1 on the throwaway stack in docker-compose.e2e.yml (see README.md).
//   PLAYWRIGHT=~/.claude/render-harness/node_modules/playwright node Test/e2e/pwa-check.mjs
// Exits non-zero on the first failed assertion. Stops and restarts the root container for the offline check.
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || "playwright");

const ROOT = process.env.PWA_ROOT ?? "http://localhost:8086/";
const SUBDIR = process.env.PWA_SUBDIR ?? "http://localhost:8087/kanboard/";
const CONTAINER = process.env.PWA_CONTAINER ?? "kb-e2e-pwa";
const VIEWPORT = "width=device-width, initial-scale=1, viewport-fit=cover";
const SHOTS = new URL("shots/", import.meta.url).pathname;
const STATIC_PATH = base => new RegExp("^" + new URL(base).pathname + "(?:assets/|plugins/[^/]+/Assets/)");
const OFFLINE_QUERY = "controller=PwaController&action=offline&plugin=Pwa";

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
    assert.deepEqual(Object.keys(caches1), ["pwa-static-0.1.0"], "one versioned cache");
    const urls = caches1["pwa-static-0.1.0"];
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
        pass("root: offline", text.slice(0, 80));
        await shot(page, "offline-desktop-light");
    } finally {
        execFileSync("docker", ["start", CONTAINER], { stdio: "ignore" });
        await waitFor200(ROOT);
    }

    await page.goto(ROOT + "?controller=DashboardController&action=show");
    const logout = await page.$$eval("a[href]", links => links.map(a => a.getAttribute("href")).find(h => /logout/.test(h)));
    assert.ok(logout, "logout link present");
    await page.evaluate(href => {
        const link = [...document.querySelectorAll("a[href]")].find(a => a.getAttribute("href") === href);
        link.click();
    }, logout);
    await page.waitForURL(/login/);
    await page.waitForLoadState("load");
    // Logout drops every signed-in entry but keeps the precache (offline page and icon). Anything else left in the
    // cache must be a file the login page itself just loaded.
    const caches2 = await cacheState(page);
    assert.deepEqual(Object.keys(caches2), ["pwa-static-0.1.0"], "one versioned cache after logout");
    const after = caches2["pwa-static-0.1.0"];
    const loginLoaded = new Set(await page.evaluate(() => performance.getEntriesByType("resource").map(e => e.name)));
    const precached = u => u.includes(OFFLINE_QUERY) || u.endsWith("plugins/Pwa/Assets/icons/icon-192.png");
    assert.ok(after.some(u => u.includes(OFFLINE_QUERY)), "offline page survives logout");
    assert.ok(after.some(u => u.endsWith("plugins/Pwa/Assets/icons/icon-192.png")), "precached icon survives logout");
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

await rootRun();
await subdirRun();
await matrix();
console.log("ALL PASS");
