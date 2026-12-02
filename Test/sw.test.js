const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const ORIGIN = "https://kb.test";
const BASE = "/kanboard/";
const { version: VERSION } = require("../plugin.json");
// Cache names carry the install's base path, since Cache Storage is origin-wide and two installs can share a host.
// The prefix is not "pwa-static-", which pre-1.0 workers delete on activation.
const STATIC = "pwa-cache-1.0.1:" + BASE;
const OLD_STATIC = "pwa-cache-0.9.0:" + BASE;
const LEGACY_STATIC = "pwa-static-0.2.0";
const OTHER_INSTALL = "pwa-cache-0.9.0:/other/";
const OTHER_PREFIX_INSTALL = "pwa-cache-0.9.0:/kanboard/sub/";
const OFFLINE = BASE + "?controller=PwaController&action=offline&plugin=Pwa";
const ICON = BASE + "plugins/Pwa/Assets/icons/icon-192.png";
const TASK_PAGE = BASE + "?controller=TaskViewController&action=show";
const CORE_CSS = BASE + "assets/css/app.min.css";
const HARBOR_CSS = BASE + "plugins/Harbor/Assets/css/tokens.css";
const source = fs.readFileSync(`${__dirname}/../Assets/sw.js`, "utf8")
    .replace("__PWA_VERSION__", JSON.stringify(VERSION))
    .replace("__PWA_BASE__", JSON.stringify(BASE));

function response(body, contentType) {
    return {
        body,
        ok: true,
        type: "basic",
        redirected: false,
        headers: new Headers({ "Content-Type": contentType }),
        clone: () => response(body, contentType),
    };
}

function worker({ network = response("stylesheet", "text/css"), entries = [] } = {}) {
    const handlers = new Map();
    const storage = new Map(entries);
    const requests = [];
    const addAllRequests = [];
    const cacheKey = request => typeof request === "string"
        ? new URL(request, ORIGIN).href
        : request.url;
    const caches = {
        async open(name) {
            if (!storage.has(name)) {
                storage.set(name, new Map());
            }
            const entries = storage.get(name);
            return {
                match: async request => entries.get(cacheKey(request)),
                put: async (request, value) => entries.set(cacheKey(request), value),
                addAll: async requests => {
                    for (const request of requests) {
                        addAllRequests.push(request);
                        entries.set(cacheKey(request), response(cacheKey(request), "text/plain"));
                    }
                },
            };
        },
        async match(request, { cacheName } = {}) {
            if (cacheName !== undefined) {
                return storage.get(cacheName)?.get(cacheKey(request));
            }
            for (const entries of storage.values()) {
                if (entries.has(cacheKey(request))) {
                    return entries.get(cacheKey(request));
                }
            }
        },
        keys: async () => [...storage.keys()],
        delete: async name => storage.delete(name),
    };
    vm.runInNewContext(source, {
        Response,
        Request,
        URL,
        caches,
        fetch: async request => {
            requests.push(request);
            if (network instanceof Error) {
                throw network;
            }
            return network;
        },
        self: {
            location: { origin: ORIGIN },
            clients: { claim: async () => {} },
            skipWaiting: async () => {},
            addEventListener: (type, handler) => handlers.set(type, handler),
        },
    }, { filename: "sw.js" });

    async function dispatch(type, properties) {
        const pending = [];
        let result;
        handlers.get(type)?.({
            ...properties,
            waitUntil: promise => pending.push(promise),
            respondWith: promise => { result = promise; },
        });
        const value = await result;
        await Promise.all(pending);
        return value;
    }

    return {
        caches,
        requests,
        addAllRequests,
        dispatch,
        request: (path, options) => dispatch("fetch", {
            request: { url: cacheKey(path), method: "GET", mode: "same-origin", ...options },
        }),
    };
}

test("install precaches the offline page, its reconnect script and the icon", async () => {
    const sw = worker();
    await sw.dispatch("install", {});

    // The script URL carries the version, so an upgrade can never reuse an older script.
    for (const url of [OFFLINE, ICON, BASE + "plugins/Pwa/Assets/offline.js?v=" + VERSION]) {
        assert.ok(await sw.caches.match(url, { cacheName: STATIC }), url + " is precached");
    }
    // Precache fetches bypass the HTTP cache, so a still-fresh response from an older version is not copied in.
    assert.equal(sw.addAllRequests.length, 3);
    for (const request of sw.addAllRequests) {
        assert.ok(request instanceof Request, "precache entries are Request objects");
        assert.equal(request.cache, "reload", request.url);
    }
});

test("navigation uses the network and stores no signed-in page", async () => {
    const page = response("signed-in page", "text/html");
    const sw = worker({ network: page });

    assert.equal(await sw.request(TASK_PAGE, { mode: "navigate" }), page);
    assert.equal(sw.requests.length, 1);
    assert.deepEqual(await sw.caches.keys(), []);
});

