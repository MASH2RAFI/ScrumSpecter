"use client";

import { useEffect, useSyncExternalStore } from "react";

const subscribe = (notify: () => void) => {
    window.addEventListener("online", notify);
    window.addEventListener("offline", notify);
    return () => {
        window.removeEventListener("online", notify);
        window.removeEventListener("offline", notify);
    };
};

// Starts the service worker that keeps the app on this device (public/sw.js; production only, where files don't change under it),
// and says so when there is no connection: what is shown is what was saved here, and nothing can be saved back.
export const OfflineSupport = () => {
    const offline = useSyncExternalStore(subscribe, () => !navigator.onLine, () => false);

    useEffect(() => {
        if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
        navigator.serviceWorker.register("/sw.js").catch(() => {});
    }, []);

    if (!offline) return null;
    return (
        <div role="status" className="fixed inset-x-0 top-0 z-[60] bg-foreground px-3 py-1 text-center text-xs text-background">
            You&apos;re offline. This is what was saved on this device; changes can&apos;t be saved until you are back online.
        </div>
    );
};
