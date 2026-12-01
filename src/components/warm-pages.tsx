"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { usePreferences } from "@/features/auth/hooks/use-preferences";
import { routinesKey, fetchRoutines } from "@/features/routines/api/use-get-routines";
import { fetchStarIds } from "@/features/stars/api/use-stars";
import { fetchTaskFacets, fetchTasks, listQuery, taskFacetsKey, taskListKey } from "@/features/tasks/api/use-get-tasks";
import { tasksTableParams } from "@/features/workspaces/page-requests";
import { useWorkspaceId } from "@/features/workspaces/hooks/use-workspace-id";
import { lowData } from "@/lib/low-data";

// The sidebar pages besides Home (which is the one opened)
// How long after a workspace opens before anything is loaded for the other pages
const START_AFTER_MS = 10_000;

const PAGES = ["/tasks", "/routines", "/requests", "/analytics"];

// A page never opened on this device can't show with the server down: it has no saved copy of its files or its data.
// Once a workspace is open and the browser is idle, this has the service worker keep those pages (public/sw.js) and loads the
// data the Tasks and Routines pages start with, so they open from the device too. What is already saved is not asked again.
// Analytics and the other views of Tasks (Kanban, Calendar) still need a visit first.
export const WarmPages = () => {
    const workspaceId = useWorkspaceId();
    const queryClient = useQueryClient();
    const preferences = usePreferences();

    useEffect(() => {
        if (process.env.NODE_ENV !== "production" || !workspaceId || !("serviceWorker" in navigator) || !navigator.onLine || lowData()) return;
        // Once per workspace in this browser session
        const done = `scrumspecter-warmed:${workspaceId}`;
        try {
            if (window.sessionStorage.getItem(done)) return;
        } catch {
            // No session storage: warmed on every open, which the worker's own check keeps cheap
        }

        let cancelled = false;
        const run = async () => {
            // Errors are fine: the page asks for its data itself when it is opened
            const prefetch = (options: Parameters<typeof queryClient.prefetchQuery>[0]) => queryClient.prefetchQuery(options).catch(() => {});
            const loads = [prefetch({ queryKey: routinesKey(workspaceId), queryFn: () => fetchRoutines(workspaceId) })];
            if (preferences.defaultTaskView === "table") {
                const { base, list } = tasksTableParams(workspaceId, preferences);
                const facets = { ...base, scope: list.scope, weekFrom: list.weekFrom, weekTo: list.weekTo };
                loads.push(
                    prefetch({ queryKey: taskListKey(list), queryFn: () => fetchTasks(listQuery(list)) }),
                    prefetch({ queryKey: taskFacetsKey(facets), queryFn: () => fetchTaskFacets(listQuery({ ...facets, limit: undefined, offset: undefined, sortBy: undefined, sortDir: undefined })) }),
                    prefetch({ queryKey: ["stars", workspaceId], queryFn: () => fetchStarIds(workspaceId) }),
                );
            }
            await Promise.all(loads);

            // The pages go to the worker after the data: saving four pages at once makes the server busy, and the page's own
            // requests (this data first) would wait behind them
            const ready = await navigator.serviceWorker.ready;
            if (cancelled) return;
            ready.active?.postMessage({ type: "warm", paths: PAGES.map((page) => `/workspaces/${workspaceId}${page}`) });
            // Only now: a page left half way through (a reload, a click away) tries again at the next open
            try { window.sessionStorage.setItem(done, "1"); } catch { /* see above */ }
        };
        const start = () => void run().catch(() => {});
        // Not at once: what the person does first on the page (and the page's own requests) come first
        let idle: number | undefined;
        const timer = setTimeout(() => {
            if ("requestIdleCallback" in window) idle = window.requestIdleCallback(start, { timeout: 5000 });
            else start();
        }, START_AFTER_MS);
        return () => {
            cancelled = true;
            clearTimeout(timer);
            if (idle !== undefined) window.cancelIdleCallback(idle);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once per workspace; later preference changes don't need another pass
    }, [workspaceId]);

    return null;
};
