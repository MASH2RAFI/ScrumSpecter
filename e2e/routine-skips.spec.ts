import { expect, test } from "@playwright/test";

import { createProject, createWorkspace, CRON_SECRET, getMembers, registerUser, sql } from "./helpers";

// A routine's tasks are made up to the sprint's end, and the generator knows a day is covered only by finding a task due
// at that exact time. A routine task someone deletes or moves away used to come back at the next run (the nightly cron, or
// any edit of the routine). Now its day is remembered; undo makes the day count again.
test("a routine task that is deleted or moved is not made again; undo, and only undo, covers the day again", async ({ baseURL }) => {
    test.setTimeout(120_000);
    const admin = await registerUser(baseURL!, "Skip Sky");
    const workspace = await createWorkspace(admin.api, "Skip WS");
    const project = await createProject(admin.api, workspace.$id, "Skip project", 14);
    const [me] = await getMembers(admin.api, workspace.$id);
    const made = await admin.api.post("/api/routines", {
        data: { workspaceId: workspace.$id, name: "Daily", projectId: project.$id, assigneeIds: [me.$id], weekdays: [1, 2, 3, 4, 5, 6, 7] },
    });
    const routineId = (await made.json()).data.$id as string;

    type Row = { id: string; due_date: Date; name: string; position: number };
    const upcoming = await sql<Row>("select id, due_date, name, position from tasks where routine_id = $1 and due_date > now() order by due_date limit 8", [routineId]);
    expect(upcoming.length).toBeGreaterThanOrEqual(6);
    const [, deleted, moved, bulkRemoved, undone] = upcoming;

    const runCron = async () => expect((await admin.api.get("/api/cron/routines", { headers: { authorization: `Bearer ${CRON_SECRET}` } })).status()).toBe(200);
    const onDay = async (due: Date) => Number((await sql<{ n: string }>("select count(*) as n from tasks where routine_id = $1 and due_date = $2", [routineId, due]))[0].n);
    const skipRows = async (due: Date) => Number((await sql<{ n: string }>("select count(*) as n from routine_skips where routine_id = $1 and date = ($2::timestamptz at time zone 'UTC')::date", [routineId, due]))[0].n);

    // Deleted: stays gone after the next run
    expect((await admin.api.delete(`/api/tasks/${deleted.id}`)).status()).toBe(200);
    await runCron();
    expect(await onDay(deleted.due_date)).toBe(0);

    // Moved to another day: the day it left is not made again, and the moved task is still there
    const later = new Date(moved.due_date.getTime() + 36 * 3_600_000);
    expect((await admin.api.patch(`/api/tasks/${moved.id}`, { data: { dueDate: later.toISOString() } })).status()).toBe(200);
    await runCron();
    expect(await onDay(moved.due_date)).toBe(0);
    expect(await onDay(later)).toBe(1);

    // Removed by a bulk script
    const run = await admin.api.post(`/api/workspaces/${workspace.$id}/bulk`, { data: { script: `task remove id:${bulkRemoved.id}`, apply: true } });
    expect((await run.json()).data.applied, await run.text()).toBe(true);
    await runCron();
    expect(await onDay(bulkRemoved.due_date)).toBe(0);

    // Deleted, then undone: the day counts again, and a run doesn't double it
    expect((await admin.api.delete(`/api/tasks/${undone.id}`)).status()).toBe(200);
    expect(await skipRows(undone.due_date)).toBe(1);
    const back = await admin.api.post("/api/tasks/restore", { data: { tasks: [{
        $id: undone.id, name: undone.name, status: "TODO", workspaceId: workspace.$id, projectId: project.$id, assigneeIds: [me.$id],
        position: undone.position, dueDate: undone.due_date.toISOString(), routineId,
    }] } });
    expect((await back.json()).data.restored, await back.text()).toBe(1);
    expect(await skipRows(undone.due_date)).toBe(0);
    await runCron();
    expect(await onDay(undone.due_date)).toBe(1);

    // Everything else is as it was: the days nobody touched are still covered, once each
    expect(await onDay(upcoming[0].due_date)).toBe(1);
    expect(await onDay(upcoming[5].due_date)).toBe(1);
    expect(await skipRows(deleted.due_date)).toBe(1);
    expect(await skipRows(moved.due_date)).toBe(1);
    expect(await skipRows(bulkRemoved.due_date)).toBe(1);
});

