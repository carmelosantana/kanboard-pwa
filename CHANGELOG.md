# Changelog

## [1.0.2] - 2026-12-11

- Lists on the settings page sit inside one padded row each.

## [1.0.1] - 2026-12-02

- Reconnecting from the offline page goes only to a clean copy of a known read-only page (dashboard, projects, a board, a task, search or activity). Any other or ambiguous link goes to the home page, so an action link opened while offline is never sent again.
- **Retry** goes to the home page when the offline page's script has not loaded.
- When the browser refuses session storage, or cannot write to it, automatic reconnect waits five minutes instead of stopping for good or reloading in a loop.
- The offline page's script is versioned and fetched fresh by the service worker, so an upgrade never keeps an older copy.

## [1.0.0] - 2026-12-02

- Make Kanboard installable as a phone app from your own domain: the web app manifest, the service worker, the theme colour and the Apple home-screen tags, styled by Harbor.
- Show an offline page when the network is gone. It reloads the page you asked for once the server answers again, and its **Retry** button does the same.
- Scale uploaded icons to icon size before applying the photo's EXIF rotation, so large JPEGs no longer need twice the memory.
- Add the Settings → Pwa readiness check, which covers HTTPS, the manifest and the service worker.
- On iPhone, add an **Install app** item to the user menu with Add to Home Screen steps; links that leave the site open in Safari.
- Let administrators upload or remove a custom app icon.
- Serve the service worker from a path, so it registers behind a reverse proxy or tunnel.
- Test on Mobile Safari with an iOS Simulator lane on GitHub's macOS runners, plus a real-iPhone release checklist.

Offline copies of pages come in 1.1.
