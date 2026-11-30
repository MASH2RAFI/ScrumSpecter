import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { getUserFromToken } from "@/lib/auth";
import { AUTH_COOKIE } from "./constants";

// Throws when the database can't be reached, so callers can tell "signed out" from "can't tell"
const lookUpCurrent = async () => {
    const session = (await cookies()).get(AUTH_COOKIE);

    if (!session?.value) {
        return null;
    }

    return (await getUserFromToken(session.value))?.user ?? null;
};

export const getCurrent = async () => {
    try {
        return await lookUpCurrent();
    } catch {
        return null;
    }
};

// For signed-in pages. Signed out goes to sign-in; a database that is down does not: the page still opens, and
// the app shows the data saved on this device instead of bouncing a signed-in person out
export const redirectIfSignedOut = async () => {
    let user;
    try {
        user = await lookUpCurrent();
    } catch {
        return;
    }
    if (!user) redirect("/sign-in");
};