// A script's task updates are written together (one query per kind of change, not one per line): each task still ends up
// with exactly its own change, a line naming the same task twice is applied in order, and a routine task moved to another
// day by a script is remembered like one moved by hand.
test("a bulk script with many task updates: each task gets its own change, in order, and a moved routine task's day is not made again", async ({ baseURL }) => {
    test.setTimeout(120_000);
    const admin = await registerUser(baseURL!, "Many Mia");
    const workspace = await createWorkspace(admin.api, "Many WS");
    const project = await createProject(admin.api, workspace.$id, "Many project", 14);
    const [me] = await getMembers(admin.api, workspace.$id);
    const routineId = (await (await admin.api.post("/api/routines", {
        data: { workspaceId: workspace.$id, name: "Daily", projectId: project.$id, assigneeIds: [me.$id], weekdays: [1, 2, 3, 4, 5, 6, 7] },
    })).json()).data.$id as string;
    const [first] = await sql<{ id: string; due_date: Date }>("select id, due_date from tasks where routine_id = $1 and due_date > now() order by due_date limit 1", [routineId]);

    const names = Array.from({ length: 40 }, (_, i) => `Many ${i}`);
    for (const name of names) {
        expect((await admin.api.post("/api/tasks", { data: { name, workspaceId: workspace.$id, projectId: project.$id, assigneeIds: [me.$id], status: "TODO" } })).status()).toBe(200);
    }
    const ids = new Map((await sql<{ id: string; name: string }>("select id, name from tasks where workspace_id = $1 and name like 'Many %'", [workspace.$id])).map((row) => [row.name, row.id]));
    const run = async (script: string) => {
        const response = await admin.api.post(`/api/workspaces/${workspace.$id}/bulk`, { data: { script, apply: true } });
        const body = (await response.json()).data;
        expect(body.applied, JSON.stringify(body)).toBe(true);
    };
    const row = async (name: string) => (await sql<{ status: string; story_points: number | null }>("select status, story_points from tasks where id = $1", [ids.get(name)!]))[0];

    // Two kinds of change over 40 tasks, and the routine task moved a day later
    const moved = new Date(first.due_date.getTime() + 36 * 3_600_000).toISOString().slice(0, 10);
    await run([
        ...names.map((name, i) => `task update id:${ids.get(name)} ${i % 2 ? "status:done points:3" : "status:in_progress points:5"}`),
        `task update id:${first.id} due:${moved}`,
    ].join("\n"));
    for (const [i, name] of names.entries()) expect(await row(name), name).toEqual(i % 2 ? { status: "DONE", story_points: 3 } : { status: "IN_PROGRESS", story_points: 5 });

    // The same task twice: the later line wins
    await run(`task update id:${ids.get("Many 0")} points:8\ntask update id:${ids.get("Many 0")} points:13\ntask update id:${ids.get("Many 0")} points:8\ntask update id:${ids.get("Many 1")} points:2`);
    expect((await row("Many 0")).story_points).toBe(8);
    expect((await row("Many 1")).story_points).toBe(2);

    // The day the routine task left stays empty after the next run
    expect((await admin.api.get("/api/cron/routines", { headers: { authorization: `Bearer ${CRON_SECRET}` } })).status()).toBe(200);
    const left = await sql<{ n: string }>("select count(*) as n from tasks where routine_id = $1 and due_date = $2", [routineId, first.due_date]);
    expect(Number(left[0].n)).toBe(0);
});

// The generator reads only the skipped days of the routines it is making tasks for (an edit of one workspace's routine
// must not read, or be confused by, the days another workspace's people deleted).
test("skipped days stay with their own routine: editing one workspace's routine changes nothing in another's", async ({ baseURL }) => {
    test.setTimeout(120_000);
    const admin = await registerUser(baseURL!, "Two Tess");
    const setup = async (label: string) => {
        const workspace = await createWorkspace(admin.api, `${label} WS`);
        const project = await createProject(admin.api, workspace.$id, `${label} project`, 14);
        const [me] = await getMembers(admin.api, workspace.$id);
        const made = await admin.api.post("/api/routines", {
            data: { workspaceId: workspace.$id, name: `${label} daily`, projectId: project.$id, assigneeIds: [me.$id], weekdays: [1, 2, 3, 4, 5, 6, 7] },
        });
        const routineId = (await made.json()).data.$id as string;
        const rows = await sql<{ id: string; due_date: Date }>("select id, due_date from tasks where routine_id = $1 and due_date > now() order by due_date limit 4", [routineId]);
        return { workspace, routineId, rows };
    };
    const [one, two] = [await setup("One"), await setup("Two")];
    const onDay = async (routineId: string, due: Date) => Number((await sql<{ n: string }>("select count(*) as n from tasks where routine_id = $1 and due_date = $2", [routineId, due]))[0].n);

    // Each deletes a different day of its own routine
    expect((await admin.api.delete(`/api/tasks/${one.rows[1].id}`)).status()).toBe(200);
    expect((await admin.api.delete(`/api/tasks/${two.rows[2].id}`)).status()).toBe(200);

    // Editing routine Two runs the generator for Two only
    const edit = await admin.api.patch(`/api/routines/${two.routineId}`, { data: { description: "edited" } });
    expect(edit.status(), await edit.text()).toBe(200);
    expect((await admin.api.get("/api/cron/routines", { headers: { authorization: `Bearer ${CRON_SECRET}` } })).status()).toBe(200);

    expect(await onDay(one.routineId, one.rows[1].due_date)).toBe(0);
    expect(await onDay(two.routineId, two.rows[2].due_date)).toBe(0);
    // Every other day of both is still covered, once
    for (const [mine, theirs] of [[one, two], [two, one]] as const) {
        for (const row of mine.rows.filter((_, i) => i !== (mine === one ? 1 : 2))) expect(await onDay(mine.routineId, row.due_date)).toBe(1);
        expect(theirs.routineId).not.toBe(mine.routineId);
    }
});
