import type { StoredServer } from "./secretStore.js";
import { queryUnraidServer } from "./unraidClient.js";
import type { HostStatus } from "./maintenanceTransport.js";

type Workload = { name: string; running: boolean };
export type DockerWorkload = Workload & { autoStart: boolean };
export type StartupPlan = { containers: string[]; vms: string[]; plugins: string[] };
export type StartupCheck = { kind: "Docker" | "VM" | "Plugin"; name: string; status: "ready" | "missing" | "unverified" };

export async function readDockerStartup(server: StoredServer): Promise<DockerWorkload[]> {
  const data = await queryUnraidServer<{ docker?: { containers?: Array<{ names?: string[]; state?: string; autoStart?: boolean }> } }>(
    server, "query MaintenanceDocker { docker { containers { names state autoStart } } }",
  );
  if (!Array.isArray(data.docker?.containers)) throw new Error("Docker autostart configuration is unavailable.");
  return data.docker.containers.map((container) => {
    const name = container.names?.[0]?.replace(/^\//, "");
    if (!name || typeof container.autoStart !== "boolean" || typeof container.state !== "string") {
      throw new Error("Unraid returned incomplete Docker startup configuration.");
    }
    return { name, autoStart: container.autoStart, running: container.state.toLowerCase() === "running" };
  });
}

export async function readVmStates(server: StoredServer): Promise<Workload[]> {
  const data = await queryUnraidServer<{ vms?: { domains?: Array<{ name: string; state: string }> } }>(
    server, "query MaintenanceVms { vms { domains { name state } } }",
  );
  if (!Array.isArray(data.vms?.domains) || data.vms.domains.some((vm) => !vm.name || typeof vm.state !== "string")) {
    throw new Error("VM states are unavailable.");
  }
  return data.vms.domains.map((vm) => ({ name: vm.name, running: ["RUNNING", "IDLE"].includes(vm.state.toUpperCase()) }));
}

export async function readMaintenanceAccess(server: StoredServer): Promise<{ hostname: string; arrayWrite: boolean }> {
  const data = await queryUnraidServer<{
    info?: { os?: { hostname?: string } };
    me?: { roles?: string[]; permissions?: Array<{ resource: string; actions: string[] }> };
  }>(server, "query MaintenanceAccess { info { os { hostname } } me { roles permissions { resource actions } } }");
  if (!data.info?.os?.hostname || !data.me) throw new Error("The API could not confirm the target identity and permissions.");
  const arrayWrite = Boolean(data.me.roles?.includes("ADMIN") || data.me.permissions?.some(
    (permission) => permission.resource === "ARRAY" && permission.actions?.includes("UPDATE_ANY"),
  ));
  return { hostname: data.info.os.hostname, arrayWrite };
}

export async function setArrayStateOnce(server: StoredServer, desiredState: "START" | "STOP"): Promise<void> {
  await queryUnraidServer(server,
    "mutation MaintenanceArrayState($desiredState: ArrayStateInputState!) { array { setState(input: { desiredState: $desiredState }) { id } } }",
    { desiredState },
  );
}

export function compareStartup(plan: StartupPlan, docker: Workload[] | null, vms: Workload[] | null, host: HostStatus | null): StartupCheck[] {
  const dockerReady = docker && new Set(docker.filter((item) => item.running).map((item) => item.name));
  const vmReady = vms && new Set(vms.filter((item) => item.running).map((item) => item.name));
  const pluginReady = host?.loadedPlugins && new Set(host.loadedPlugins);
  const rows = (kind: StartupCheck["kind"], expected: string[], running: Set<string> | null | undefined): StartupCheck[] =>
    expected.map((name) => ({ kind, name, status: running ? (running.has(name) ? "ready" : "missing") : "unverified" }));
  return [...rows("Docker", plan.containers, dockerReady), ...rows("VM", plan.vms, vmReady), ...rows("Plugin", plan.plugins, pluginReady)];
}
