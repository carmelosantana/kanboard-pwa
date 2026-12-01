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

function runRegistration({
    secure = true,
    supported = true,
    userAgent = "",
    platform = "",
    maxTouchPoints = 0,
    displayStandalone = false,
    iosStandalone = false,
} = {}) {
    const calls = [];
    const messages = [];
    const documentHandlers = new Map();
    const windowHandlers = new Map();
    const addListener = handlers => (event, handler) => {
        if (!handlers.has(event)) {
            handlers.set(event, []);
        }
        handlers.get(event).push(handler);
    };
    const dispatch = (handlers, eventName, target) => {
        let prevented = false;
        for (const handler of handlers.get(eventName) ?? []) {
            handler({ target, preventDefault() { prevented = true; } });
        }
        return prevented;
    };
    const installItem = { hidden: true, style: { display: "none" } };
    let modalCalls = 0;
    const elements = new Map([
        ['meta[name="pwa-worker"]', { content: workerUrl }],
        ['meta[name="pwa-scope"]', { content: scope }],
        ["[data-pwa-install]", installItem],
        ["#pwa-ios-howto", { showModal() { modalCalls++; } }],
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
        window: {
            isSecureContext: secure,
            location: { origin },
            addEventListener: addListener(windowHandlers),
            matchMedia(query) {
                assert.equal(query, "(display-mode: standalone)");
                return { matches: displayStandalone };
            },
        },
        navigator: {
            serviceWorker: supported ? serviceWorker : undefined,
            userAgent,
            platform,
            maxTouchPoints,
            standalone: iosStandalone,
        },
        document: {
            querySelector: selector => elements.get(selector) ?? null,
            addEventListener: addListener(documentHandlers),
        },
    });

    return {
        calls,
        messages,
        installItem,
        get modalCalls() { return modalCalls; },
        click(path) {
            const link = { href: new URL(path, origin).href };
            dispatch(documentHandlers, "click", {
                closest: selector => selector === "a[href]" ? link : null,
            });
        },
        clickInstall(item = installItem) {
            const link = { href: origin + scope + "#pwa-ios-howto", parentElement: item };
            return dispatch(documentHandlers, "click", {
                closest: selector => ["[data-pwa-install] a", "a[href]"].includes(selector) ? link : null,
            });
        },
        beforeInstallPrompt() {
            const preventedOnDocument = dispatch(documentHandlers, "beforeinstallprompt", documentHandlers);
            const preventedOnWindow = dispatch(windowHandlers, "beforeinstallprompt", windowHandlers);
            return preventedOnDocument || preventedOnWindow;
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

for (const device of ["iPhone", "iPad", "iPod", "desktop-mode iPad"]) {
    test(`shows the install item and opens the how-to on ${device}`, () => {
        const browser = device === "desktop-mode iPad"
            ? { userAgent: "Mozilla/5.0 (Macintosh)", platform: "MacIntel", maxTouchPoints: 5 }
            : { userAgent: `Mozilla/5.0 (${device})` };
        const registration = runRegistration(browser);

        assert.equal(registration.installItem.hidden, false);
        assert.equal(registration.installItem.style.display, "");
        assert.equal(registration.clickInstall(), true);
        assert.equal(registration.modalCalls, 1);
    });
}

for (const [scenario, browser] of Object.entries({
    "standalone display mode": { displayStandalone: true },
    "iOS standalone": { iosStandalone: true },
    "insecure context": { secure: false },
    "a desktop Mac": { userAgent: "Mozilla/5.0 (Macintosh)", platform: "MacIntel" },
    "a non-iOS browser": { userAgent: "Mozilla/5.0 (Windows NT 10.0)" },
})) {
    test(`keeps the install item hidden in ${scenario}`, () => {
        const registration = runRegistration({ userAgent: "Mozilla/5.0 (iPhone)", ...browser });

        assert.equal(registration.installItem.hidden, true);
        assert.equal(registration.clickInstall(), false);
        assert.equal(registration.modalCalls, 0);
    });
}

test("leaves Android's beforeinstallprompt event alone", () => {
    const registration = runRegistration({ userAgent: "Mozilla/5.0 (Linux; Android 15)" });

    assert.equal(registration.beforeInstallPrompt(), false);
    assert.equal(registration.installItem.hidden, true);
});

test("delegates install clicks from a cloned menu item", () => {
    const registration = runRegistration({ userAgent: "Mozilla/5.0 (iPhone)" });
    const clone = { hidden: registration.installItem.hidden };

    assert.equal(clone.hidden, false);
    assert.equal(registration.clickInstall(clone), true);
    assert.equal(registration.modalCalls, 1);
});
