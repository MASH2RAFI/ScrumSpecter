import "server-only";

import { and, count, eq, gte, inArray, isNotNull, isNull, lt, max, or, sql, type SQL } from "drizzle-orm";

import { db, type Tx } from "@/lib/db";
import { projects, routines, routineSkips, tasks, workspaces } from "@/lib/db/schema";
import { getHolidays } from "@/lib/holidays";
import { TaskStatus } from "@/features/tasks/types";
import { isValidTimeZone, zonedTimeToUtc } from "@/lib/time-zone";
import { VOLUME_CAPS } from "@/lib/volume-caps";

type RoutineTime = { startTime: string | null; timeZone: string | null; durationMinutes: number | null };

// The routine's time on a routine day (dueDate is that day at 12:00 UTC); null for all-day routines
export const routineStartAt = ({ startTime, timeZone }: RoutineTime, dueDate: Date) =>
    startTime
        ? zonedTimeToUtc(dueDate.getUTCFullYear(), dueDate.getUTCMonth() + 1, dueDate.getUTCDate(), startTime, timeZone && isValidTimeZone(timeZone) ? timeZone : "UTC")
        : null;

// Used when a project has no sprint end date
export const ROUTINE_HORIZON_DAYS = 7;
// Personal routines (no project, so no sprint): always this many days ahead, rolling
export const PERSONAL_HORIZON_DAYS = 14;
// Safety cap for very long sprints
const MAX_HORIZON_DAYS = 366;

const DAY_MS = 86_400_000;

const INSERT_CHUNK_ROWS = 1000;

const startOfUtcDay = (date: Date) => Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());

// Routine due dates are noon UTC, so their UTC date is the calendar day
const isoDate = (date: Date) => date.toISOString().slice(0, 10);

// Days from today through the sprint's last day (inclusive); 0 once the sprint has ended
export const daysUntilSprintEnd = (sprintEnd: string | null | undefined, from = new Date()) => {
    const match = sprintEnd?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) {
        return ROUTINE_HORIZON_DAYS;
    }
    const end = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const days = Math.round((end - startOfUtcDay(from)) / DAY_MS) + 1;
    return Math.min(Math.max(days, 0), MAX_HORIZON_DAYS);
};

// Due at 12:00 UTC, so the calendar date reads the same from UTC-11 to UTC+11
export const routineDueDates = (weekdays: number[], from = new Date(), days = ROUTINE_HORIZON_DAYS) => {
    const today = startOfUtcDay(from);
    const wanted = new Set(weekdays);

    return Array.from({ length: days }, (_, i) => new Date(today + i * DAY_MS + DAY_MS / 2))
        // getUTCDay: 0 = Sunday; routines store ISO weekdays (7 = Sunday)
        .filter((date) => wanted.has(date.getUTCDay() || 7));
};

// A routine task due at exactly 12:00 UTC is one the generator made, for the day of that date. Anything else was moved by a person.
const isGenerated = (dueDate: Date | null) =>
    dueDate !== null && dueDate.getUTCHours() === 12 && dueDate.getUTCMinutes() === 0 && dueDate.getUTCSeconds() === 0 && dueDate.getUTCMilliseconds() === 0;

type RoutineTaskDay = { routineId: string | null; dueDate: Date | null };

// The generator only knows a day is covered by finding a task due at that exact time, so a routine task someone deletes or
// moves away would be made again at the next run. Recording its day stops that. Only for tasks the generator made.
export const skipRoutineDays = async (tasksGone: RoutineTaskDay[], executor: typeof db | Tx = db) => {
    const values = tasksGone
        .filter((task): task is { routineId: string; dueDate: Date } => Boolean(task.routineId) && isGenerated(task.dueDate))
        .map((task) => ({ routineId: task.routineId, date: isoDate(task.dueDate) }));
    if (values.length) await executor.insert(routineSkips).values(values).onConflictDoNothing();
};

