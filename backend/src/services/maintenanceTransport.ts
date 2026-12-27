import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import ssh2 from "ssh2";
import type { StoredServer } from "./secretStore.js";

export const bootIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export type HostStatus = {
  bootId: string;
  hostname: string;
  array: "started" | "stopped" | "transitioning";
  resync: boolean | null;
  degraded: boolean | null;
  dockerEnabled: boolean | null;
  startupVms: string[] | null;
  startupPlugins: string[] | null;
  loadedPlugins: string[] | null;
};

export type HostTransport = {
  status: () => Promise<HostStatus>;
  reboot: (bootId: string) => Promise<void>;
};

function isNameList(value: unknown): value is string[] | null {
  return value === null || (Array.isArray(value) && value.length <= 1000 && value.every(
    (name) => typeof name === "string" && name.length > 0 && name.length <= 255 && !/[\x00-\x1f]/.test(name),
  ));
}

function parseHostStatus(output: string): HostStatus {
  const data = JSON.parse(output) as HostStatus & { protocol?: number };
  if (data?.protocol !== 1 || typeof data.bootId !== "string" || !bootIdPattern.test(data.bootId) || typeof data.hostname !== "string" || !data.hostname ||
      !["started", "stopped", "transitioning"].includes(data.array) ||
      ![data.resync, data.degraded, data.dockerEnabled].every((field) => field === null || typeof field === "boolean") ||
      ![data.startupVms, data.startupPlugins, data.loadedPlugins].every(isNameList)) {
    throw new Error("The Unraid maintenance helper returned an invalid status response.");
  }
  return data;
}

export async function openMaintenanceTransport(server: StoredServer): Promise<HostTransport | null> {
  const configPath = process.env.ARRAYPILOT_REBOOT_CONFIG;
  if (!configPath) return null;
  let config: Record<string, unknown>;
  try { config = JSON.parse(await readFile(configPath, "utf8")) as Record<string, unknown>; }
  catch { throw new Error("The reboot configuration file could not be read or is not valid JSON."); }
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("The reboot configuration must be a JSON object.");
  if (config.targetOrigin !== server.baseUrl) return null;
  if (!process.env.ARRAYPILOT_ADMIN_PASSWORD) throw new Error("Full reboot requires administrator authentication on the controller.");
  const url = new URL(server.baseUrl);
  if (url.protocol !== "https:" || server.trustSelfSigned) {
    throw new Error("Full reboot requires verified HTTPS to the target Unraid WebGUI.");
  }
  const port = config.sshPort ?? 22;
  if (config.controllerOffHost !== true || typeof config.privateKeyFile !== "string" ||
      typeof config.hostKeySha256 !== "string" || !/^SHA256:[A-Za-z0-9+/]{43}$/.test(config.hostKeySha256) ||
      typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("The dedicated reboot configuration is incomplete or invalid.");
  }
  const sshPort = port;
  const localBootId = (await readFile("/proc/sys/kernel/random/boot_id", "utf8").catch(() => "")).trim();
  if (!bootIdPattern.test(localBootId)) throw new Error("Full reboot requires a separate Linux controller with a readable boot ID.");
  const privateKey = await readFile(config.privateKeyFile);
  const host = url.hostname.replace(/^\[|\]$/g, "");

  function command(value: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const client = new ssh2.Client();
      let output = "";
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        client.destroy();
        if (error) reject(error);
        else resolve(output);
      };
      const timer = setTimeout(() => finish(new Error("The Unraid maintenance connection timed out.")), 12_000);
      client.on("error", () => finish(new Error("Unraid maintenance SSH failed. Check the pinned host key, network and restricted key.")));
      client.on("close", () => finish(new Error("The maintenance SSH connection closed before responding.")));
      client.on("ready", () => client.exec(value, (error, stream) => {
        if (error) { finish(new Error("The maintenance command could not open a channel.")); return; }
        stream.setEncoding("utf8");
        stream.on("data", (chunk: string) => {
          output += chunk;
          if (output.length > 256 * 1024) finish(new Error("Maintenance response exceeds the size limit."));
        });
        stream.stderr.resume();
        stream.on("error", () => finish(new Error("The maintenance command channel failed.")));
        stream.on("close", (code: number | undefined) => finish(code === 0 ? undefined : new Error("The Unraid maintenance helper rejected the command.")));
      }));
      try {
        client.connect({
          host, port: sshPort, username: "root", privateKey, readyTimeout: 8_000,
          hostVerifier: (key: Buffer) => `SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}` === config.hostKeySha256,
        });
      } catch {
        finish(new Error("Unable to load the restricted maintenance SSH key."));
      }
    });
  }

  return {
    async status() {
      const state = parseHostStatus(await command("arraypilot-status"));
      if (state.bootId === localBootId) throw new Error("The controller is running on the target Unraid host. Full reboot is blocked.");
      return state;
    },
    async reboot(bootId) {
      if (!bootIdPattern.test(bootId) || bootId === localBootId) throw new Error("Unsafe reboot target.");
      await command(`arraypilot-reboot ${bootId}`);
    },
  };
}
