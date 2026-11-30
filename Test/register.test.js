const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const origin = "https://kb.test";
const scope = "/kanboard/";
const workerUrl = origin + scope + "?controller=PwaController&action=worker&plugin=Pwa";

function runAsset(name, globals) {
    const source = fs.readFileSync(`${__dirname}/../Assets/${name}`, "utf8");
    vm.runInNewContext(source, globals, { filename: name });
}

function runRegistration({ secure = true, supported = true } = {}) {
    const calls = [];
    const messages = [];
    const handlers = new Map();
    const meta = new Map([
        ['meta[name="pwa-worker"]', { content: workerUrl }],
        ['meta[name="pwa-scope"]', { content: scope }],
    ]);
    const serviceWorker = {
        register(url, options) {
            calls.push([url, { ...options }]);
            return Promise.resolve();
        },
        controller: {
            postMessage(message) {
                messages.push({ ...message });
            },
        },
    };

    runAsset("register.js", {
        URL,
        window: { isSecureContext: secure, location: { origin } },
        navigator: supported ? { serviceWorker } : {},
        document: {
            querySelector: selector => meta.get(selector) ?? null,
            addEventListener: (event, handler) => handlers.set(event, handler),
        },
    });

    return {
        calls,
        messages,
        click(path) {
            const link = { href: new URL(path, origin).href };
            handlers.get("click")?.({
                target: { closest: selector => selector === "a[href]" ? link : null },
            });
        },
    };
}

test("viewport leaves only the last viewport tag", () => {
    const removed = new Set();
    const viewports = Array.from({ length: 3 }, () => ({
        remove() { removed.add(this); },
    }));
    runAsset("viewport.js", {
        document: {
            querySelectorAll(selector) {
                assert.match(selector, /^meta\[name=["']?viewport["']?\]$/);
                return viewports;
            },
        },
    });
    assert.deepEqual(viewports.filter(tag => !removed.has(tag)), [viewports[2]]);
});

test("skips registration in an insecure context", () => {
    assert.deepEqual(runRegistration({ secure: false }).calls, []);
});

test("skips registration when service workers are unavailable", () => {
    assert.deepEqual(runRegistration({ supported: false }).calls, []);
});

test("registers the worker URL and scope supplied by the head", () => {
    assert.deepEqual(runRegistration().calls, [[workerUrl, { scope }]]);
});

test("posts logout only for local logout links", () => {
    const registration = runRegistration();
    registration.click(scope + "?controller=AuthController&action=login&next=logout");
    registration.click("https://other.test" + scope + "?controller=AuthController&action=logout");
    assert.deepEqual(registration.messages, []);

    registration.click(scope + "?controller=AuthController&action=logout&csrf_token=token");
    registration.click(scope + "logout?csrf_token=token");
    assert.deepEqual(registration.messages, [{ type: "logout" }, { type: "logout" }]);
});