// Undo of a delete: those days are covered again
export const unskipRoutineDays = async (tasksBack: RoutineTaskDay[], executor: typeof db | Tx = db) => {
    const days = tasksBack
        .filter((task): task is { routineId: string; dueDate: Date } => Boolean(task.routineId) && isGenerated(task.dueDate))
        .map((task) => and(eq(routineSkips.routineId, task.routineId), eq(routineSkips.date, isoDate(task.dueDate))));
    if (days.length) await executor.delete(routineSkips).where(or(...days));
};

// Creates any missing tasks for active routines through the end of each project's current
// sprint (a week ahead when the project has no sprint end; two weeks, rolling, for personal routines). Safe to run repeatedly:
// the (routine_id, due_date) unique index turns repeats into no-ops.
export const generateRoutineTasks = async (filter?: SQL) => {
    const active = await db
        .select({ routine: routines, sprintEnd: projects.currentSprintEndDate, holidayCountry: workspaces.holidayCountry })
        .from(routines)
        .leftJoin(projects, eq(projects.id, routines.projectId))
        .innerJoin(workspaces, eq(workspaces.id, routines.workspaceId))
        .where(and(eq(routines.active, true), filter))
        .then((rows) => rows.map(({ routine, sprintEnd, holidayCountry }) => ({ ...routine, sprintEnd, holidayCountry })));

    if (active.length === 0) {
        return 0;
    }

    // No routine tasks on public holidays or the workspace's own days off
    const now = new Date();
    const horizon = new Date(startOfUtcDay(now) + MAX_HORIZON_DAYS * DAY_MS);
    const holidayDates = new Map<string, Set<string>>();
    await Promise.all(Array.from(new Map(active.map((r) => [r.workspaceId, r.holidayCountry])).entries()).map(
        async ([workspaceId, holidayCountry]) => {
            const holidays = await getHolidays({ id: workspaceId, holidayCountry }, isoDate(now), isoDate(horizon));
            holidayDates.set(workspaceId, new Set(holidays.map((holiday) => holiday.date)));
        }
    ));

    // Kanban positions continue per project; personal tasks count per workspace
    const positionKey = (projectId: string | null, workspaceId: string) => projectId ?? `personal:${workspaceId}`;
    const projectIds = Array.from(new Set(active.flatMap((routine) => routine.projectId ? [routine.projectId] : [])));
    const personalWorkspaceIds = Array.from(new Set(active.filter((routine) => !routine.projectId).map((routine) => routine.workspaceId)));
    const positions = await db
        .select({ projectId: tasks.projectId, workspaceId: tasks.workspaceId, position: max(tasks.position) })
        .from(tasks)
        .where(and(
            eq(tasks.status, TaskStatus.TODO),
            or(
                projectIds.length ? inArray(tasks.projectId, projectIds) : undefined,
                personalWorkspaceIds.length ? and(isNull(tasks.projectId), inArray(tasks.workspaceId, personalWorkspaceIds)) : undefined,
            ),
        ))
        .groupBy(tasks.projectId, tasks.workspaceId);
    const nextPosition = new Map(positions.map((row) => [positionKey(row.projectId, row.workspaceId), (row.position ?? 0) + 1000]));

    // Days someone deleted or moved away (only today onwards matters: the generator never looks back)
    const skipped = new Set((await db.select().from(routineSkips)
        .where(and(gte(routineSkips.date, isoDate(now)), inArray(routineSkips.routineId, active.map((routine) => routine.id)))))
        .map((skip) => `${skip.routineId}:${skip.date}`));

    const rows = active.flatMap((routine) =>
        routineDueDates(routine.weekdays, now, routine.projectId ? daysUntilSprintEnd(routine.sprintEnd, now) : PERSONAL_HORIZON_DAYS)
            .filter((dueDate) => !holidayDates.get(routine.workspaceId)?.has(isoDate(dueDate)))
            .filter((dueDate) => !skipped.has(`${routine.id}:${isoDate(dueDate)}`))
            .map((dueDate) => {
            const key = positionKey(routine.projectId, routine.workspaceId);
            const position = nextPosition.get(key) ?? 1000;
            nextPosition.set(key, position + 1000);
            return {
                name: routine.name,
                description: routine.description,
                status: TaskStatus.TODO,
                workspaceId: routine.workspaceId,
                projectId: routine.projectId,
                assigneeIds: routine.assigneeIds,
                storyPoints: routine.storyPoints,
                position,
                dueDate,
                startAt: routineStartAt(routine, dueDate),
                durationMinutes: routine.startTime ? routine.durationMinutes : null,
                routineId: routine.id,
            };
        })
    );

    // A workspace at its task cap gets no more: 100 daily routines over a year-long sprint would
    // otherwise pass it (and the Pi's disk guard) on their own
    const workspaceIds = Array.from(new Set(rows.map((row) => row.workspaceId)));
    const used = new Map((workspaceIds.length
        ? await db.select({ workspaceId: tasks.workspaceId, value: count() }).from(tasks)
            .where(inArray(tasks.workspaceId, workspaceIds)).groupBy(tasks.workspaceId)
        : []).map((row) => [row.workspaceId, row.value]));

    // Postgres allows 65,535 bind parameters per statement; 13 columns x 1,000 rows stays well under it
    let createdCount = 0;
    for (const workspaceId of workspaceIds) {
        const mine = rows.filter((row) => row.workspaceId === workspaceId);
        let room = VOLUME_CAPS.tasks - (used.get(workspaceId) ?? 0);
        // shortcut: checked between chunks, so a run can pass the cap by up to one chunk (1,000 rows)
        for (let i = 0; i < mine.length && room > 0; i += INSERT_CHUNK_ROWS) {
            const created = await db
                .insert(tasks)
                .values(mine.slice(i, i + INSERT_CHUNK_ROWS))
                .onConflictDoNothing({ target: [tasks.routineId, tasks.dueDate] })
                .returning({ id: tasks.id });
            createdCount += created.length;
            room -= created.length;
        }
    }

    return createdCount;
};

