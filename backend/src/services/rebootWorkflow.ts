import type { HostStatus } from "./maintenanceTransport.js";
import { compareStartup, type DockerWorkload, type StartupCheck, type StartupPlan } from "./maintenanceInventory.js";

export type RebootPhase = "preflight" | "stopping" | "rebooting" | "starting" | "verifying" | "succeeded" | "attention" | "failed";
export type RebootRun = {
  id: string;
  serverId: string;
  phase: RebootPhase;
  startedAt: string;
  updatedAt: string;
  events: Array<{ at: string; message: string }>;
  checks: StartupCheck[];
};

export type RebootTarget = {
  status: () => Promise<HostStatus>;
  access: () => Promise<{ hostname: string; arrayWrite: boolean }>;
  arrayHealth: () => Promise<{ state: string; resync: boolean }>;
  docker: () => Promise<DockerWorkload[]>;
  vms: () => Promise<Array<{ name: string; running: boolean }>>;
  setArray: (state: "START" | "STOP") => Promise<void>;
  reboot: (bootId: string) => Promise<void>;
};

export type WorkflowClock = { now: () => number; sleep: (ms: number) => Promise<void> };
const systemClock: WorkflowClock = { now: Date.now, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };
const pollMs = 5_000;
const stopMs = 8 * 60_000;
const bootMs = 12 * 60_000;
const startMs = 8 * 60_000;
const workloadMs = 10 * 60_000;
const autoStartGraceMs = 60_000;

function hostLabel(host: string): string {
  return host.trim().toLowerCase().split(".")[0];
}

export async function preflight(target: RebootTarget): Promise<{ host: HostStatus; plan: StartupPlan; checks: StartupCheck[] }> {
  const [host, access, array] = await Promise.all([target.status(), target.access(), target.arrayHealth()]);
  if (!hostLabel(host.hostname) || hostLabel(host.hostname) !== hostLabel(access.hostname)) {
    throw new Error("The SSH helper and Unraid API report different server identities.");
  }
  if (!access.arrayWrite) throw new Error("The Unraid API key must have ARRAY update permission for full reboot.");
  if (host.array !== "started" || array.state !== "STARTED") throw new Error("The array must be started and stable before reboot.");
  if (host.resync !== false || host.degraded !== false || array.resync) {
    throw new Error("The array is degraded, syncing, or its health could not be confirmed.");
  }
  if (host.startupVms === null || host.startupPlugins === null || host.loadedPlugins === null || host.dockerEnabled === null) {
    throw new Error("Expected startup services could not be inventoried. Check the maintenance helper and Unraid service configuration.");
  }
  const [docker, vms] = await Promise.all([
    host.dockerEnabled ? target.docker() : Promise.resolve([]),
    host.startupVms.length ? target.vms() : Promise.resolve([]),
  ]);
  const plan = { containers: docker.filter((item) => item.autoStart).map((item) => item.name), vms: host.startupVms, plugins: host.startupPlugins };
  return { host, plan, checks: compareStartup(plan, docker, vms, host) };
}

async function waitFor<T>(clock: WorkflowClock, duration: number, check: () => Promise<T | undefined>): Promise<T | undefined> {
  const until = clock.now() + duration;
  do {
    const result = await check();
    if (result !== undefined) return result;
    const remaining = until - clock.now();
    if (remaining <= 0) break;
    await clock.sleep(Math.min(remaining, pollMs));
  } while (clock.now() <= until);
}

