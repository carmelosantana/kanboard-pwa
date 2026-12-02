const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const BASE = "https://kb.test/kanboard/";
const PROBE = BASE + "?controller=PwaController&action=manifest&plugin=Pwa";
const PROJECTS = BASE + "projects";
const ACTION = BASE + "?controller=TaskViewController&action=toggle&task_id=1&csrf_token=abc";
const source = fs.readFileSync(`${__dirname}/../Assets/offline.js`, "utf8");

// Runs Assets/offline.js against fakes. `probe` decides how each fetch settles: "ok", "fail" or "hold" (pending
// until aborted or settled by the test).
function run({
    href = PROJECTS, offlinePage = true, probe = "ok", now = 1_000_000, storage = {}, storageThrows = false,
    writeThrows = false,
    navigationType = "navigate", clock = null,
} = {}) {
    const time = clock ?? { now };
    const windowListeners = new Map();
    const documentListeners = new Map();
    const timers = new Map();
    let nextTimer = 1;
    const fetches = [];
    const held = [];
    const loads = [];
    const retry = { href: "" };
    const metas = {
        'meta[name="pwa-offline-page"]': offlinePage ? {} : null,
        'meta[name="pwa-probe"]': { content: PROBE },
        'meta[name="pwa-home"]': { content: BASE },
        "main a": retry,
    };
    const state = {
        document: {
            visibilityState: "visible",
            querySelector: selector => metas[selector] ?? null,
            addEventListener: (type, handler) => documentListeners.set(type, handler),
        },
    };
    const url = new URL(href);
    const storageApi = {
        getItem: key => {
            if (storageThrows) throw new Error("denied");
            return storage[key] ?? null;
        },
        setItem: (key, value) => {
            if (storageThrows || writeThrows) throw new Error("QuotaExceededError");
            storage[key] = String(value);
        },
    };
    vm.runInNewContext(source, {
        document: state.document,
        location: {
            href,
            search: url.search,
            reload: () => loads.push(href),
            replace: target => loads.push(target),
        },
        URL,
        URLSearchParams,
        AbortController,
        addEventListener: (type, handler) => windowListeners.set(type, handler),
        fetch: (target, options) => {
            fetches.push({ target, options });
            if (probe === "fail") {
                return Promise.reject(new TypeError("Load failed"));
            }
            if (probe === "hold") {
                return new Promise((resolve, reject) => {
                    held.push({ resolve, reject });
                    options.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
                });
            }
            return Promise.resolve({ ok: true, status: 200, type: "basic" });
        },
        setTimeout: (handler, delay) => {
            const id = nextTimer++;
            timers.set(id, { handler, delay });
            return id;
        },
        clearTimeout: id => timers.delete(id),
        sessionStorage: storageApi,
        performance: { getEntriesByType: () => [{ type: navigationType }] },
        Date: { now: () => time.now },
    }, { filename: "offline.js" });

    const settle = () => new Promise(resolve => setImmediate(resolve));
    const pending = () => [...timers.values()];
    return {
        state,
        fetches,
        held,
        loads,
        retry,
        storage,
        pending,
        windowListeners,
        documentListeners,
        async fire(type) {
            (windowListeners.get(type) ?? documentListeners.get(type))?.({ type });
            await settle();
        },
        // Runs the earliest pending timer with the given delay (or any, if no delay is given).
        async tick(delay) {
            const entry = [...timers.entries()].find(([, t]) => delay === undefined || t.delay === delay);
            if (entry) {
                timers.delete(entry[0]);
                entry[1].handler();
            }
            await settle();
        },
        settle,
    };
}

test("does nothing on a normal page", async () => {
    const page = run({ offlinePage: false });
    await page.settle();

    assert.equal(page.windowListeners.size + page.documentListeners.size, 0);
    assert.equal(page.pending().length, 0);
    assert.equal(page.fetches.length, 0);
});

test("does nothing when the offline page is opened directly", async () => {
    const page = run({ href: BASE + "?controller=PwaController&action=offline&plugin=Pwa" });
    await page.fire("online");

    assert.equal(page.fetches.length, 0);
    assert.deepEqual(page.loads, []);
});

test("the probe is a side-effect-free request: the manifest, no cookies, no redirects", async () => {
    const page = run();
    await page.fire("online");

    assert.equal(page.fetches.length, 1);
    assert.equal(page.fetches[0].target, PROBE);
    const { cache, credentials, redirect, signal } = page.fetches[0].options;
    assert.deepEqual({ cache, credentials, redirect }, { cache: "no-store", credentials: "omit", redirect: "manual" });
    assert.ok(signal, "the probe can be aborted");
    assert.deepEqual(page.loads, [PROJECTS], "the requested read-only page reloads");
});

