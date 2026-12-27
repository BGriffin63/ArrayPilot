import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createSimulator } from "./server.mjs";

test("authenticated maintenance diagnostics through the real BFF and simulated Unraid", { timeout: 30_000 }, async () => {
  const { server } = createSimulator();
  const dir = await mkdtemp(path.join(tmpdir(), "arraypilot-maintenance-test-"));
  let processHandle;
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const simulatorUrl = `http://127.0.0.1:${server.address().port}`;
    const entry = fileURLToPath(new URL("../../backend/dist/index.js", import.meta.url));
    processHandle = spawn(process.execPath, [entry], { cwd: dir, env: {
      ...process.env, NODE_ENV: "production", ARRAYPILOT_ADMIN_PASSWORD: "simulator-test-password-only",
      ARRAYPILOT_BIND_HOST: "127.0.0.1", UNRAID_BFF_PORT: "0", ARRAYPILOT_REBOOT_CONFIG: "",
      UNRAID_BFF_ENCRYPTION_KEY: "test-only-key-do-not-use-outside-simulation",
    } });
    const port = await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error("Test backend did not start.")), 8000);
      let output = "";
      processHandle.stdout.on("data", (data) => {
        output += data.toString();
        const match = /listening on 127\.0\.0\.1:(\d+)/.exec(output);
        if (match) { clearTimeout(deadline); resolve(match[1]); }
      });
      processHandle.once("error", (error) => { clearTimeout(deadline); reject(error); });
      processHandle.once("exit", (code) => { clearTimeout(deadline); reject(new Error(`Test backend exited with ${code}.`)); });
    });
    const base = `http://127.0.0.1:${port}/api`;
    const boot = await fetch(`${base}/auth/status`);
    const csrfCookie = boot.headers.get("set-cookie").split(";")[0];
    const csrf = csrfCookie.split("=")[1];
    const login = await fetch(`${base}/auth/login`, { method: "POST", headers: {
      "content-type": "application/json", cookie: csrfCookie, "x-csrf-token": csrf,
    }, body: JSON.stringify({ password: "simulator-test-password-only" }) });
    assert.equal(login.status, 200);
    const cookie = `${csrfCookie}; ${login.headers.get("set-cookie").split(";")[0]}`;
    const headers = { cookie, "content-type": "application/json", "x-csrf-token": csrf };
    const created = await fetch(`${base}/servers`, { method: "POST", headers, body: JSON.stringify({
      name: "Simulator", baseUrl: simulatorUrl, apiKey: "simulated-api-key", trustSelfSigned: false,
      requestedScopes: ["read_any"],
    }) });
    assert.equal(created.status, 201);
    const { serverId } = await created.json();
    const url = `${base}/servers/${serverId}/maintenance`;
    assert.equal((await fetch(url)).status, 401);
    const configuration = await (await fetch(url, { headers })).json();
    assert.match(configuration.disabledReason, /separate ArrayPilot controller/);
    const storage = await (await fetch(`${url}/storage`, { headers })).json();
    assert.equal(storage.state, "STARTED");
    assert.equal(storage.alerts.length, 0);
    const startup = await (await fetch(`${url}/startup`, { headers })).json();
    assert.deepEqual(startup.checks.map(({ kind, status }) => ({ kind, status })), [{ kind: "Docker", status: "ready" }]);
    assert.equal(startup.vmStates.length, 2);
    assert.equal((await fetch(`${url}/preflight`, { method: "POST", headers: { cookie } })).status, 403);
    assert.equal((await fetch(`${url}/preflight`, { method: "POST", headers })).status, 422);

    const runDir = path.join(dir, "data", "maintenance");
    await mkdir(runDir, { recursive: true });
    const checkpoint = path.join(runDir, `${createHash("sha256").update(serverId).digest("hex")}.json`);
    const at = new Date().toISOString();
    await writeFile(checkpoint, JSON.stringify({ id: "interrupted-simulated-run", serverId, phase: "rebooting", startedAt: at, updatedAt: at, events: [], checks: [] }));
    const recovered = await (await fetch(url, { headers })).json();
    assert.equal(recovered.run.phase, "attention");
    assert.match(recovered.run.events.at(-1).message, /No command was replayed/);
    assert.equal((await (await fetch(`${url}/storage`, { headers })).json()).state, "STARTED");
  } finally {
    if (processHandle?.pid && processHandle.exitCode === null && processHandle.signalCode === null) {
      const stopped = once(processHandle, "exit");
      processHandle.kill();
      await stopped;
    }
    await new Promise((resolve) => server.close(resolve));
    if (path.dirname(path.resolve(dir)) === path.resolve(tmpdir()) && path.basename(dir).startsWith("arraypilot-maintenance-test-")) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});
