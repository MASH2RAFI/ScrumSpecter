import { expect, test } from "@playwright/test";

import { createProject, createTask, createWorkspace, getMembers, registerUser, signInBrowser } from "./helpers";

// The service worker (public/sw.js) keeps the pages and code files that were visited, and the app's saved copy of the data
// keeps what was shown: together the app opens with no connection. Signing out deletes the kept pages.
// Production only (the worker is not started in development); Chromium only (offline emulation with a worker).
test.skip(!process.env.E2E_PROD, "the service worker runs only in a production build");

// The kept pages of the app (not the code files and icons, which hold nothing private and are kept again by the next page)
const keptPages = (page: import("@playwright/test").Page) =>
    page.evaluate(async () => {
        const urls: string[] = [];
        for (const key of (await caches.keys()).filter((name) => name.startsWith("scrumspecter-offline-"))) {
            for (const request of await (await caches.open(key)).keys()) {
                const { pathname } = new URL(request.url);
                if (!pathname.startsWith("/_next/static/") && !/\.(png|svg)$/.test(pathname)) urls.push(pathname);
            }
        }
        return urls;
    });

test("the app opens with no connection, showing what was saved; signing out deletes it", async ({ browser, baseURL, browserName }) => {
    test.skip(browserName !== "chromium", "offline emulation with a service worker is dependable only in Chromium");
    test.setTimeout(180_000);
    const user = await registerUser(baseURL!, "Offline Ora");
    const workspace = await createWorkspace(user.api, "Offline WS");
    await createProject(user.api, workspace.$id, "Offline project");

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await signInBrowser(page, user, baseURL!);
    const home = `/workspaces/${workspace.$id}`;
    await page.goto(home, { timeout: 90_000 });
    await expect(page.getByRole("main").getByText("Offline project").first()).toBeVisible({ timeout: 30_000 });

    // The worker starts and takes the page over; one more load so it sees the page and its files, and keeps them
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect(page.getByRole("main").getByText("Offline project").first()).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => page.evaluate(async () => {
        const cache = await caches.open("scrumspecter-offline-v1");
        return Boolean(await cache.match(location.origin + location.pathname));
    })).toBe(true);
    // The saved copy of the data is written a moment after it arrives
    await expect.poll(() => page.evaluate(() => window.localStorage.getItem("scrumspecter-cache") !== null), { timeout: 30_000 }).toBe(true);

    // The server is up but failing (fast 503s): the kept page is shown, not the error
    await context.route(`**${home}`, (route) => route.fulfill({ status: 503, body: "down" }));
    await page.reload();
    await expect(page.getByRole("main").getByText("Offline project").first()).toBeVisible({ timeout: 30_000 });
    await context.unroute(`**${home}`);

    await context.setOffline(true);
    // The worker's own requests are offline too (so the page below can only come from the device)
    const [worker] = context.serviceWorkers();
    expect(await worker.evaluate(() => fetch("/api/health").then(() => "reached", () => "blocked"))).toBe("blocked");
    await page.reload();
    await expect(page.getByRole("main").getByText("Offline project").first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "You're offline" })).toBeVisible();

    // A page never visited says so, instead of the browser's error page
    await page.goto(`${home}/analytics`).catch(() => undefined);
    await expect(page.getByText("You're offline", { exact: false }).first()).toBeVisible();

    // A kept page older than a week is not shown (the saved data it displays is dropped at the same age)
    const old = `${home}/calendar`;
    await page.evaluate(async (path) => {
        const cache = await caches.open("scrumspecter-offline-v1");
        const date = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toUTCString();
        await cache.put(location.origin + path, new Response("<h1>Old kept page</h1>", { headers: { "content-type": "text/html", date } }));
    }, old);
    // It goes at the next page load, even though it is not the page asked for
    await page.goto(home);
    expect(await keptPages(page)).not.toContain(old);
    await page.goto(old).catch(() => undefined);
    await expect(page.getByText("Old kept page")).toHaveCount(0);
    await expect(page.getByText("You're offline", { exact: false }).first()).toBeVisible();

    await context.setOffline(false);
    await page.goto(home, { timeout: 90_000 });
    await expect(page.getByRole("main").getByText("Offline project").first()).toBeVisible({ timeout: 30_000 });
    expect(await keptPages(page)).toContain(home);
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/about$/, { timeout: 30_000 });
    expect(await keptPages(page)).toEqual([]);
    await context.close();
});


test("pages never opened are kept too: Tasks and Routines open with no connection after only Home was visited", async ({ browser, baseURL, browserName }) => {
    test.skip(browserName !== "chromium", "offline emulation with a service worker is dependable only in Chromium");
    test.setTimeout(180_000);
    const user = await registerUser(baseURL!, "Warm Wanda");
    const workspace = await createWorkspace(user.api, "Warm WS");
    const project = await createProject(user.api, workspace.$id, "Warm project");
    const [me] = await getMembers(user.api, workspace.$id);
    expect((await createTask(user.api, { workspaceId: workspace.$id, projectId: project.$id, name: "Warm task", assigneeId: me.$id })).status()).toBe(200);
    const routine = await user.api.post("/api/routines", { data: { workspaceId: workspace.$id, name: "Warm routine", projectId: project.$id, assigneeIds: [me.$id], weekdays: [1, 2, 3, 4, 5, 6, 7] } });
    expect(routine.status(), await routine.text()).toBe(200);

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await signInBrowser(page, user, baseURL!);
    const home = `/workspaces/${workspace.$id}`;
    await page.goto(home, { timeout: 90_000 });
    await expect(page.getByRole("main").getByText("Warm project").first()).toBeVisible({ timeout: 30_000 });
    // The worker takes the page over; the next load asks it to keep the other pages (once the browser is idle)
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect(page.getByRole("main").getByText("Warm project").first()).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => page.evaluate(async (paths) => {
        const cache = await caches.open("scrumspecter-offline-v1");
        return (await Promise.all(paths.map(async (path) => Boolean(await cache.match(location.origin + path))))).every(Boolean);
    }, [`${home}/tasks`, `${home}/routines`, `${home}/requests`, `${home}/analytics`]), { timeout: 60_000 }).toBe(true);
    // The data those two pages start with is saved too, a moment after it arrives
    await expect.poll(() => page.evaluate(() => {
        const saved = window.localStorage.getItem("scrumspecter-cache") ?? "";
        // (Home's own lists hold the task too: wait for the Tasks table's query, its filter counts and the stars)
        return saved.includes("Warm routine") && saved.includes('"scope":"table"') && saved.includes('"facets"') && saved.includes('"stars"');
    }), { timeout: 60_000 }).toBe(true);

    await context.setOffline(true);
    await page.goto(`${home}/tasks`).catch(() => undefined);
    await expect(page.getByRole("main").getByText("Warm task").first()).toBeVisible({ timeout: 30_000 });
    await page.goto(`${home}/routines`).catch(() => undefined);
    await expect(page.getByRole("main").getByText("Warm routine").first()).toBeVisible({ timeout: 30_000 });
    await context.close();
});