// Only known read-only core pages are reloaded; anything else (an action, a plugin page, a token) goes home.
const READ_ONLY = [
    BASE, BASE + "dashboard", BASE + "dashboard/3/tasks", BASE + "projects", BASE + "project/2", BASE + "p/2",
    BASE + "project/2/overview", BASE + "board/2", BASE + "board/2/search/status%3Aopen", BASE + "task/9",
    BASE + "t/9", BASE + "task/9/activity", BASE + "search?search=foo", BASE + "my-activity",
    BASE + "?controller=BoardViewController&action=show&project_id=2",
    BASE + "?controller=TaskViewController&action=show&task_id=9&project_id=2",
    BASE + "?controller=DashboardController&action=show",
];
const NOT_READ_ONLY = [
    ACTION,
    BASE + "task/9/start/abc",
    BASE + "task/9/assign-to-me/abc",
    BASE + "task/9/close",
    BASE + "project/2/remove",
    BASE + "?controller=WebNotificationController&action=redirect&notification_id=4&user_id=1",
    BASE + "?controller=TaskViewController&action=show&task_id=9&csrf_token=abc",
    BASE + "?controller=BoardViewController&action=show&project_id=2&plugin=Arcade",
    BASE + "?controller=TaskModificationController&action=start&task_id=9",
    "https://kb.test/elsewhere/board/2",
];

for (const href of READ_ONLY) {
    test(`read-only ${href.slice(BASE.length) || "home"}: Retry and recovery keep the page`, async () => {
        const page = run({ href });
        assert.equal(page.retry.href, href);
        await page.fire("online");
        assert.deepEqual(page.loads, [href]);
    });
}

for (const href of NOT_READ_ONLY) {
    test(`not read-only ${href.slice(BASE.length)}: Retry and recovery go home`, async () => {
        const page = run({ href });
        assert.equal(page.retry.href, BASE);
        await page.fire("online");
        assert.deepEqual(page.loads, [BASE]);
    });
}

test("a failed probe keeps the page and retries with backoff up to 30 s", async () => {
    const page = run({ probe: "fail" });
    const delays = [page.pending()[0].delay];
    for (let i = 0; i < 6; i += 1) {
        await page.tick();
        const deadline = page.pending().find(t => t.delay === 5000);
        assert.equal(deadline, undefined, "no deadline timer is left behind");
        delays.push(page.pending()[0].delay);
    }

    assert.deepEqual(page.loads, []);
    assert.deepEqual(delays, [3000, 6000, 12000, 24000, 30000, 30000, 30000]);
});

test("a stalled probe is aborted after 5 s, so a later probe can recover", async () => {
    const page = run({ probe: "hold" });
    await page.fire("online");
    assert.equal(page.fetches.length, 1);

    await page.tick(5000);
    assert.equal(page.pending().length, 1, "one retry is scheduled after the abort");

    page.held.length = 0;
    await page.fire("pageshow");
    assert.equal(page.fetches.length, 2, "a new probe starts");
    page.held[0].resolve({ ok: true, status: 200, type: "basic" });
    await page.settle();
    assert.deepEqual(page.loads, [PROJECTS]);
});

test("returning to the foreground probes; going to the background does not", async () => {
    const page = run({ probe: "fail" });

    page.state.document.visibilityState = "hidden";
    await page.fire("visibilitychange");
    assert.equal(page.fetches.length, 0);

    page.state.document.visibilityState = "visible";
    await page.fire("visibilitychange");
    assert.equal(page.fetches.length, 1);
    assert.equal(page.pending().filter(t => t.delay !== 5000).length, 1, "one retry timer, not one per event");

    await page.fire("pageshow");
    assert.equal(page.fetches.length, 2);
    assert.equal(page.pending().filter(t => t.delay !== 5000).length, 1);
});

test("only one probe runs at a time", async () => {
    const page = run({ probe: "hold" });
    await page.fire("online");
    await page.fire("online");

    assert.equal(page.fetches.length, 1);
    page.held[0].resolve({ ok: true, status: 200, type: "basic" });
    await page.settle();
    assert.equal(page.loads.length, 1);
});

test("a second fallback for the same page within 10 s waits instead of looping", async () => {
    const page = run({ storage: { "pwa-reconnect": JSON.stringify({ target: PROJECTS, at: 995_000, count: 1 }) } });
    await page.fire("online");

    assert.deepEqual(page.loads, []);
    assert.ok(page.pending().length > 0, "a later check is scheduled");
});

