"use strict";

// Offline page only: reload the requested page once the server answers again. The probe is a plain fetch, not a
// navigation, so the worker passes it straight to the network instead of answering with this page.
(() => {
    if (!document.querySelector('meta[name="pwa-offline-page"]')) {
        return;
    }

    const FIRST_DELAY = 3000;
    const MAX_DELAY = 30000;
    const RELOAD_GAP = 10000;
    const KEY = "pwa-reconnect";
    let delay = FIRST_DELAY;
    let probing = false;

    const schedule = () => {
        setTimeout(check, delay);
        delay = Math.min(delay * 2, MAX_DELAY);
    };

    const recentlyReloaded = () => {
        try {
            return Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < RELOAD_GAP;
        } catch {
            return false;
        }
    };

    async function check() {
        if (probing) {
            return;
        }
        probing = true;
        let reachable = false;
        try {
            await fetch(location.href, { cache: "no-store", credentials: "same-origin" });
            reachable = true;
        } catch {
            // Still offline.
        } finally {
            probing = false;
        }

        // The server answered but this page came back: wait rather than reload in a loop.
        if (reachable && !recentlyReloaded()) {
            try {
                sessionStorage.setItem(KEY, String(Date.now()));
            } catch {
                // Private mode can refuse storage; reloading is still right.
            }
            location.reload();
            return;
        }
        schedule();
    }

    const soon = () => {
        delay = FIRST_DELAY;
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
