"use strict";

// Offline page only: once the server answers again, load the page the user asked for.
// - The probe is the public manifest, with no cookies and no redirects, so it can never run a signed-in action.
// - Kanboard changes data through GET links that carry a CSRF token, so such a URL is never replayed: recovery and
//   Retry go to the home page instead.
// - Automatic reloads are spaced and capped, so a server that keeps sending this page back cannot cause a loop.
(() => {
    if (!document.querySelector('meta[name="pwa-offline-page"]')) {
        return;
    }
    const params = new URL(location.href).searchParams;
    if (params.get("controller") === "PwaController" && params.get("action") === "offline") {
        return; // Opened directly, not as a fallback: there is nothing to recover.
    }

    const FIRST_DELAY = 3000;
    const MAX_DELAY = 30000;
    const PROBE_DEADLINE = 5000;
    const RELOAD_GAP = 10000;
    const RELOAD_WINDOW = 300000;
    const MAX_RELOADS = 5;
    const KEY = "pwa-reconnect";
    const probeUrl = document.querySelector('meta[name="pwa-probe"]')?.content;
    const home = document.querySelector('meta[name="pwa-home"]')?.content;
    const target = params.has("csrf_token") && home ? home : location.href;
    const retry = document.querySelector("main a");
    if (retry) {
        retry.href = target;
    }
    if (!probeUrl) {
        return;
    }

    let delay = FIRST_DELAY;
    let probing = false;
    let timer = null;
    let stopped = false;

    const readRecord = () => {
        try {
            return { record: JSON.parse(sessionStorage.getItem(KEY) ?? "null") ?? { at: 0, count: 0 }, stored: true };
        } catch {
            return { record: null, stored: false };
        }
    };

    // "wait" retries later, "stop" leaves only Retry, "go" loads the target.
    const reloadDecision = () => {
        const { record, stored } = readRecord();
        if (!stored) {
            const navigation = performance.getEntriesByType?.("navigation")?.[0];
            return navigation?.type === "reload" ? "stop" : "go";
        }
        const now = Date.now();
        const inWindow = now - Number(record.at || 0) < RELOAD_WINDOW;
        if (inWindow && Number(record.count || 0) >= MAX_RELOADS) {
            return "stop";
        }
        return now - Number(record.at || 0) < RELOAD_GAP ? "wait" : "go";
    };

    const recordReload = () => {
        const { record, stored } = readRecord();
        if (!stored) {
            return;
        }
        const now = Date.now();
        const count = now - Number(record.at || 0) < RELOAD_WINDOW ? Number(record.count || 0) + 1 : 1;
        try {
            sessionStorage.setItem(KEY, JSON.stringify({ at: now, count }));
        } catch {
            // Storage refused mid-way; the navigation-type check covers the next load.
        }
    };

    const schedule = () => {
        if (stopped) {
            return;
        }
        clearTimeout(timer);
        timer = setTimeout(check, delay);
        delay = Math.min(delay * 2, MAX_DELAY);
    };

    async function check() {
        if (probing || stopped) {
            return;
        }
        probing = true;
        const controller = new AbortController();
        const deadline = setTimeout(() => controller.abort(), PROBE_DEADLINE);
        let reachable = false;
        try {
            await fetch(probeUrl, { cache: "no-store", credentials: "omit", redirect: "manual", signal: controller.signal });
            reachable = true;
        } catch {
            // Still offline, or the probe stalled and was aborted.
        } finally {
            clearTimeout(deadline);
            probing = false;
        }

        if (reachable) {
            const decision = reloadDecision();
            if (decision === "go") {
                recordReload();
                if (target === location.href) {
                    location.reload();
                } else {
                    location.replace(target);
                }
                return;
            }
            if (decision === "stop") {
                stopped = true;
                clearTimeout(timer);
                return;
            }
        }
        schedule();
    }

    const soon = () => {
        delay = FIRST_DELAY;
        clearTimeout(timer);
        timer = null;
        check();
    };

    addEventListener("online", soon);
    addEventListener("pageshow", soon);
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") {
            soon();
        }
    });
    schedule();
})();
