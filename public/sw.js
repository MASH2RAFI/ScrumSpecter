// ScrumSpecter service worker. Two jobs:
// 1. Shows task reminders sent with Web Push, even when no ScrumSpecter tab is open, and opens the task when one is clicked.
// 2. Keeps the app's code files and the pages that were visited on this device (and, once a workspace is open, its other sidebar pages), so a repeat visit starts from the device and
//    the app opens, showing the data saved in the browser (src/lib/query-cache.ts), with no connection. View only: the API
//    is never touched here, and signing out deletes all of it (src/lib/offline.ts).

const CACHE = "scrumspecter-offline-v1";
// About 140 code files per build, most of them unchanged from one deployment to the next: room for several builds and the pages
const KEEP_ENTRIES = 600;
// With a copy of the page on the device, a network that does not answer for this long gets the copy
const SLOW_NETWORK_MS = 4000;
// A kept page is dropped after this long, like the saved data it shows (src/lib/query-cache.ts)
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const ASSETS = new Set(["/icon-192.png", "/icon-512.png", "/logo.svg"]);
// Pages only used signed in: the others (sign-in, about...) are always fetched
const isAppPage = (path) => path === "/account" || path.startsWith("/workspaces");

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil((async () => {
    for (const key of await caches.keys()) {
        if (key.startsWith("scrumspecter-offline-") && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
})()));

// Oldest first out, so the copy on the device can't grow with every deployment's new files
const trim = async (cache) => {
    const keys = await cache.keys();
    for (const key of keys.slice(0, Math.max(0, keys.length - KEEP_ENTRIES))) await cache.delete(key);
};

// Pages older than KEEP_MS go, whether or not they are asked for again. By the server's own date on the page (not the clock here);
// a page without one is kept. The code files and icons hold nothing private and are left.
const dropOldPages = async (cache) => {
    for (const request of await cache.keys()) {
        const { pathname } = new URL(request.url);
        if (pathname.startsWith("/_next/static/") || ASSETS.has(pathname)) continue;
        const kept = await cache.match(request);
        if (kept && Date.now() - Date.parse(kept.headers.get("date") ?? "") > KEEP_MS) await cache.delete(request);
    }
};

// Files in /_next/static/ have their content in their name: a copy is never out of date
const cacheFirst = async (request) => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(request);
    if (hit) return hit;
    const response = await fetch(request);
    if (response.ok) {
        await cache.put(request, response.clone());
        await trim(cache);
    }
    return response;
};

const offlinePage = () => new Response(
    "<!doctype html><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Offline</title>" +
    "<body style=\"font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center;padding:1rem\">" +
    "<div><h1 style=\"font-size:1.25rem\">You're offline</h1><p>This page wasn't saved on this device. Open it once online, and it will open without a connection next time.</p></div>",
    { status: 503, headers: { "content-type": "text/html; charset=utf-8" } },
);

// The page as the server sends it now, kept for next time; the kept copy when there is no connection or it is very slow.
// Kept by path only (the address's ?query is the app's own view settings, the server's page is the same for all of them).
const networkFirst = async (request, url) => {
    const cache = await caches.open(CACHE);
    const key = url.origin + url.pathname;
    await dropOldPages(cache);
    const cached = await cache.match(key);
    const fresh = fetch(request).then(async (response) => {
        // A server that is down answers fast with an error: the kept page is better than that
        if (cached && response.status >= 500) return cached;
        // Only a real page: not a redirect (to sign-in, say), not an error
        if (response.ok && !response.redirected && (response.headers.get("content-type") || "").includes("text/html")) {
            await cache.put(key, response.clone());
            await trim(cache);
        }
        return response;
    });
    if (!cached) return fresh.catch(offlinePage);
    return Promise.race([fresh, new Promise((resolve) => setTimeout(() => resolve(cached), SLOW_NETWORK_MS))]).catch(() => cached);
};

// Pages the app asks to have kept before they are opened (src/components/warm-pages.tsx), with the code files each one starts
// with, so they open from the device too. Only app pages of this site; a page already kept in the last day is left alone.
const WARM_AGAIN_MS = 24 * 60 * 60 * 1000;
const warm = async (paths) => {
    const cache = await caches.open(CACHE);
    for (const path of paths) {
        if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || !isAppPage(path)) continue;
        const key = self.location.origin + path;
        const kept = await cache.match(key);
        if (kept && Date.now() - Date.parse(kept.headers.get("date") ?? "") < WARM_AGAIN_MS) continue;
        try {
            // A redirect (signed out) is not a page to keep
            const response = await fetch(key, { credentials: "same-origin", redirect: "manual" });
            if (!response.ok || !(response.headers.get("content-type") || "").includes("text/html")) continue;
            await cache.put(key, response.clone());
            const files = new Set((await response.text()).match(/\/_next\/static\/[^"'\\\s)]+\.(?:js|css)/g) ?? []);
            for (const file of files) await cacheFirst(new Request(self.location.origin + file)).catch(() => {});
            await trim(cache);
        } catch {
            // No connection or a server error: the page is kept when it is opened
        }
    }
};

self.addEventListener("message", (event) => {
    if (event.data?.type === "warm" && Array.isArray(event.data.paths)) event.waitUntil(warm(event.data.paths.slice(0, 10)));
});

self.addEventListener("fetch", (event) => {
    const { request } = event;
    if (request.method !== "GET") return;
    const url = new URL(request.url);
    // Never the API: data is the app's saved copy, and a signed-out person must get nothing from here
    if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
    if (url.pathname.startsWith("/_next/static/") || ASSETS.has(url.pathname)) {
        event.respondWith(cacheFirst(request));
    } else if (request.mode === "navigate" && isAppPage(url.pathname)) {
        event.respondWith(networkFirst(request, url));
    }
});

self.addEventListener("push", (event) => {
    let message = {};
    try {
        message = event.data ? event.data.json() : {};
    } catch {
        message = { title: "ScrumSpecter", body: event.data ? event.data.text() : "" };
    }

    event.waitUntil(
        self.registration.showNotification(message.title || "ScrumSpecter", {
            body: message.body || "",
            icon: "/icon-192.png",
            badge: "/icon-192.png",
            // Same tag replaces an older copy of the same reminder instead of stacking
            tag: message.tag,
            data: { url: message.url || "/" },
        }),
    );
});

self.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const url = new URL(event.notification.data?.url || "/", self.location.origin).href;

    event.waitUntil((async () => {
        const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
        if (open) {
            await open.focus();
            return open.navigate(url);
        }
        return self.clients.openWindow(url);
    })());
});
