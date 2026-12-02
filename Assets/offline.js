"use strict";

// Offline page only: once the server answers again, load the page the user asked for, if that is safe.
// - The probe is the public manifest, with no cookies and no redirects, so it can never run a signed-in action.
// - Kanboard changes data through some GET links (with or without a CSRF token), so only known read-only core
//   pages are reloaded, through a URL rebuilt from the allowed route; Retry and recovery send everything else,
//   including ambiguous URLs, to the home page.
// - Reloads into the same fallback are spaced and, after five, cool down for five minutes, so a server that keeps
//   sending this page back cannot cause a loop. A normal page load clears the count (register.js).
(() => {
    if (!document.querySelector('meta[name="pwa-offline-page"]')) {
        return;
    }
    const requested = new URL(location.href);
    const params = requested.searchParams;
    if (params.get("controller") === "PwaController" && params.get("action") === "offline") {
        return; // Opened directly, not as a fallback: there is nothing to recover.
    }

    const FIRST_DELAY = 3000;
    const MAX_DELAY = 30000;
    const PROBE_DEADLINE = 5000;
    const RELOAD_GAP = 10000;
    const COOLDOWN = 300000;
    const MAX_RELOADS = 5;
    const KEY = "pwa-reconnect";

    const READ_ONLY_PATHS = [
        /^$/,
        /^dashboard(?:\/\d+(?:\/(?:projects|tasks|subtasks|activity|notifications))?)?$/,
        /^projects$/,
        /^(?:project|p)\/\d+$/,
        /^project\/\d+\/(?:overview|activity)$/,
        /^board\/\d+(?:\/search\/[^/]+)?$/,
        /^(?:task|t)\/\d+$/,
        /^task\/\d+\/activity$/,
        /^search$/,
        /^my-activity$/,
    ];
    const READ_ONLY_ACTIONS = {
        DashboardController: ["show", "projects", "tasks", "subtasks", "activity", "notifications"],
        ProjectListController: ["show"],
        ProjectViewController: ["show"],
        ProjectOverviewController: ["show"],
        BoardViewController: ["show"],
        TaskViewController: ["show"],
        SearchController: ["index", "activity"],
        ActivityController: ["user", "project", "task"],
    };

    const probeUrl = document.querySelector('meta[name="pwa-probe"]')?.content;
    const home = document.querySelector('meta[name="pwa-home"]')?.content ?? "/";
    const homeUrl = new URL(home, location.href);

    const VIEW_PARAMS = ["project_id", "task_id", "user_id", "search"];

    // Rebuilds a read-only request as a URL that carries only the allowed route and view parameters, so the server
    // cannot dispatch anything other than what was checked here. Returns null for anything else, including
    // ambiguous URLs (repeated keys, or keys PHP would rename such as "a[]" or "a.b"), which then go home.
    const safeTarget = url => {
        if (url.origin !== homeUrl.origin || !url.pathname.startsWith(homeUrl.pathname)) {
            return null;
        }
        const keys = [...url.searchParams.keys()];
        if (keys.some(key => !/^[A-Za-z0-9_-]+$/.test(key)) || new Set(keys).size !== keys.length
            || url.searchParams.has("csrf_token") || url.searchParams.has("plugin")) {
            return null;
        }
        const path = url.pathname.slice(homeUrl.pathname.length).replace(/^index\.php$/, "");
        const canonical = new URL(homeUrl.href);
        canonical.search = "";
        const controller = url.searchParams.get("controller");
        if (controller !== null) {
            const action = url.searchParams.get("action") ?? "show";
            if (path !== "" || !(READ_ONLY_ACTIONS[controller] ?? []).includes(action)) {
                return null;
            }
            const query = new URLSearchParams({ controller, action });
            for (const [key, value] of url.searchParams) {
                if (!VIEW_PARAMS.includes(key)) {
                    continue;
                }
                if (key !== "search" && !/^\d+$/.test(value)) {
                    return null;
                }
                query.append(key, value);
            }
            canonical.search = "?" + query.toString();
            return canonical.href;
        }
        if (!READ_ONLY_PATHS.some(pattern => pattern.test(path))) {
            return null;
        }
        canonical.pathname = homeUrl.pathname + path;
        if (path === "search" && url.searchParams.has("search")) {
            canonical.search = "?" + new URLSearchParams({ search: url.searchParams.get("search") }).toString();
        }
        return canonical.href;
    };

    const target = safeTarget(requested) ?? homeUrl.href;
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
    const loadedAt = Date.now();

    const readRecord = () => {
        try {
            const record = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
            return { record: record?.target === target ? record : { target, at: 0, count: 0 }, stored: true };
        } catch {
            return { record: null, stored: false };
        }
    };

    // No storage to count with: a page that was itself a reload waits out the cooldown in memory.
    const memoryDecision = () => {
        const navigation = performance.getEntriesByType?.("navigation")?.[0];
        return navigation?.type === "reload" && Date.now() - loadedAt < COOLDOWN ? "wait" : "go";
    };

    // "wait" retries later, "go" loads the target.
    const reloadDecision = record => {
        if (!record) {
            return memoryDecision();
        }
        const since = Date.now() - Number(record.at || 0);
        if (Number(record.count || 0) >= MAX_RELOADS) {
            return since < COOLDOWN ? "wait" : "go";
        }
        return since < RELOAD_GAP ? "wait" : "go";
    };

    // Returns false when the attempt could not be stored, so the caller falls back to the in-memory cooldown.
    const recordReload = record => {
        if (!record) {
            return false;
        }
        const now = Date.now();
        const fresh = Number(record.count || 0) >= MAX_RELOADS || now - Number(record.at || 0) >= COOLDOWN;
        try {
            sessionStorage.setItem(KEY, JSON.stringify({ target, at: now, count: fresh ? 1 : Number(record.count || 0) + 1 }));
            return true;
        } catch {
            return false;
        }
    };

    const schedule = () => {
        clearTimeout(timer);
        timer = setTimeout(check, delay);
        delay = Math.min(delay * 2, MAX_DELAY);
    };

    async function check() {
        if (probing) {
            return;
        }
        probing = true;
        const controller = new AbortController();
        const deadline = setTimeout(() => controller.abort(), PROBE_DEADLINE);
        let reachable = false;
        try {
            const response = await fetch(probeUrl, {
                cache: "no-store", credentials: "omit", redirect: "manual", signal: controller.signal,
            });
            reachable = response.ok === true;
        } catch {
            // Still offline, or the probe stalled and was aborted.
        } finally {
            clearTimeout(deadline);
            probing = false;
        }

        if (reachable) {
            const { record } = readRecord();
            const decision = reloadDecision(record);
            if (decision === "go" && (recordReload(record) || memoryDecision() === "go")) {
                if (target === location.href) {
                    location.reload();
                } else {
                    location.replace(target);
                }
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
