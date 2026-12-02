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

function makeInstallItem(hidden = true, display = "none") {
    const item = {
        hidden,
        style: { display },
        hasAttribute: name => name === "data-pwa-install",
        cloneNode(deep) {
            const clone = makeInstallItem(this.hidden, this.style.display);
            if (!deep) {
                delete clone.link;
            }
            return clone;
        },
    };
    item.link = {
        parentElement: item,
        getAttribute: name => name === "href" ? "#pwa-ios-howto" : null,
        hasAttribute: name => name === "href",
        closest(selector) {
            if (selector === "[data-pwa-install] a" && this.parentElement.hasAttribute("data-pwa-install")) {
                return this;
            }
            return selector === "a[href]" ? this : null;
        },
    };
    return item;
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
    const removedKeys = [];
    const messages = [];
    const opened = [];
    const documentHandlers = new Map();
    const windowHandlers = new Map();
    const addListener = handlers => (event, handler) => {
        if (!handlers.has(event)) {
            handlers.set(event, []);
        }
        handlers.get(event).push(handler);
    };
    const dispatch = (handlers, eventName, target, options = {}) => {
        let prevented = false;
        for (const handler of handlers.get(eventName) ?? []) {
            handler({ ...options, target, preventDefault() { prevented = true; } });
        }
        return prevented;
    };
    const installItem = makeInstallItem();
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
        sessionStorage: { removeItem: key => removedKeys.push(key) },
        window: {
            isSecureContext: secure,
            location: { origin, href: origin + scope + "board" },
            open(...args) { opened.push(args); },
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
        removedKeys,
        messages,
        opened,
        installItem,
        get modalCalls() { return modalCalls; },
        click(href, attributes = {}, options = {}) {
            return this.clickLink({
                href: new URL(href, origin + scope + "board").href,
                target: attributes.target ?? "",
                getAttribute: name => ({ href, ...attributes })[name] ?? null,
                hasAttribute: name => Object.hasOwn(attributes, name),
            }, options);
        },
        clickLink(link, options) {
            return dispatch(documentHandlers, "click", {
                closest: selector => selector === "a[href]" ? link : null,
            }, options);
        },
        clickInstall(link = installItem.link) {
            return dispatch(documentHandlers, "click", link);
        },
        beforeInstallPrompt() {
            const preventedOnDocument = dispatch(documentHandlers, "beforeinstallprompt", documentHandlers);
            const preventedOnWindow = dispatch(windowHandlers, "beforeinstallprompt", windowHandlers);
            return preventedOnDocument || preventedOnWindow;
        },
    };
}

test("head cleanup keeps the last viewport and only Pwa's Apple touch icon", () => {
    const removed = new Set();
    const viewports = Array.from({ length: 3 }, () => ({
        remove() { removed.add(this); },
    }));
    const touchIcons = [null, "72x72", "114x114", "144x144", "180x180"].map(sizes => ({
        sizes,
        pwa: sizes === "180x180",
        remove() { removed.add(this); },
    }));
    runAsset("viewport.js", {
        document: {
            querySelectorAll(selector) {
                if (selector === 'meta[name="viewport"]') {
                    return viewports;
                }
                assert.match(selector, /^link\[rel="apple-touch-icon"\](?::not\(\[data-pwa\]\))?$/);
                return selector.endsWith(":not([data-pwa])")
                    ? touchIcons.filter(icon => !icon.pwa)
                    : touchIcons;
            },
        },
    });
    assert.deepEqual(viewports.filter(tag => !removed.has(tag)), [viewports[2]]);
    assert.deepEqual(touchIcons.filter(icon => !removed.has(icon)), [touchIcons[4]]);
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

const standaloneLinks = [
    ["off-origin", "https://other.test/x", {}, "https://other.test/x"],
    ["same-origin with a blank target", "task", { target: "_blank" }, origin + scope + "task"],
    ["same-origin within scope", "task", {}, null],
    ["same-origin outside scope", "/other/", {}, origin + "/other/"],
    ["same-origin with a similar path", "/kanboard-other/task", {}, origin + "/kanboard-other/task"],
];

for (const [scenario, href, attributes, externalUrl] of standaloneLinks) {
    test(`routes ${scenario} links in standalone mode`, () => {
        const registration = runRegistration({ displayStandalone: true });

        assert.equal(registration.click(href, attributes), externalUrl !== null);
        assert.deepEqual(registration.opened, externalUrl ? [[externalUrl, "_blank", "noopener"]] : []);
    });
}

for (const href of ["mailto:a@b.test", "tel:+15555550100", "sms:+15555550100", "javascript:void(0)", "blob:https://kb.test/id"]) {
    test(`leaves ${href} to the browser in standalone mode`, () => {
        const registration = runRegistration({ displayStandalone: true });

        assert.equal(registration.click(href), false);
        assert.equal(registration.click(href, { target: "_blank" }), false);
        assert.deepEqual(registration.opened, []);
    });
}

test("leaves all links to the browser outside standalone mode", () => {
    const registration = runRegistration();

    for (const [, href, attributes] of standaloneLinks) {
        assert.equal(registration.click(href, attributes), false);
    }
    assert.deepEqual(registration.opened, []);
});

test("routes external links when iOS reports standalone mode", () => {
    const registration = runRegistration({ iosStandalone: true });

    assert.equal(registration.click("/other/"), true);
    assert.deepEqual(registration.opened, [[origin + "/other/", "_blank", "noopener"]]);
});

test("leaves modifier clicks and download links to the browser", () => {
    const registration = runRegistration({ displayStandalone: true });
    const href = "https://other.test/x";

    for (const modifier of ["ctrlKey", "metaKey", "shiftKey"]) {
        assert.equal(registration.click(href, {}, { [modifier]: true }), false);
    }
    assert.equal(registration.click(href, { download: "" }), false);
    assert.deepEqual(registration.opened, []);
});

test("uses the SVG anchor href attribute to route links and detect logout", () => {
    const registration = runRegistration({ displayStandalone: true });
    const clickSvgLink = href => registration.clickLink({
        href: { baseVal: href },
        getAttribute: name => name === "href" ? href : null,
        hasAttribute: () => false,
    });

    assert.equal(clickSvgLink("logout?csrf_token=token"), false);
    assert.deepEqual(registration.messages, [{ type: "logout" }]);
    assert.deepEqual(registration.opened, []);

    assert.equal(clickSvgLink("../other/"), true);
    assert.deepEqual(registration.opened, [[origin + "/other/", "_blank", "noopener"]]);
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
    const clone = registration.installItem.cloneNode(true);

    assert.equal(clone.hidden, false);
    assert.notEqual(clone.link, registration.installItem.link);
    assert.equal(clone.link.parentElement, clone);
    assert.equal(registration.clickInstall(clone.link), true);
    assert.equal(registration.modalCalls, 1);
});

test("a normal page load clears the offline page's reconnect count", () => {
    assert.deepEqual(runRegistration().removedKeys, ["pwa-reconnect"]);
    assert.deepEqual(runRegistration({ supported: false }).removedKeys, ["pwa-reconnect"]);
});
