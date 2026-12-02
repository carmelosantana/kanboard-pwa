"use strict";

const VERSION = __PWA_VERSION__;
const BASE = __PWA_BASE__;
// Cache Storage is shared by the whole origin, so the name carries this install's base path. The prefix is not
// "pwa-static-", which pre-1.0 workers delete on activation.
const CACHE_PREFIX = "pwa-cache-";
const SCOPE_SUFFIX = ":" + BASE;
const STATIC = CACHE_PREFIX + VERSION + SCOPE_SUFFIX;
const OFFLINE = BASE + "?controller=PwaController&action=offline&plugin=Pwa";
// offline.js is versioned like the offline page's script tag, and precache fetches bypass the HTTP cache, so an
// upgrade never copies in an older script.
const PRECACHE = [
    OFFLINE,
    BASE + "plugins/Pwa/Assets/offline.js?v=" + VERSION,
    BASE + "plugins/Pwa/Assets/icons/icon-192.png",
];
const escapedBase = BASE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const STATIC_PATH = new RegExp("^" + escapedBase + "(?:assets/|plugins/[^/]+/Assets/)");

self.addEventListener("install", event => {
    event.waitUntil(caches.open(STATIC).then(cache => cache.addAll(PRECACHE.map(url => new Request(new URL(url, self.location.origin), { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
    event.waitUntil(caches.keys()
        .then(keys => Promise.all(keys
            // Only this install's older versions; a pre-1.0 sibling may still read its legacy cache.
            .filter(key => key !== STATIC && key.startsWith(CACHE_PREFIX) && key.endsWith(SCOPE_SUFFIX)
                && !key.slice(CACHE_PREFIX.length, -SCOPE_SUFFIX.length).includes(":"))
            .map(key => caches.delete(key))))
        .then(() => self.clients.claim()));
});

async function clearStaticCache() {
    // Keep the installed fallback available even when logout happens offline.
    const precached = await Promise.all(PRECACHE.map(url => caches.match(url, { cacheName: STATIC })));
    await caches.delete(STATIC);
    const cache = await caches.open(STATIC);
    await Promise.all(precached.map((response, index) => response && cache.put(PRECACHE[index], response)));
}

self.addEventListener("message", event => {
    if (event.data && event.data.type === "logout") {
        event.waitUntil(clearStaticCache());
    }
});

self.addEventListener("fetch", event => {
    const request = event.request;
    if (request.method !== "GET") {
        return;
    }
    if (request.mode === "navigate") {
        event.respondWith(fetch(request).catch(async () => {
            const page = await caches.match(OFFLINE, { cacheName: STATIC });
            return page ?? new Response("You're offline", {
                status: 503,
                headers: { "Content-Type": "text/plain" },
            });
        }));
        return;
    }
    const url = new URL(request.url);
    if (url.origin !== self.location.origin || !STATIC_PATH.test(url.pathname) || url.pathname.endsWith(".webmanifest")) {
        return;
    }
    event.respondWith(caches.open(STATIC).then(async cache => {
        const hit = await cache.match(request);
        if (hit) {
            return hit;
        }
        const response = await fetch(request);
        const contentType = response.headers.get("Content-Type");
        if (response.ok && response.type === "basic" && !response.redirected
            && contentType && !/\b(?:html|xhtml|json)\b/i.test(contentType)) {
            event.waitUntil(cache.put(request, response.clone()));
        }
        return response;
    }));
});