export async function runFullReboot(
  run: RebootRun, target: RebootTarget, save: (run: RebootRun) => Promise<void>, clock = systemClock,
): Promise<RebootRun> {
  async function record(phase: RebootPhase, message: string) {
    const at = new Date(clock.now()).toISOString();
    run = { ...run, phase, updatedAt: at, events: [...run.events, { at, message }] };
    await save(run);
  }

  const status = () => target.status().catch(() => null);
  try {
    const { host: before, plan } = await preflight(target);
    await record("stopping", `Recorded ${plan.containers.length} Docker, ${plan.vms.length} VM and ${plan.plugins.length} plugin startup expectations. Requesting array stop.`);
    await target.setArray("STOP").catch(() => undefined);
    const stopped = await waitFor(clock, stopMs, async () => {
      const state = await status();
      if (state && state.bootId !== before.bootId) throw new Error("Target rebooted unexpectedly during the array stop. Inspect Unraid before retrying.");
      return state?.array === "stopped" && state.resync === false && state.degraded === false ? state : undefined;
    });
    if (!stopped) throw new Error("Could not confirm a clean array stop. Check the Array Operation and syslog in Unraid.");

    await record("rebooting", "Host confirmed a stopped array. Sending one reboot request and waiting for a different kernel boot ID.");
    await target.reboot(before.bootId).catch(() => undefined);
    const after = await waitFor(clock, bootMs, async () => {
      const state = await status();
      return state && state.bootId !== before.bootId && hostLabel(state.hostname) === hostLabel(before.hostname) ? state : undefined;
    });
    if (!after) throw new Error("A new host boot could not be confirmed. Check the Unraid console. No second reboot was sent.");
    const newBootId = after.bootId;

    async function currentBoot() {
      const state = await status();
      if (state && state.bootId !== newBootId) throw new Error("Target rebooted again during recovery. Check the Unraid console.");
      return state;
    }
    const settled = await waitFor(clock, startMs, async () => {
      const state = await currentBoot();
      return state && state.array !== "transitioning" ? state : undefined;
    });
    if (!settled) throw new Error("The new host boot was confirmed, but the array did not settle.");
    const apiReady = await waitFor(clock, startMs, async () => {
      const access = await target.access().catch(() => null);
      if (!access) return undefined;
      if (!access.arrayWrite || hostLabel(access.hostname) !== hostLabel(after.hostname)) {
        throw new Error("Unable to confirm permission and target identity after reboot.");
      }
      return true;
    });
    if (!apiReady) throw new Error("The new host boot was confirmed, but the Unraid API did not recover.");
    await record("starting", "New host boot confirmed. Checking whether Unraid starts the array automatically.");
    const autoStarted = settled.array === "started" || Boolean(await waitFor(clock, autoStartGraceMs, async () => {
      const state = await currentBoot();
      return state?.array === "started" ? state : undefined;
    }));
    if (!autoStarted) {
      const state = await currentBoot();
      if (!state || state.degraded !== false || state.resync !== false) throw new Error("Array health could not be confirmed after reboot. Start it manually only after inspecting Unraid.");
      if (state.array === "stopped") {
        await record("starting", "The array is still stopped. Requesting array start once.");
        await target.setArray("START").catch(() => undefined);
      }
      if (!(await waitFor(clock, startMs, async () => (await currentBoot())?.array === "started" ? true : undefined))) {
        throw new Error("The array did not start within the time limit. Inspect Array Operation on Unraid.");
      }
    }

    await record("verifying", "Array is started. Waiting for configured startup services.");
    const verified = await waitFor(clock, workloadMs, async () => {
      const [state, docker, vms] = await Promise.all([
        currentBoot(),
        plan.containers.length ? target.docker().catch(() => null) : Promise.resolve([]),
        plan.vms.length ? target.vms().catch(() => null) : Promise.resolve([]),
      ]);
      if (state && state.array !== "started") throw new Error("The array stopped during startup verification.");
      run = { ...run, updatedAt: new Date(clock.now()).toISOString(), checks: compareStartup(plan, docker, vms, state) };
      await save(run);
      return state?.array === "started" && state.degraded === false && run.checks.every((row) => row.status === "ready") ? true : undefined;
    });
    if (!verified) throw new Error("The host reboot and array start were confirmed. Review startup items that are missing or could not be verified.");
    await record("succeeded", "Reboot, array start and all recorded startup expectations verified.");
  } catch (error) {
    await record(run.phase === "preflight" ? "failed" : "attention", error instanceof Error ? error.message : "The reboot workflow could not complete.");
  }
  return run;
}
