const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const HREF = "https://kb.test/kanboard/projects";
const source = fs.readFileSync(`${__dirname}/../Assets/offline.js`, "utf8");

// Runs Assets/offline.js against fakes. `probe` decides how each fetch settles: "ok", "fail" or "hold" (pending).
function run({ offlinePage = true, probe = "ok", now = 100_000, storage = {} } = {}) {
    const windowListeners = new Map();
    const documentListeners = new Map();
    const timers = [];
    const fetches = [];
    const held = [];
    let reloads = 0;
    const state = {
        document: {
            visibilityState: "visible",
            querySelector: selector => selector === 'meta[name="pwa-offline-page"]' && offlinePage ? {} : null,
            addEventListener: (type, handler) => documentListeners.set(type, handler),
        },
    };
    vm.runInNewContext(source, {
        document: state.document,
        location: { href: HREF, reload: () => { reloads += 1; } },
        addEventListener: (type, handler) => windowListeners.set(type, handler),
        fetch: (url, options) => {
            fetches.push({ url, options });
            if (probe === "fail") {
                return Promise.reject(new TypeError("Load failed"));
            }
            if (probe === "hold") {
                return new Promise((resolve, reject) => held.push({ resolve, reject }));
            }
            return Promise.resolve({ status: 200 });
        },
        setTimeout: (handler, delay) => timers.push({ handler, delay }) ,
        clearTimeout: () => {},
        sessionStorage: {
            getItem: key => storage[key] ?? null,
            setItem: (key, value) => { storage[key] = String(value); },
        },
        Date: { now: () => now },
    }, { filename: "offline.js" });

    const settle = () => new Promise(resolve => setImmediate(resolve));
    return {
        state,
        fetches,
        held,
        timers,
        storage,
        reloads: () => reloads,
        windowListeners,
        documentListeners,
        async fire(type) {
            (windowListeners.get(type) ?? documentListeners.get(type))?.({ type });
            await settle();
        },
        async tick() {
            timers.shift()?.handler();
            await settle();
        },
        settle,
    };
}

test("does nothing on a normal page", async () => {
    const page = run({ offlinePage: false });
    await page.settle();

    assert.equal(page.windowListeners.size + page.documentListeners.size, 0);
    assert.equal(page.timers.length, 0);
    assert.equal(page.fetches.length, 0);
});

test("coming back online probes the requested page outside the navigation path and reloads", async () => {
    const page = run();
    await page.fire("online");

    assert.equal(page.fetches.length, 1);
    assert.equal(page.fetches[0].url, HREF);
    assert.deepEqual({ ...page.fetches[0].options }, { cache: "no-store", credentials: "same-origin" });
    assert.equal(page.reloads(), 1);
    assert.equal(page.storage["pwa-reconnect"], "100000");
});

test("a failed probe keeps the page and retries with backoff up to 30 s", async () => {
    const page = run({ probe: "fail" });
    assert.equal(page.timers[0].delay, 3000, "a first check is scheduled on load");

    const delays = [];
    for (let i = 0; i < 6; i += 1) {
        await page.tick();
        delays.push(page.timers[0].delay);
    }

    assert.equal(page.reloads(), 0);
    assert.deepEqual(delays, [6000, 12000, 24000, 30000, 30000, 30000]);
});

test("returning to the foreground probes; going to the background does not", async () => {
    const page = run({ probe: "fail" });

    page.state.document.visibilityState = "hidden";
    await page.fire("visibilitychange");
    assert.equal(page.fetches.length, 0);

    page.state.document.visibilityState = "visible";
    await page.fire("visibilitychange");
    assert.equal(page.fetches.length, 1);

    await page.fire("pageshow");
    assert.equal(page.fetches.length, 2);
});

test("only one probe runs at a time", async () => {
    const page = run({ probe: "hold" });
    await page.fire("online");
    await page.fire("online");
    await page.fire("pageshow");

    assert.equal(page.fetches.length, 1);
    page.held[0].resolve({ status: 200 });
    await page.settle();
    assert.equal(page.reloads(), 1);
});

test("a reload within 10 s of the last one waits instead of looping", async () => {
    const page = run({ storage: { "pwa-reconnect": "95000" } });
    await page.fire("online");

    assert.equal(page.fetches.length, 1);
    assert.equal(page.reloads(), 0);
    assert.ok(page.timers.length > 0, "a later check is scheduled");
});
