"use strict";

(() => {
    if (!window.isSecureContext || !navigator.serviceWorker) {
        return;
    }

    const workerUrl = document.querySelector('meta[name="pwa-worker"]')?.content;
    const scope = document.querySelector('meta[name="pwa-scope"]')?.content;
    if (!workerUrl || !scope) {
        return;
    }

    const serviceWorker = navigator.serviceWorker;
    serviceWorker.register(workerUrl, { scope }).catch(error => console.warn("PWA: worker not registered", error));

    document.addEventListener("click", event => {
        const link = event.target.closest?.("a[href]");
        if (!link) {
            return;
        }

        const url = new URL(link.href);
        const isLogout = url.pathname === scope + "logout"
            || (url.searchParams.get("controller") === "AuthController" && url.searchParams.get("action") === "logout");
        if (url.origin === window.location.origin && isLogout) {
            serviceWorker.controller?.postMessage({ type: "logout" });
        }
    });
})();
