// The pages and code files kept on this device by public/sw.js, so the app opens with no connection. They belong to whoever
// was signed in: deleted together with the saved data (clearPersistedCache in query-cache.ts) whenever that goes.
const PREFIX = "scrumspecter-offline-";

export const forgetOfflineCopy = async () => {
    try {
        for (const key of await caches.keys()) {
            if (key.startsWith(PREFIX)) await caches.delete(key);
        }
    } catch {
        // No Cache Storage (private mode, blocked, an old browser): nothing was kept
    }
};
