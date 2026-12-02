"use strict";

(() => {
    // A normal page loaded, so any reconnect from the offline page worked: reset its reload count (offline.js).
    try {
        sessionStorage.removeItem("pwa-reconnect");
    } catch {
        // Storage can be refused; offline.js then falls back to the navigation type.
    }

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

    const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent)
        || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const isStandalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    const installItem = document.querySelector("[data-pwa-install]");
    const howTo = document.querySelector("#pwa-ios-howto");
    if (isIos && !isStandalone && installItem && typeof howTo?.showModal === "function") {
        installItem.hidden = false;
        // Kanboard's dropdown styles set display: block, overriding hidden alone.
        installItem.style.display = "";
        document.addEventListener("click", event => {
            if (event.target.closest?.("[data-pwa-install] a")) {
                event.preventDefault();
                howTo.showModal();
            }
        });
    }

    document.addEventListener("click", event => {
        const link = event.target.closest?.("a[href]");
        if (!link) {
            return;
        }

        const url = new URL(link.getAttribute("href"), window.location.href);
        const sameOrigin = url.origin === window.location.origin;
        const isLogout = url.pathname === scope + "logout"
            || (url.searchParams.get("controller") === "AuthController" && url.searchParams.get("action") === "logout");
        if (sameOrigin && isLogout) {
            serviceWorker.controller?.postMessage({ type: "logout" });
        }

        if (!isStandalone || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey
            || link.hasAttribute("download")) {
            return;
        }
        if (url.protocol !== "http:" && url.protocol !== "https:") {
            return;
        }

        const inScope = sameOrigin && url.pathname.startsWith(scope);
        if (!inScope || link.getAttribute("target")?.toLowerCase() === "_blank") {
            event.preventDefault();
            window.open(url.href, "_blank", "noopener");
        }
    });
})();
