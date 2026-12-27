import assert from "node:assert/strict";
import { test } from "node:test";
import type { HostStatus } from "./maintenanceTransport.js";
import { runFullReboot, type RebootRun, type RebootTarget, type WorkflowClock } from "./rebootWorkflow.js";

function setup(options: { autoStart?: boolean; noReboot?: boolean; noStop?: boolean; missing?: boolean; readOnly?: boolean; degraded?: boolean; lostReply?: boolean } = {}) {
  let time = 0;
  const clock: WorkflowClock = { now: () => time, async sleep(ms) { time += ms; } };
  const calls: string[] = [];
  const checkpoints: RebootRun[] = [];
  const host: HostStatus = {
    bootId: "af8a7e68-b812-4c07-88e1-1bd7321c52dc", hostname: "lab", array: "started",
    resync: false, degraded: Boolean(options.degraded), dockerEnabled: true,
    startupPlugins: ["plugin.plg"], loadedPlugins: ["plugin.plg"], startupVms: ["VM1"],
  };
  let rebooted = false;
  const run: RebootRun = { id: "test", serverId: "simulated", phase: "preflight", startedAt: new Date(time).toISOString(), updatedAt: new Date(time).toISOString(), checks: [], events: [] };
  const target: RebootTarget = {
    async status() { return { ...host }; },
    async access() { return { hostname: "lab.local", arrayWrite: !options.readOnly }; },
    async arrayHealth() { return { state: host.array.toUpperCase(), resync: false }; },
    async docker() { return [{ name: "media", running: !rebooted || !options.missing, autoStart: true }, { name: "manual", running: false, autoStart: false }]; },
    async vms() { return [{ name: "VM1", running: true }]; },
    async setArray(state) {
      calls.push(state);
      assert.equal(checkpoints.at(-1)?.phase, state === "STOP" ? "stopping" : "starting");
      if (state === "STOP" && options.noStop) throw new Error("stop rejected");
      host.array = state === "STOP" ? "stopped" : "started";
      if (options.lostReply) throw new Error("Connection interrupted after request");
    },
    async reboot(bootId) {
      calls.push("reboot");
      assert.equal(bootId, host.bootId);
      assert.equal(host.array, "stopped");
      assert.equal(checkpoints.at(-1)?.phase, "rebooting");
      if (!options.noReboot) {
        host.bootId = "1e9de895-ee0d-4abd-9ab7-3cc6b3788d64";
        rebooted = true;
        if (options.autoStart) host.array = "started";
        if (options.missing) host.loadedPlugins = [];
      }
      if (options.lostReply) throw new Error("SSH closed");
    },
  };
  return { calls, checkpoints, execute: () => runFullReboot(run, target, async (checkpoint) => { checkpoints.push(checkpoint); }, clock) };
}

test("full reboot stops array, proves new boot, starts array and verifies the configured startup set", async () => {
  const scenario = setup({ lostReply: true });
  const result = await scenario.execute();
  assert.deepEqual(scenario.calls, ["STOP", "reboot", "START"]);
  assert.equal(result.phase, "succeeded");
  assert.deepEqual(result.checks.map((row) => [row.name, row.status]), [["media", "ready"], ["VM1", "ready"], ["plugin.plg", "ready"]]);
});

test("leaves native array autostart alone", async () => {
  const scenario = setup({ autoStart: true });
  assert.equal((await scenario.execute()).phase, "succeeded");
  assert.deepEqual(scenario.calls, ["STOP", "reboot"]);
});

test("a read-only key or degraded array prevents all writes", async () => {
  for (const options of [{ readOnly: true }, { degraded: true }]) {
    const scenario = setup(options);
    assert.equal((await scenario.execute()).phase, "failed");
    assert.deepEqual(scenario.calls, []);
  }
});

test("never reboots when the array did not stop", async () => {
  const scenario = setup({ noStop: true });
  assert.equal((await scenario.execute()).phase, "attention");
  assert.deepEqual(scenario.calls, ["STOP"]);
});

test("does not retry reboot or start array without a different boot ID", async () => {
  const scenario = setup({ noReboot: true });
  const result = await scenario.execute();
  assert.equal(result.phase, "attention");
  assert.deepEqual(scenario.calls, ["STOP", "reboot"]);
  assert.match(result.events.at(-1)!.message, /new host boot could not be confirmed/);
});

test("reports missing startup services separately from the successful boot and array start", async () => {
  const scenario = setup({ missing: true });
  const result = await scenario.execute();
  assert.equal(result.phase, "attention");
  assert.deepEqual(result.checks.filter((item) => item.status === "missing").map((item) => item.name), ["media", "plugin.plg"]);
  assert.match(result.events.at(-1)!.message, /array start were confirmed/);
});