// After a routine's time changes, move its upcoming not-started tasks to the new time
export const retimeUpcomingRoutineTasks = async (routineId: string, time: RoutineTime) => {
    const now = new Date();
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12));
    const upcoming = await db
        .select({ id: tasks.id, dueDate: tasks.dueDate })
        .from(tasks)
        .where(and(eq(tasks.routineId, routineId), eq(tasks.status, TaskStatus.TODO), gte(tasks.dueDate, today)));

    if (upcoming.length === 0) {
        return;
    }

    // One statement, not one UPDATE per task (a daily routine over a year-long sprint is ~360 rows)
    const rows = sql.join(upcoming.map((task) =>
        sql`(${task.id}::text, ${task.dueDate ? routineStartAt(time, task.dueDate) : null}::timestamptz)`
    ), sql`, `);
    await db.execute(sql`
        update ${tasks} set start_at = v.start_at, duration_minutes = ${time.startTime ? time.durationMinutes : null}::integer, updated_at = now()
        from (values ${rows}) as v(id, start_at)
        where ${tasks.id} = v.id`);
};

// After a routine's weekdays change, its upcoming not-started tasks on a day it no longer runs on are removed (the
// ones it already made stay otherwise: they would sit on the board on days nobody asked for, up to the sprint's end).
// Work that has started is kept, like everywhere else here. `weekdays` are ISO numbers 1-7, so safe to write out.
export const removeUpcomingOnOtherDays = async (routineId: string, weekdays: number[]) => {
    const now = new Date();
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12));
    const days = sql.raw(`array[${weekdays.map(Number).join(",")}]::int[]`);
    await db.delete(tasks).where(and(
        eq(tasks.routineId, routineId),
        eq(tasks.status, TaskStatus.TODO),
        gte(tasks.dueDate, today),
        sql`extract(isodow from ${tasks.dueDate} at time zone 'UTC')::int <> all(${days})`,
    ));
};

// A new day off removes the routine tasks already generated for it, unless work has started
export const removeRoutineTasksOn = async (workspaceId: string, date: string) => {
    const start = new Date(`${date}T00:00:00.000Z`);
    await db.delete(tasks).where(and(
        eq(tasks.workspaceId, workspaceId),
        isNotNull(tasks.routineId),
        eq(tasks.status, TaskStatus.TODO),
        gte(tasks.dueDate, start),
        lt(tasks.dueDate, new Date(start.getTime() + DAY_MS)),
    ));
};
