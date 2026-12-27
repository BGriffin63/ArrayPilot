import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { writeAuditLog } from "./auditLog.js";
import { compareStartup, readDockerStartup, readMaintenanceAccess, readVmStates, setArrayStateOnce } from "./maintenanceInventory.js";
import { openMaintenanceTransport, type HostTransport } from "./maintenanceTransport.js";
import { preflight, runFullReboot, type RebootRun, type RebootTarget } from "./rebootWorkflow.js";
import type { StoredServer } from "./secretStore.js";
import { fetchArray, queryUnraidServer } from "./unraidClient.js";

const directory = path.resolve(process.cwd(), "data", "maintenance");
const terminal = new Set(["succeeded", "attention", "failed"]);
let active: { id: string; serverId: string } | null = null;
let pendingWrites = 0;
const previews = new Map<string, { id: string; expires: number }>();

export class MaintenanceConflict extends Error {}

export async function withManagementWrite<T>(run: () => Promise<T>): Promise<T> {
  if (active) throw new MaintenanceConflict("A full reboot is in progress. Wait for it to finish before making changes.");
  pendingWrites++;
  try { return await run(); }
  finally { pendingWrites--; }
}

function runFile(serverId: string): string {
  return path.join(directory, `${createHash("sha256").update(serverId).digest("hex")}.json`);
}

async function save(run: RebootRun): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = runFile(run.serverId);
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(JSON.stringify(run), "utf8");
      await handle.sync();
    } finally { await handle.close(); }
    await rename(temporary, file);
  } finally { await unlink(temporary).catch(() => undefined); }
}

export async function readRebootRun(serverId: string): Promise<RebootRun | null> {
  let run: RebootRun;
  try { run = JSON.parse(await readFile(runFile(serverId), "utf8")) as RebootRun; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  if (!terminal.has(run.phase) && active?.id !== run.id) {
    const at = new Date().toISOString();
    run = { ...run, phase: "attention", updatedAt: at, events: [...run.events, {
      at, message: `ArrayPilot stopped during ${run.phase}. No command was replayed. Check the current boot and array state in Unraid before trying again.`,
    }] };
    await save(run);
  }
  return run;
}

function target(server: StoredServer, host: HostTransport): RebootTarget {
  return {
    status: host.status,
    reboot: host.reboot,
    access: () => readMaintenanceAccess(server),
    docker: () => readDockerStartup(server),
    vms: () => readVmStates(server),
    setArray: (state) => setArrayStateOnce(server, state),
    async arrayHealth() {
      const data = await queryUnraidServer<{ array?: { state?: string; parityCheckStatus?: { running?: boolean } } }>(
        server, "query MaintenanceArray { array { state parityCheckStatus { running } } }",
      );
      if (!data.array?.state || typeof data.array.parityCheckStatus?.running !== "boolean") {
        throw new Error("The Unraid API did not provide array health for reboot preflight.");
      }
      return { state: data.array.state, resync: data.array.parityCheckStatus.running };
    },
  };
}

export async function maintenanceStatus(server: StoredServer) {
  let disabledReason: string | null = null;
  try {
    if (!(await openMaintenanceTransport(server))) {
      disabledReason = "Full reboot requires a separate ArrayPilot controller and the optional Unraid host helper. This install can run diagnostics.";
    }
  } catch (error) {
    disabledReason = error instanceof Error && !('code' in error) ? error.message : "The reboot configuration or key file could not be read.";
  }
  return { disabledReason, busy: Boolean(active), run: await readRebootRun(server.id) };
}

async function configuredTarget(server: StoredServer) {
  const host = await openMaintenanceTransport(server);
  if (!host) throw new Error("Full reboot is disabled. Configure the independent controller and restricted host helper first.");
  return target(server, host);
}

export async function previewReboot(server: StoredServer) {
  const { checks } = await preflight(await configuredTarget(server));
  const now = Date.now();
  for (const [serverId, preview] of previews) {
    if (preview.expires <= now) previews.delete(serverId);
  }
  if (previews.size >= 256 && !previews.has(server.id)) throw new MaintenanceConflict("Too many active maintenance previews.");
  const id = randomUUID();
  previews.set(server.id, { id, expires: now + 5 * 60_000 });
  return { id, checks };
}

export async function startReboot(server: StoredServer, id: string): Promise<RebootRun> {
  if (active || pendingWrites) throw new MaintenanceConflict("Another management operation is in progress.");
  active = { id, serverId: server.id };
  try {
    const previous = await readRebootRun(server.id);
    if (previous?.id === id) {
      active = null;
      if (terminal.has(previous.phase)) return previous;
      return (await readRebootRun(server.id))!;
    }
    const preview = previews.get(server.id);
    if (preview?.id !== id || preview.expires <= Date.now()) throw new Error("Run reboot preflight again before confirming.");
    const connection = await configuredTarget(server);
    const at = new Date().toISOString();
    const run: RebootRun = { id, serverId: server.id, phase: "preflight", startedAt: at, updatedAt: at, events: [{ at, message: "Verifying target identity, permissions, array health and startup settings." }], checks: [] };
    await save(run);
    previews.delete(server.id);
    void runFullReboot(run, connection, save)
      .then((finished) => writeAuditLog({ action: "maintenance:full-reboot", target: server.name, result: finished.phase === "succeeded" ? "ok" : "failed", durationMs: Date.now() - Date.parse(at) }))
      .catch(() => console.error(`Unable to finish writing maintenance run ${run.id}. Inspect persistent storage and the target host.`))
      .finally(() => { active = null; });
    return run;
  } catch (error) {
    active = null;
    throw error;
  }
}

export async function startupDiagnostics(server: StoredServer) {
  const results = await Promise.allSettled([
    readDockerStartup(server), readVmStates(server),
    openMaintenanceTransport(server).then((connection) => connection?.status() ?? null),
  ] as const);
  const docker = results[0].status === "fulfilled" ? results[0].value : null;
  const vms = results[1].status === "fulfilled" ? results[1].value : null;
  const host = results[2].status === "fulfilled" ? results[2].value : null;
  const containers = docker?.filter((item) => item.autoStart).map((item) => item.name) ?? [];
  return {
    checks: compareStartup({ containers, vms: host?.startupVms ?? [], plugins: host?.startupPlugins ?? [] }, docker, vms, host),
    vmStates: vms,
    limitations: [
      ...(docker === null && host?.dockerEnabled !== false ? ["Docker autostart data is unavailable. Check if Docker and the array are running and the API key can read containers."] : []),
      ...(host?.startupVms == null ? ["VM autostart configuration requires the host helper. Listed VM states are informational."] : []),
      ...(host?.startupPlugins == null || host.loadedPlugins === null ? ["Plugin startup registration requires the host helper."] : []),
    ],
  };
}

export async function storageDiagnostics(server: StoredServer) {
  const array = await fetchArray(server);
  return {
    ...array,
    alerts: [
      ...(array.state === "STARTED" ? [] : [`Array state: ${array.state}`]),
      ...(array.parity.running ? ["Parity check in progress."] : []),
      ...(array.parity.errors > 0 ? [`Parity check recorded ${array.parity.errors} error(s).`] : []),
      ...array.devices.filter((disk) => disk.errors > 0).map((disk) => `${disk.id}: ${disk.errors} reported error(s).`),
      ...(array.devices.length ? [] : ["Unraid returned no disk inventory."]),
    ],
  };
}
