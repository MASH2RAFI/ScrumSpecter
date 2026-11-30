import { toast } from "sonner";

import { ApiError } from "./api-error";

const TOAST_ID = "server-down";

// For forms (sign-in, sign-up) whose request got a server error or no answer
export const SERVER_DOWN_MESSAGE = "Can't reach the server right now. Try again shortly.";

// Not the browser being offline (src/components/offline-support.tsx says that): the connection works but the server or its
// database does not answer. The saved copy keeps showing; a toast says so until a request goes through again.
export const reportQueryFailure = (error: unknown) => {
    const down = error instanceof TypeError || (error instanceof ApiError && error.status >= 500);
    if (!down || typeof navigator === "undefined" || !navigator.onLine) return;
    toast.warning("Can't reach the server", {
        id: TOAST_ID,
        duration: Infinity,
        description: "Showing what was saved on this device. Changes can't be saved until it is back.",
    });
};

export const reportQuerySuccess = () => { toast.dismiss(TOAST_ID); };
