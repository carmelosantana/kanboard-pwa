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

        const url = new URL(link.href);
        const isLogout = url.pathname === scope + "logout"
            || (url.searchParams.get("controller") === "AuthController" && url.searchParams.get("action") === "logout");
        if (url.origin === window.location.origin && isLogout) {
            serviceWorker.controller?.postMessage({ type: "logout" });
        }
    });
})();
