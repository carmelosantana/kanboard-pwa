(async () => {
    function report(name, passed) {
        const row = document.querySelector(`[data-pwa-check="${name}"]`);
        const state = passed ? "ok" : "fail";
        row.dataset.state = state;
        const output = row.querySelector("output");
        output.textContent = output.dataset[state];
    }

    report("secure-context", window.isSecureContext);

    const worker = navigator.serviceWorker;
    const reportWorker = () => report("service-worker", Boolean(worker?.controller));
    reportWorker();
    worker?.addEventListener("controllerchange", reportWorker);

    async function checkManifest() {
        const link = document.querySelector("link[rel=manifest]");
        if (!link) return false;

        try {
            const response = await fetch(link.href);
            if (response.status !== 200) return false;

            const manifest = await response.json();
            return typeof manifest?.scope === "string" && manifest.scope.length > 0
                && typeof manifest.start_url === "string" && manifest.start_url.length > 0
                && Array.isArray(manifest.icons);
        } catch {
            return false;
        }
    }

    report("manifest", await checkManifest());
})();