test("after 5 fallbacks for the same page it cools down, then recovers once the window passes", async () => {
    let now = 1_000_000;
    const storage = { "pwa-reconnect": JSON.stringify({ target: PROJECTS, at: 999_000, count: 5 }) };
    const page = run({ storage, now });
    await page.fire("online");
    assert.deepEqual(page.loads, [], "cooling down");
    assert.ok(page.pending().length > 0, "it keeps checking during the cooldown");
});

test("the cooldown expires while the offline page stays open", async () => {
    const page = run({ now: 1_400_000, storage: { "pwa-reconnect": JSON.stringify({ target: PROJECTS, at: 1_000_000, count: 5 }) } });
    await page.fire("online");
    assert.deepEqual(page.loads, [PROJECTS]);
    assert.equal(JSON.parse(page.storage["pwa-reconnect"]).count, 1, "a new window starts");
});

test("fallbacks for a different page do not spend this page's budget", async () => {
    const page = run({ storage: { "pwa-reconnect": JSON.stringify({ target: BASE + "dashboard", at: 999_000, count: 5 }) } });
    await page.fire("online");
    assert.deepEqual(page.loads, [PROJECTS]);
});

test("a probe answer that is not a successful manifest does not count as reachable", async () => {
    for (const answer of [{ ok: false, status: 503, type: "basic" }, { ok: false, status: 0, type: "opaqueredirect" }]) {
        const page = run({ probe: "hold" });
        await page.fire("online");
        page.held[0].resolve(answer);
        await page.settle();
        assert.deepEqual(page.loads, [], `${answer.status} ${answer.type}`);
        assert.equal(page.storage["pwa-reconnect"], undefined, "no budget spent");
    }
});

test("without session storage, a page that was itself a reload cools down in memory, then recovers", async () => {
    const clock = { now: 1_000_000 };
    const reloaded = run({ storageThrows: true, navigationType: "reload", clock });
    await reloaded.fire("online");
    assert.deepEqual(reloaded.loads, [], "no immediate reload");
    assert.ok(reloaded.pending().length > 0, "it keeps checking");

    clock.now += 300_000;
    await reloaded.fire("online");
    assert.deepEqual(reloaded.loads, [PROJECTS], "the same document recovers after the cooldown");

    const fresh = run({ storageThrows: true });
    await fresh.fire("online");
    assert.deepEqual(fresh.loads, [PROJECTS]);
});

// Recovery navigates to a URL rebuilt from the allowed route, so PHP cannot dispatch something else.
const CANONICAL = [
    [BASE + "board/2?filter=status%3Aopen", BASE + "board/2"],
    [BASE + "?controller=TaskViewController&action=show&task_id=9&project_id=2&notification_id=1",
        BASE + "?controller=TaskViewController&action=show&task_id=9&project_id=2"],
    [BASE + "search?search=foo&notification_id=1", BASE + "search?search=foo"],
];
for (const [href, canonical] of CANONICAL) {
    test(`recovery is canonical: ${href.slice(BASE.length)}`, async () => {
        const page = run({ href });
        assert.equal(page.retry.href, canonical);
        await page.fire("online");
        assert.deepEqual(page.loads, [canonical]);
    });
}

// Ambiguous URLs, where JS and PHP could read different values, go home.
const AMBIGUOUS = [
    // A short-URL path and a controller in the query both name a route.
    BASE + "board/2?controller=WebNotificationController&action=redirect&notification_id=1",
    BASE + "search?search=foo&controller=WebNotificationController",
    BASE + "?controller=TaskViewController&action=show&task_id=9&controller=WebNotificationController&action=redirect&notification_id=1",
    BASE + "?controller=TaskViewController&action=show&action=remove&task_id=9",
    BASE + "?controller=TaskViewController&action=show&task_id=9&task_id=10",
    BASE + "?controller=TaskViewController&action=show&task_id=abc",
    BASE + "?controller[]=TaskViewController&action=show&task_id=9",
    BASE + "search?search=a&search=b",
];
for (const href of AMBIGUOUS) {
    test(`ambiguous ${href.slice(BASE.length)}: goes home`, async () => {
        const page = run({ href });
        assert.equal(page.retry.href, BASE);
        await page.fire("online");
        assert.deepEqual(page.loads, [BASE]);
    });
}

test("when storage reads but cannot write, a reloaded page still cools down in memory", async () => {
    const reloaded = run({ writeThrows: true, navigationType: "reload" });
    await reloaded.fire("online");
    assert.deepEqual(reloaded.loads, [], "no reload loop when the attempt cannot be recorded");

    const fresh = run({ writeThrows: true });
    await fresh.fire("online");
    assert.deepEqual(fresh.loads, [PROJECTS]);
});
