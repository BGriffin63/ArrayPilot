import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import ssh2 from "ssh2";
import { openMaintenanceTransport } from "./maintenanceTransport.js";
import type { StoredServer } from "./secretStore.js";

test("restricted host transport pins the host key and rejects the controller's own boot ID", {
  skip: process.platform !== "linux", timeout: 25_000,
}, async () => {
  const key = () => generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs1", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } }).privateKey;
  const hostKey = key();
  const clientKey = key();
  const parsedKey = ssh2.utils.parseKey(hostKey);
  assert.ok(!(parsedKey instanceof Error) && !Array.isArray(parsedKey));
  const hostFingerprint = `SHA256:${createHash("sha256").update(parsedKey.getPublicSSH()).digest("base64").replace(/=+$/, "")}`;
  const localBoot = (await readFile("/proc/sys/kernel/random/boot_id", "utf8")).trim();
  const remoteBoot = "f5f2fecc-b8f0-4978-aeaf-b57814b6d7d9";
  let bootId = remoteBoot;
  const commands: string[] = [];
  const ssh = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
    client.on("error", () => undefined);
    client.on("authentication", (context) => {
      if (context.method === "publickey") context.accept();
      else context.reject(["publickey"]);
    });
    client.on("ready", () => client.on("session", (accept) => {
      accept().on("exec", (acceptCommand, _reject, info) => {
        commands.push(info.command);
        const stream = acceptCommand();
        if (info.command === "arraypilot-status") {
          stream.write(JSON.stringify({ protocol: 1, bootId, hostname: "simulated", array: "stopped", resync: false,
            degraded: false, dockerEnabled: true, startupVms: [], startupPlugins: [], loadedPlugins: [] }));
        }
        stream.exit(0);
        stream.end();
      });
    }));
  });
  const dir = await mkdtemp(path.join(tmpdir(), "arraypilot-ssh-test-"));
  const privateKeyFile = path.join(dir, "test-key");
  const configFile = path.join(dir, "config.json");
  const targetOrigin = "https://127.0.0.1";
  const target: StoredServer = { id: "simulation", name: "Simulator", accentColor: "orange", baseUrl: targetOrigin,
    apiKey: "fake", trustSelfSigned: false, scopes: [], createdAt: "" };
  const previousConfig = process.env.ARRAYPILOT_REBOOT_CONFIG;
  const previousPassword = process.env.ARRAYPILOT_ADMIN_PASSWORD;
  try {
    ssh.listen(0, "127.0.0.1");
    await once(ssh, "listening");
    const address = ssh.address();
    assert.ok(address && typeof address !== "string");
    await writeFile(privateKeyFile, clientKey, { mode: 0o600 });
    const writeConfig = (hostKeySha256: string) => writeFile(configFile, JSON.stringify({
      targetOrigin, hostKeySha256, privateKeyFile, controllerOffHost: true, sshPort: address.port,
    }), { mode: 0o600 });
    process.env.ARRAYPILOT_REBOOT_CONFIG = configFile;
    process.env.ARRAYPILOT_ADMIN_PASSWORD = "test-only-transport-password";
    await writeConfig(hostFingerprint);
    const transport = await openMaintenanceTransport(target);
    assert.ok(transport);
    assert.equal((await transport.status()).bootId, remoteBoot);
    await transport.reboot(remoteBoot);
    assert.deepEqual(commands, ["arraypilot-status", `arraypilot-reboot ${remoteBoot}`]);

    bootId = localBoot;
    await assert.rejects(transport.status(), /running on the target/);
    await assert.rejects(transport.reboot(localBoot), /Unsafe reboot target/);
    await writeConfig(`SHA256:${"a".repeat(43)}`);
    const untrusted = await openMaintenanceTransport(target);
    assert.ok(untrusted);
    await assert.rejects(untrusted.status(), /SSH failed/);
    assert.equal(commands.length, 3);
  } finally {
    if (previousConfig === undefined) delete process.env.ARRAYPILOT_REBOOT_CONFIG;
    else process.env.ARRAYPILOT_REBOOT_CONFIG = previousConfig;
    if (previousPassword === undefined) delete process.env.ARRAYPILOT_ADMIN_PASSWORD;
    else process.env.ARRAYPILOT_ADMIN_PASSWORD = previousPassword;
    await new Promise<void>((resolve) => ssh.close(() => resolve()));
    await unlink(configFile).catch(() => undefined);
    await unlink(privateKeyFile).catch(() => undefined);
    await rmdir(dir);
  }
});
