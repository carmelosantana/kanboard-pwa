const assert = require("node:assert/strict");
const { test } = require("node:test");

const origin = "http://localhost:4444";
const capabilities = {
    browserName: "Safari",
    "safari:useSimulator": true,
    platformName: "iOS",
    "safari:deviceUDID": "iphone-udid",
};
const element = { "element-6066-11e4-a52e-4f735466cecf": "button" };

async function fakeDriver(t, replies) {
    const { WebDriver } = await import("./device/webdriver.mjs");
    const calls = [];
    const driver = new WebDriver(origin, async (url, { method, body }) => {
        calls.push([method, url, body === undefined ? undefined : JSON.parse(body)]);
        assert.ok(replies.length, "unexpected WebDriver request");
        const [status, value] = replies.shift();
        return new Response(JSON.stringify({ value }), { status });
    });
    t.after(() => assert.deepEqual(replies, [], "all expected requests were made"));
    return { driver, calls };
}

test("uses W3C capabilities and routes commands through the current session", async t => {
    const { driver, calls } = await fakeDriver(t, [
        [200, { sessionId: "first", capabilities }],
        [200, null],
        [200, "ready"],
        [200, element],
        [200, null],
        [200, { name: "KB_RM", expiry: 123 }],
        [200, null],
        [200, "image-data"],
        [200, null],
        [200, { sessionId: "second", capabilities }],
        [200, null],
    ]);
    const url = "http://localhost:8080/";
    const script = "arguments[arguments.length - 1](arguments[0]);";

    await driver.newSession(capabilities);
    await driver.navigate(url);
    assert.equal(await driver.executeAsync(script, ["ready"]), "ready");
    const button = await driver.findCss("#button");
    assert.equal(button, "button");
    await driver.click(button);
    assert.equal((await driver.getCookie("KB_RM")).expiry, 123);
    await driver.deleteCookie("KB_SID");
    assert.equal(await driver.screenshot(), "image-data");
    await driver.close();
    await driver.newSession(capabilities);
    await driver.navigate(url);

    assert.deepEqual(calls, [
        ["POST", origin + "/session", { capabilities: { alwaysMatch: capabilities } }],
        ["POST", origin + "/session/first/url", { url }],
        ["POST", origin + "/session/first/execute/async", { script, args: ["ready"] }],
        ["POST", origin + "/session/first/element", { using: "css selector", value: "#button" }],
        ["POST", origin + "/session/first/element/button/click", {}],
        ["GET", origin + "/session/first/cookie/KB_RM", undefined],
        ["DELETE", origin + "/session/first/cookie/KB_SID", undefined],
        ["GET", origin + "/session/first/screenshot", undefined],
        ["DELETE", origin + "/session/first", undefined],
        ["POST", origin + "/session", { capabilities: { alwaysMatch: capabilities } }],
        ["POST", origin + "/session/second/url", { url }],
    ]);
});

test("throws the WebDriver error message and preserves its code", async t => {
    const { driver } = await fakeDriver(t, [
        [200, { sessionId: "first", capabilities }],
        [404, { error: "no such element", message: "Could not find #missing" }],
    ]);

    await driver.newSession(capabilities);
    await assert.rejects(driver.findCss("#missing"), {
        name: "WebDriverError",
        code: "no such element",
        message: "Could not find #missing",
    });
});

test("touchTap sends a W3C touch pointer tap on the element, then releases the input state", async t => {
    const { driver, calls } = await fakeDriver(t, [
        [200, { sessionId: "s", capabilities }],
        [200, null],
        [200, null],
    ]);
    await driver.newSession(capabilities);
    await driver.touchTap("retry");

    const [method, url, body] = calls[1];
    assert.equal(method, "POST");
    assert.equal(url, origin + "/session/s/actions");
    const [source] = body.actions;
    assert.equal(source.type, "pointer");
    assert.deepEqual(source.parameters, { pointerType: "touch" });
    assert.deepEqual(source.actions.map(a => a.type), ["pointerMove", "pointerDown", "pause", "pointerUp"]);
    assert.deepEqual(source.actions[0].origin, { "element-6066-11e4-a52e-4f735466cecf": "retry" });
    assert.deepEqual(calls[2].slice(0, 2), ["DELETE", origin + "/session/s/actions"]);
});
