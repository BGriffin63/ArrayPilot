import http from "node:http";
import { pathToFileURL } from "node:url";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 3443;
const DEFAULT_API_KEY = "simulated-api-key";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);
const MAX_BODY_BYTES = 256 * 1024;

function initialState() {
  return {
    arrayState: "STARTED",
    containers: [
      {
        id: "docker:plex",
        names: ["/Plex-Media-Server"],
        image: "lscr.io/linuxserver/plex:latest",
        iconUrl: "/mock/icon.svg",
        webUiUrl: "http://[IP]:32400/web",
        labels: {
          "net.unraid.docker.icon": "/mock/icon.svg",
          "net.unraid.docker.webui": "http://[IP]:32400/web",
        },
        status: "Up 3 days",
        state: "running",
        created: 1_735_689_600,
        autoStart: true,
        hostConfig: { networkMode: "host" },
        ports: [{ privatePort: 32400, publicPort: 32400, type: "tcp" }],
      },
      {
        id: "docker:backup",
        names: ["/Backup"],
        image: "example/backup:stable",
        iconUrl: "/mock/icon.svg",
        webUiUrl: "http://[IP]:8080",
        labels: { "net.unraid.docker.icon": "/mock/icon.svg" },
        status: "Exited (0)",
        state: "exited",
        created: 1_735_689_600,
        autoStart: false,
        hostConfig: { networkMode: "bridge" },
        ports: [{ privatePort: 8080, publicPort: 8080, type: "tcp" }],
      },
    ],
    vms: [
      { id: "vm:home-assistant", name: "Home Assistant", state: "RUNNING" },
      { id: "vm:test-lab", name: "Test Lab", state: "SHUTOFF" },
    ],
    notifications: [
      {
        id: "notification:disk-temp",
        title: "Disk temperature warning",
        importance: "WARNING",
        timestamp: "2026-12-20T11:42:00.000Z",
        description: "Simulated disk 2 temperature crossed the warning threshold.",
      },
    ],
  };
}

function json(res, statusCode, payload, headers = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    ...headers,
  });
  res.end(body);
}

