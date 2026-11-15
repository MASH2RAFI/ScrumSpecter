import "server-only";

import { and, eq, inArray, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { members, projects, tasks } from "@/lib/db/schema";

type Refs = { projectId?: string | null; assigneeIds?: string[] };

// Projects and assignees of any number of tasks (or routines) must belong to their workspace. Two queries however many
// there are: a restore of 200 tasks is one request, and every query is a round trip to the database.
export const findForeignReferences = async (workspaceId: string, items: Refs[]) => {
    const projectIds = Array.from(new Set(items.map((item) => item.projectId).filter((id): id is string => Boolean(id))));
    if (projectIds.length) {
        const found = await db.select({ id: projects.id }).from(projects)
            .where(and(eq(projects.workspaceId, workspaceId), inArray(projects.id, projectIds)));
        if (found.length !== projectIds.length) {
            return "Project not found in the workspace";
        }
    }

    const ids = Array.from(new Set(items.flatMap((item) => item.assigneeIds ?? [])));
    if (ids.length) {
        const found = await db.select({ id: members.id }).from(members)
            .where(and(eq(members.workspaceId, workspaceId), inArray(members.id, ids)));
        if (found.length !== ids.length) {
            return "Assignee not found in the workspace";
        }
    }

    return null;
};

export const findForeignReference = (workspaceId: string, item: Refs) => findForeignReferences(workspaceId, [item]);

// Tasks sharing a Kanban ordering with a new one: its project, or (personal tasks) its workspace's project-less ones
export const sameProjectTasks = (workspaceId: string, projectId: string | null | undefined) =>
    projectId ? eq(tasks.projectId, projectId) : and(isNull(tasks.projectId), eq(tasks.workspaceId, workspaceId));
