const ELEMENT_KEY = "element-6066-11e4-a52e-4f735466cecf";

export class WebDriver {
    #sessionId;

    constructor(origin = "http://localhost:4444", fetchImpl = fetch) {
        this.origin = origin;
        this.fetch = fetchImpl;
    }

    async #request(method, path, body) {
        const response = await this.fetch(this.origin + path, {
            method,
            ...(body === undefined ? {} : {
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            }),
            signal: AbortSignal.timeout(120_000),
        });
        const { value } = await response.json();
        if (value?.error) {
            const error = new Error(value.message);
            error.name = "WebDriverError";
            error.code = value.error;
            throw error;
        }
        if (!response.ok) throw new Error(`WebDriver ${method} ${path} returned HTTP ${response.status}`);
        return value;
    }

    #command(method, path, body) {
        if (!this.#sessionId) throw new Error("No active WebDriver session");
        return this.#request(method, `/session/${this.#sessionId}${path}`, body);
    }

    async newSession(capabilities) {
        const { sessionId } = await this.#request("POST", "/session", { capabilities: { alwaysMatch: capabilities } });
        if (!sessionId) throw new Error("WebDriver did not return a session ID");
        this.#sessionId = encodeURIComponent(sessionId);
    }

    navigate(url) {
        return this.#command("POST", "/url", { url });
    }

    executeAsync(script, args = []) {
        return this.#command("POST", "/execute/async", { script, args });
    }

    async findCss(value) {
        const element = await this.#command("POST", "/element", { using: "css selector", value });
        return element[ELEMENT_KEY];
    }

    click(elementId) {
        return this.#command("POST", `/element/${encodeURIComponent(elementId)}/click`, {});
    }

    // A real touch on the element's centre, delivered by the driver rather than by script in the page.
    async touchTap(elementId) {
        await this.#command("POST", "/actions", {
            actions: [{
                type: "pointer",
                id: "finger",
                parameters: { pointerType: "touch" },
                actions: [
                    { type: "pointerMove", duration: 0, origin: { [ELEMENT_KEY]: elementId }, x: 0, y: 0 },
                    { type: "pointerDown", button: 0 },
                    { type: "pause", duration: 80 },
                    { type: "pointerUp", button: 0 },
                ],
            }],
        });
        await this.#command("DELETE", "/actions");
    }

    getCookie(name) {
        return this.#command("GET", `/cookie/${encodeURIComponent(name)}`);
    }

    deleteCookie(name) {
        return this.#command("DELETE", `/cookie/${encodeURIComponent(name)}`);
    }

    screenshot() {
        return this.#command("GET", "/screenshot");
    }

    async close() {
        if (!this.#sessionId) return;
        try {
            await this.#command("DELETE", "");
        } finally {
            this.#sessionId = undefined;
        }
    }
}
