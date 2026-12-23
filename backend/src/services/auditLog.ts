import fs from "node:fs/promises";
import path from "node:path";

const dataDir = path.resolve(process.cwd(), "data");
const auditFile = path.resolve(dataDir, "audit.log");

type AuditEntry = { timestamp: string; action: string; target: string; result: "ok" | "failed"; durationMs?: number };

export async function writeAuditLog(entry: {
  action: string;
  target: string;
  result: "ok" | "failed";
  durationMs?: number;
}): Promise<void> {
  await fs.mkdir(dataDir, { recursive: true });
  const line = JSON.stringify({ timestamp: new Date().toISOString(), ...entry });
  await fs.appendFile(auditFile, `${line}\n`, "utf8");
}

export async function readRecentAuditLog(): Promise<AuditEntry[]> {
  let file;
  try {
    file = await fs.open(auditFile, "r");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  try {
    const { size } = await file.stat();
    const length = Math.min(size, 512 * 1024);
    const start = size - length;
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await file.read(buffer, 0, length, start);
    const lines = buffer.subarray(0, bytesRead).toString("utf8").split("\n");
    if (start > 0) lines.shift();
    const events: AuditEntry[] = [];
    for (const line of lines.reverse()) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line) as AuditEntry;
        if (typeof row.timestamp === "string" && typeof row.action === "string" && typeof row.target === "string" && (row.result === "ok" || row.result === "failed")) {
          events.push({ timestamp: row.timestamp, action: row.action, target: row.target, result: row.result, durationMs: row.durationMs });
        }
      } catch { /* Tolerate a partially written legacy log line. */ }
      if (events.length === 100) break;
    }
    return events;
  } finally {
    await file.close();
  }
}
