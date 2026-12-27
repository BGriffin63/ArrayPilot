import { expect, test } from "@playwright/test";

test("smoke: setup, open dashboard, request container restart", async ({ page }) => {
  await page.route("**/api/auth/status", (route) => route.fulfill({ json: { enabled: false, authenticated: true } }));
  await page.route("**/api/servers/status", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        configured: true,
        id: "srv-1",
        name: "Primary server",
        baseUrl: "http://tower.local",
        scopes: ["array", "docker", "vms", "info", "vms:create_any", "vms:update_any", "docker:update_any"],
        canWrite: true,
      }),
    });
  });
  await page.route("**/api/servers", async (route) => {
    if (route.request().method() !== "GET") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        activeServerId: "srv-1",
        servers: [{ id: "srv-1", name: "Primary server", baseUrl: "http://tower.local", createdAt: "2026-01-01T00:00:00.000Z" }],
      }),
    });
  });
  await page.route("**/api/settings/app", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ themeMode: "dark", accentColor: "orange" }),
    });
  });
  await page.route("**/api/overview", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        cpuPercent: 18,
        cpuModel: "Intel Core i5",
        memoryPercent: 46,
        memoryUsed: "28 GB",
        memoryTotal: "62 GB",
        parity: { status: "Completed", progress: 100, errors: 0, running: false },
        lastParityCheck: { date: "2026-01-01", duration: "1h", speed: "100 MB/s" },
        ups: { devices: [] },
        accessUrls: [],
        unreadNotifications: { total: 0, info: 0, warning: 0, alert: 0 },
        notifications: [],
      }),
    });
  });
  await page.route("**/api/array", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ devices: [] }),
    });
  });
  await page.route("**/api/shares", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ shares: [] }),
    });
  });
  await page.route("**/api/docker", async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        summary: { running: 1, stopped: 0 },
        containers: [
          {
            id: "apache",
            name: "ApacheGuacamole",
            image: "jasonbean/guacamole",
            network: "bridge",
            endpoint: "0.0.0.0:1111",
            iconUrl: "",
            ports: "1111/tcp",
            stateLabel: "RUNNING",
            autoStart: true,
            createdAt: "2026-01-01",
            status: "running",
          },
        ],
      }),
    });
  });
  await page.route("**/api/docker/**", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });
  await page.route("**/api/vms", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ vms: [] }),
    });
  });
  await page.route("**/api/servers/srv-1/maintenance", (route) => route.fulfill({
    json: { disabledReason: "Full reboot requires a separate ArrayPilot controller.", busy: false, run: null },
  }));
  await page.route("**/api/servers/srv-1/maintenance/startup", (route) => route.fulfill({ json: {
    checks: [{ kind: "Docker", name: "ApacheGuacamole", status: "ready" }], vmStates: [], limitations: [],
  } }));
  await page.route("**/api/servers/srv-1/maintenance/storage", (route) => route.fulfill({ json: {
    state: "STARTED", capacity: { used: "1 TB", total: "4 TB" }, alerts: [],
  } }));

  await page.goto("/");

  // Dashboard visible
  await expect(page.getByRole("heading", { name: "Primary server" })).toBeVisible();
  await page.getByRole("button", { name: "Management", exact: true }).click();
  const management = page.getByRole("dialog", { name: "Management" });
  await expect(management.getByText("Full reboot requires a separate ArrayPilot controller.")).toBeVisible();
  await expect(management.getByRole("button", { name: "Run reboot preflight" })).toHaveCount(0);
  await management.getByRole("button", { name: "Check startup" }).click();
  await expect(management.getByText("Docker · ApacheGuacamole")).toBeVisible();
  await management.getByRole("button", { name: "Check storage" }).click();
  await expect(management.getByText("STARTED · 1 TB used of 4 TB")).toBeVisible();
  await management.getByRole("button", { name: "Close management" }).click();
  await page.getByRole("button", { name: /docker/i }).first().click();
  await expect(page.getByText("Docker Overview")).toBeVisible();

  // Trigger restart action with confirmation
  await page.getByRole("button", { name: /Open info for ApacheGuacamole/i }).click();
  await page.getByRole("button", { name: "Restart" }).first().click();
  await expect(page.getByRole("dialog", { name: "Confirm action" })).toBeVisible();
  const restarted = page.waitForResponse((response) => response.url().endsWith("/api/docker/apache/restart") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  expect((await restarted).status()).toBe(200);
});
