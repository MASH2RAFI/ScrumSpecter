import "server-only";

import { and, isNull, lt, or } from "drizzle-orm";

import { db } from "@/lib/db";
import { emailVerifications, loginAttempts, notifications, passwordResets, routineSkips, sessions } from "@/lib/db/schema";

const DAY = 24 * 60 * 60_000;

// Counts only (rowCount): a night can delete tens of thousands of rows, and their ids are not needed.
// Rows that stopped mattering, removed by the daily cron so these tables don't grow for ever
// (the sign-in lockout and rate limits add a row per address tried, whoever tries it).
// Reminders are looked up only 15 minutes back, so old notifications can go safely.
export const deleteStaleRows = async () => {
    const now = new Date();
    const ago = (days: number) => new Date(now.getTime() - days * DAY);

    const [expiredSessions, counters, oldNotifications, resets, verifications, oldSkips] = await Promise.all([
        db.delete(sessions).where(lt(sessions.expiresAt, now)),
        db.delete(loginAttempts)
            .where(and(lt(loginAttempts.windowStart, ago(1)), or(isNull(loginAttempts.lockedUntil), lt(loginAttempts.lockedUntil, now)))),
        db.delete(notifications).where(lt(notifications.createdAt, ago(90))),
        db.delete(passwordResets).where(lt(passwordResets.expiresAt, ago(7))),
        db.delete(emailVerifications).where(lt(emailVerifications.expiresAt, ago(7))),
        // The generator never looks back, so a skipped day in the past has nothing left to stop
        db.delete(routineSkips).where(lt(routineSkips.date, ago(2).toISOString().slice(0, 10))),
    ]);

    return {
        sessions: expiredSessions.rowCount,
        loginAttempts: counters.rowCount,
        notifications: oldNotifications.rowCount,
        passwordResets: resets.rowCount,
        emailVerifications: verifications.rowCount,
        routineSkips: oldSkips.rowCount,
    };
};
