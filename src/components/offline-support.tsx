"use client";

import { useEffect } from "react";
import { toast } from "sonner";

const TOAST_ID = "offline";

// Starts the service worker that keeps the app on this device (public/sw.js; production only, where files don't change under it),
// and says so in a toast while there is no connection: what is shown is what was saved here, and nothing can be saved back.
export const OfflineSupport = () => {
    useEffect(() => {
        if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
        navigator.serviceWorker.register("/sw.js").catch(() => {});
    }, []);

    useEffect(() => {
        const goOffline = () => toast.warning("You're offline", {
            id: TOAST_ID,
            duration: Infinity,
            description: "This is what was saved on this device. Changes can't be saved until you are back online.",
        });
        const goOnline = () => {
            toast.dismiss(TOAST_ID);
            toast.success("Back online");
        };
        if (!navigator.onLine) goOffline();
        window.addEventListener("offline", goOffline);
        window.addEventListener("online", goOnline);
        return () => {
            window.removeEventListener("offline", goOffline);
            window.removeEventListener("online", goOnline);
            toast.dismiss(TOAST_ID);
        };
    }, []);

    return null;
};
