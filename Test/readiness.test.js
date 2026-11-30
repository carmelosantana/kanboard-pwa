const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const manifest = { scope: "/kanboard/", start_url: "/kanboard/?controller=DashboardController", icons: [{ src: "icon.png" }] };
const manifestUrl = "https://kb.test/kanboard/?controller=PwaController&action=manifest&plugin=Pwa";

async function runReadiness({
    secure = true, serviceWorker, manifestLink = { href: manifestUrl },
    response = async () => ({ status: 200, json: async () => manifest }),
} = {}) {
    const checks = Object.fromEntries(["secure-context", "manifest", "service-worker"].map(name => {
        const output = { textContent: "", dataset: { ok: "Passed", fail: "Failed" } };
        return [name, {
            dataset: { state: "pending" },
            querySelector: selector => selector === "output" ? output : null,
        }];
    }));
    const urls = [];
    await vm.runInNewContext(readFileSync(join(__dirname, "../Assets/readiness.js"), "utf8"), {
        window: { isSecureContext: secure },
        navigator: { serviceWorker },
        document: {
            querySelector(selector) {
                if (selector === "link[rel=manifest]") return manifestLink;
                const check = selector.match(/^\[data-pwa-check="([^"]+)"\]$/);
                return check ? checks[check[1]] : null;
            },
        },
        async fetch(url) {
            urls.push(url);
            return response();
        },
    });
    return { checks, urls };
}

test("reports an insecure context and an unavailable worker", async () => {
    const { checks } = await runReadiness({ secure: false });
    assert.equal(checks["secure-context"].dataset.state, "fail");
    assert.equal(checks["secure-context"].querySelector("output").textContent, "Failed");
    assert.equal(checks["service-worker"].dataset.state, "fail");
});

test("reports a secure context, valid manifest and controlling worker", async () => {
    const { checks, urls } = await runReadiness({
        serviceWorker: { controller: {}, addEventListener() {} },
    });
    assert.deepEqual(urls, [manifestUrl]);
    for (const check of Object.values(checks)) {
        assert.equal(check.dataset.state, "ok");
        assert.equal(check.querySelector("output").textContent, "Passed");
    }
});

test("a service worker without a controller fails until it takes control", async () => {
    let controllerChanged;
    const serviceWorker = {
        controller: null,
        addEventListener(event, listener) {
            assert.equal(event, "controllerchange");
            controllerChanged = listener;
        },
    };
    const { checks } = await runReadiness({ serviceWorker });
    assert.equal(checks["service-worker"].dataset.state, "fail");

    serviceWorker.controller = {};
    controllerChanged();
    assert.equal(checks["service-worker"].dataset.state, "ok");
});

test("a non-200 manifest response fails even if its JSON is valid", async () => {
    const { checks } = await runReadiness({
        response: async () => ({ status: 201, json: async () => manifest }),
    });
    assert.equal(checks.manifest.dataset.state, "fail");
});

for (const key of Object.keys(manifest)) {
    test(`manifest fails without ${key}`, async () => {
        const incomplete = { ...manifest };
        delete incomplete[key];
        const { checks } = await runReadiness({
            response: async () => ({ status: 200, json: async () => incomplete }),
        });
        assert.equal(checks.manifest.dataset.state, "fail");
    });
}

test("manifest failures handle missing links, failed fetches and invalid JSON", async () => {
    for (const options of [
        { manifestLink: null },
        { response: async () => { throw new Error("offline"); } },
        { response: async () => ({ status: 200, json: async () => { throw new SyntaxError("invalid JSON"); } }) },
    ]) {
        const { checks } = await runReadiness(options);
        assert.equal(checks.manifest.dataset.state, "fail");
    }
});