test("offline navigation serves the page from the current Pwa cache", async () => {
    const page = response("offline page", "text/html");
    const stalePage = response("other cached page", "text/html");
    const sw = worker({ network: new Error("offline") });
    await (await sw.caches.open("other-app")).put(OFFLINE, stalePage);
    await (await sw.caches.open(STATIC)).put(OFFLINE, page);

    assert.equal(await sw.request(TASK_PAGE, { mode: "navigate" }), page);
    assert.equal(sw.requests.length, 1);
});

test("offline navigation returns a plain 503 when the offline page is missing", async () => {
    const sw = worker({ network: new Error("offline") });

    const fallback = await sw.request(TASK_PAGE, { mode: "navigate" });

    assert.ok(fallback instanceof Response);
    assert.equal(fallback.status, 503);
    assert.equal(fallback.headers.get("Content-Type"), "text/plain");
    assert.equal(await fallback.text(), "You're offline");
});

for (const path of [CORE_CSS, HARBOR_CSS]) {
    test(`${path} is stored and served cache-first`, async () => {
        const stylesheet = response("stylesheet", "text/css");
        const sw = worker({ network: stylesheet });

        assert.equal(await sw.request(path), stylesheet);
        const stored = await sw.caches.match(path, { cacheName: STATIC });
        assert.equal(stored?.body, stylesheet.body);
        assert.equal(await sw.request(path), stored);
        assert.equal(sw.requests.length, 1);
    });
}

const bypassed = [
    { path: TASK_PAGE },
    { path: BASE + "jsonrpc.php" },
    { path: BASE + "assets/app.webmanifest" },
    { path: "https://other.test" + CORE_CSS },
    { path: CORE_CSS, options: { method: "POST" } },
    { path: "/evil/assets/x" },
    { path: "/evil" + BASE + "assets/x" },
];

for (const { path, options } of bypassed) {
    test(`bypasses ${options?.method ?? "GET"} ${path}`, async () => {
        const sw = worker();

        assert.equal(await sw.request(path, options), undefined);
        assert.equal(sw.requests.length, 0);
        assert.deepEqual(await sw.caches.keys(), []);
    });
}

for (const contentType of ["text/html; charset=utf-8", "application/json"]) {
    test(`serves ${contentType} from an asset URL without storing it`, async () => {
        const page = response("signed-in content", contentType);
        const sw = worker({ network: page });

        assert.equal(await sw.request(CORE_CSS), page);
        assert.equal(await sw.caches.match(CORE_CSS), undefined);
    });
}

test("activate deletes only this install's older Pwa caches", async () => {
    const sw = worker({
        entries: [
            [OLD_STATIC, new Map()], [LEGACY_STATIC, new Map()], [STATIC, new Map()],
            [OTHER_INSTALL, new Map()], [OTHER_PREFIX_INSTALL, new Map()], ["other-app", new Map()],
        ],
    });

    await sw.dispatch("activate");

    // A pre-1.0 sibling may still be reading its legacy cache, so it stays.
    assert.deepEqual(await sw.caches.keys(), [LEGACY_STATIC, STATIC, OTHER_INSTALL, OTHER_PREFIX_INSTALL, "other-app"]);
});

test("logout leaves another install's cache on the same host alone", async () => {
    const other = new Map([["https://kb.test/other/x", response("x", "text/plain")]]);
    const sw = worker({ entries: [[OTHER_INSTALL, other], [STATIC, new Map()]] });

    await sw.dispatch("message", { data: { type: "logout" } });

    assert.ok((await sw.caches.keys()).includes(OTHER_INSTALL));
    assert.equal(other.size, 1);
});

test("logout purges cached assets and restores the precache while offline", async () => {
    const page = response("offline page", "text/html");
    const icon = response("icon", "image/png");
    const stylesheet = response("stylesheet", "text/css");
    const sw = worker({ network: new Error("offline") });
    const cache = await sw.caches.open(STATIC);
    await cache.put(OFFLINE, page);
    await cache.put(ICON, icon);
    await cache.put(CORE_CSS, stylesheet);
    await (await sw.caches.open("other-app")).put(CORE_CSS, stylesheet);

    await sw.dispatch("message", { data: { type: "logout" } });

    assert.equal(await sw.caches.match(CORE_CSS, { cacheName: STATIC }), undefined);
    assert.equal(await sw.caches.match(OFFLINE, { cacheName: STATIC }), page);
    assert.equal(await sw.caches.match(ICON, { cacheName: STATIC }), icon);
    assert.equal(await sw.caches.match(CORE_CSS, { cacheName: "other-app" }), stylesheet);
    assert.equal(await sw.request(TASK_PAGE, { mode: "navigate" }), page);
});