function graphqlError(message) {
  return { errors: [{ message }] };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Request body is too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function arrayPayload(state) {
  return {
    array: {
      state: state.arrayState,
      capacity: { kilobytes: { used: 6_442_450_944, free: 6_442_450_944, total: 12_884_901_888 } },
      parityCheckStatus: {
        date: "2026-12-01T03:00:00.000Z",
        duration: 21_600,
        speed: "187 MB/s",
        status: "COMPLETED",
        progress: 100,
        errors: 0,
        running: false,
      },
      parities: [
        {
          id: "disk:parity",
          name: "parity",
          device: "sdb",
          type: "PARITY",
          fsType: "",
          temp: 34,
          size: 3_906_250_000,
          fsUsed: 0,
          fsFree: 0,
          numErrors: 0,
        },
      ],
      disks: [
        {
          id: "disk:1",
          name: "disk1",
          device: "sdc",
          type: "DATA",
          fsType: "xfs",
          temp: 35,
          size: 3_906_250_000,
          fsUsed: 2_050_000_000,
          fsFree: 1_856_250_000,
          numErrors: 0,
        },
        {
          id: "disk:2",
          name: "disk2",
          device: "sdd",
          type: "DATA",
          fsType: "xfs",
          temp: 42,
          size: 3_906_250_000,
          fsUsed: 2_400_000_000,
          fsFree: 1_506_250_000,
          numErrors: 0,
        },
      ],
      caches: [
        {
          id: "cache:1",
          name: "cache",
          device: "nvme0n1",
          type: "CACHE",
          fsType: "btrfs",
          temp: 39,
          size: 976_562_500,
          fsUsed: 310_000_000,
          fsFree: 666_562_500,
          numErrors: 0,
        },
      ],
    },
  };
}

function corePayload(state) {
  return {
    vars: { name: "ArrayPilot Simulator", version: "7.0.0-simulated", regTy: "Pro" },
    info: {
      time: new Date().toISOString(),
      cpu: { brand: "Simulated 8-Core CPU", cores: 8, threads: 16, speed: 3.6 },
      os: {
        distro: "Unraid OS Simulator",
        platform: "linux",
        kernel: "6.12.0-simulated",
        hostname: "arraypilot-sim",
        uptime: 345_600,
      },
      baseboard: { manufacturer: "ArrayPilot", model: "Virtual Lab" },
    },
    metrics: {
      cpu: { percentTotal: 18 },
      memory: {
        percentTotal: 44,
        used: 30_064_771_072,
        total: 68_719_476_736,
        free: 8_589_934_592,
        available: 38_654_705_664,
        buffcache: 12_884_901_888,
      },
    },
    ...arrayPayload(state),
  };
}

function operationName(query) {
  const match = /\b(?:query|mutation)\s+([A-Za-z0-9_]+)/.exec(query);
  return match?.[1] ?? "Anonymous";
}

function mutationResponse(query, variables, state, scenario) {
  if (scenario === "mutation-failure") {
    return graphqlError("Simulated mutation failure");
  }

  const id = String(variables.id ?? "");
  if (/ArchiveNotification/.test(query)) {
    state.notifications = state.notifications.filter((item) => item.id !== id);
    return { data: { archiveNotification: { id } } };
  }

  if (/Docker/.test(query)) {
    const target = state.containers.find((item) => item.id === id);
    if (!target) return graphqlError("Container not found");
    const explicitAction = String(variables.action ?? "").toLowerCase();
    const action = explicitAction || (/\bstop\s*\(/.test(query) ? "stop" : /\bstart\s*\(/.test(query) ? "start" : "");
    if (!action) return graphqlError("Unsupported simulated Docker action");
    target.state = action === "stop" ? "exited" : "running";
    target.status = action === "stop" ? "Exited (0)" : "Up less than a minute";
    return { data: { docker: { [action]: { id } }, dockerAction: { __typename: "DockerActionResult" } } };
  }

  if (/VmAction|virtualMachineAction/.test(query)) {
    const target = state.vms.find((item) => item.id === id);
    if (!target) return graphqlError("VM not found");
    const explicitAction = String(variables.action ?? "").toLowerCase();
    const action = explicitAction || /vm\s*\{\s*([A-Za-z]+)/.exec(query)?.[1]?.toLowerCase() || "";
    const nextStates = {
      start: "RUNNING",
      stop: "SHUTOFF",
      forcestop: "SHUTOFF",
      "force-stop": "SHUTOFF",
      pause: "PAUSED",
      resume: "RUNNING",
      reboot: "RUNNING",
      reset: "RUNNING",
    };
    target.state = nextStates[action] ?? target.state;
    return { data: { vm: { [action]: true }, vmAction: { __typename: "VmActionResult" } } };
  }

  if (/ArraySetState|ArrayAction|MaintenanceArrayState/.test(query)) {
    const desired = String(variables.desiredState ?? variables.action ?? "").toUpperCase();
    state.arrayState = desired === "STOP" ? "STOPPED" : "STARTED";
    return { data: { array: { setState: { id: "array:main" } }, arrayAction: { __typename: "ArrayActionResult" } } };
  }

  return graphqlError("Unsupported simulated mutation");
}

function queryResponse(query, variables, state, scenario) {
  const operation = operationName(query);
  if (scenario === "degraded" && ["Docker", "OverviewUps"].includes(operation)) {
    return graphqlError(`Simulated ${operation} outage`);
  }

  switch (operation) {
    case "Ping":
      return { data: { __typename: "Query" } };
    case "ResolveServerName":
      return { data: { vars: { name: "ArrayPilot Simulator" }, info: { os: { hostname: "arraypilot-sim" } } } };
    case "OverviewCore":
    case "OverviewCoreFallback":
      return { data: corePayload(state) };
    case "OverviewNotificationsOverview":
      return {
        data: {
          notifications: {
            overview: {
              unread: {
                info: 0,
                warning: state.notifications.filter((item) => item.importance === "WARNING").length,
                alert: state.notifications.filter((item) => item.importance === "ALERT").length,
                total: state.notifications.length,
              },
            },
          },
        },
      };
    case "OverviewNotificationsList":
      return { data: { notifications: { warningsAndAlerts: state.notifications } } };
    case "OverviewNotificationsListFallback":
      return { data: { notifications: { list: state.notifications } } };
    case "OverviewNetwork":
      return { data: { network: { accessUrls: [{ type: "LAN", name: "Simulator", ipv4: "127.0.0.1", ipv6: "::1" }] } } };
    case "OverviewUps":
      return {
        data: {
          upsDevices: [
            {
              id: "ups:simulated",
              name: "Lab UPS",
              model: "Virtual 1500VA",
              status: "ONLINE",
              battery: { chargeLevel: 96, estimatedRuntime: 1_800, health: "GOOD" },
              power: { inputVoltage: 230, outputVoltage: 230, loadPercentage: 31 },
            },
          ],
        },
      };
    case "MaintenanceAccess":
      return { data: { info: { os: { hostname: "arraypilot-sim" } }, me: { roles: ["ADMIN"], permissions: [] } } };
    case "MaintenanceArray":
    case "Array":
    case "ArrayFallback":
      return { data: arrayPayload(state) };
    case "MaintenanceDocker":
    case "Docker":
      return { data: { docker: { containers: state.containers } } };
    case "DockerIconMeta": {
      const target = state.containers.find((item) => item.id === variables.id) ?? state.containers[0];
      return { data: { docker: { container: target } } };
    }
    case "MaintenanceVms":
    case "Vms":
      return { data: { vms: { domains: state.vms } } };
    case "Shares":
      return {
        data: {
          shares: [
            { id: "share:media", name: "media", allocator: "high-water", splitLevel: "2", size: 6_000_000_000, used: 3_600_000_000, free: 2_400_000_000, cache: true, include: ["disk1", "disk2"], exclude: [] },
            { id: "share:backups", name: "backups", allocator: "most-free", splitLevel: "1", size: 2_000_000_000, used: 800_000_000, free: 1_200_000_000, cache: false, include: [], exclude: ["disk2"] },
          ],
        },
      };
    default:
      return graphqlError(`Unsupported simulated operation: ${operation}`);
  }
}

export function createSimulator(options = {}) {
  const apiKey = options.apiKey ?? DEFAULT_API_KEY;
  const scenario = options.scenario ?? "healthy";
  const delayMs = Number(options.delayMs ?? 0);
  const state = initialState();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && url.pathname === "/health") {
      json(res, 200, { ok: true, service: "arraypilot-unraid-simulator", scenario });
      return;
    }
    if (req.method === "GET" && url.pathname === "/mock/icon.svg") {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#ea580c"/><path d="M18 22h28v7H18zm0 13h28v7H18z" fill="#fff"/></svg>';
      res.writeHead(200, { "content-type": "image/svg+xml", "content-length": Buffer.byteLength(svg) });
      res.end(svg);
      return;
    }
    if (req.method !== "POST" || url.pathname !== "/graphql") {
      json(res, 404, { error: "Not found" });
      return;
    }
    if (req.headers["x-api-key"] !== apiKey) {
      json(res, 401, graphqlError("Invalid simulated API key"));
      return;
    }

    try {
      const rawBody = await readBody(req);
      const payload = JSON.parse(rawBody || "{}");
      const query = typeof payload.query === "string" ? payload.query : "";
      const variables = payload.variables && typeof payload.variables === "object" ? payload.variables : {};
      if (!query) {
        json(res, 400, graphqlError("GraphQL query is required"));
        return;
      }
      if (delayMs > 0 || scenario === "slow") {
        await new Promise((resolve) => setTimeout(resolve, delayMs > 0 ? delayMs : 2_000));
      }
      const response = /\bmutation\b/.test(query)
        ? mutationResponse(query, variables, state, scenario)
        : queryResponse(query, variables, state, scenario);
      json(res, 200, response, {
        "x-unraid-scopes": "read_any,update_any,create_any,delete_any",
      });
    } catch (error) {
      json(res, 400, graphqlError(error instanceof Error ? error.message : "Invalid request"));
    }
  });

  return { server, state };
}

export function simulatorOptionsFromEnv(env = process.env) {
  const host = env.UNRAID_SIM_HOST ?? DEFAULT_HOST;
  if (!LOOPBACK_HOSTS.has(host) && env.UNRAID_SIM_ALLOW_REMOTE !== "true") {
    throw new Error("Refusing non-loopback simulator binding without UNRAID_SIM_ALLOW_REMOTE=true");
  }
  return {
    host,
    port: Number(env.UNRAID_SIM_PORT ?? DEFAULT_PORT),
    apiKey: env.UNRAID_SIM_API_KEY ?? DEFAULT_API_KEY,
    scenario: env.UNRAID_SIM_SCENARIO ?? "healthy",
    delayMs: Number(env.UNRAID_SIM_DELAY_MS ?? 0),
  };
}

function startFromCli() {
  const options = simulatorOptionsFromEnv();
  const { server } = createSimulator(options);
  server.listen(options.port, options.host, () => {
    console.log(`Simulated Unraid GraphQL API listening on http://${options.host}:${options.port}`);
    console.log(`Scenario: ${options.scenario}; fake API key configured.`);
    console.log("Development simulator only. Do not expose it to untrusted networks.");
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startFromCli();
}
