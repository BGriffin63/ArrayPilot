import "dotenv/config";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextFunction, Request, Response } from "express";
import { ensureCsrfCookie } from "./middleware/csrf.js";
import { apiRouter } from "./routes/api.js";
import { createAuth } from "./middleware/auth.js";

const app = express();
const { version } = createRequire(import.meta.url)("../package.json") as { version: string };
const port = Number(process.env.UNRAID_BFF_PORT ?? 3001);
const production = process.env.NODE_ENV === "production";
const auth = createAuth(process.env.ARRAYPILOT_ADMIN_PASSWORD, production);
const allowedOrigins = (process.env.UNRAID_BFF_ORIGIN ?? "http://localhost:5173,http://127.0.0.1:5173")
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean);
const normalizedAllowedOrigins = new Set(allowedOrigins.map((origin) => origin.toLowerCase()));
const allowAnyOrigin = !production && normalizedAllowedOrigins.has("*");
const trustProxyRaw = (process.env.UNRAID_BFF_TRUST_PROXY ?? "false").trim().toLowerCase();
if (trustProxyRaw === "true") {
  app.set("trust proxy", 1);
} else if (["loopback", "linklocal", "uniquelocal"].includes(trustProxyRaw)) {
  app.set("trust proxy", trustProxyRaw);
}

function getRequestHost(req: Request): string {
  const header = req.app.get("trust proxy fn")(req.socket.remoteAddress, 0)
    ? req.header("x-forwarded-host") ?? req.header("host") ?? ""
    : req.header("host") ?? "";
  return header.split(",")[0]?.trim().toLowerCase() ?? "";
}

function isSameOrigin(origin: string, req: Request): boolean {
  if (!origin) {
    return false;
  }
  try {
    const parsedOrigin = new URL(origin);
    const requestHost = getRequestHost(req);
    if (!requestHost) {
      return false;
    }
    return parsedOrigin.host.toLowerCase() === requestHost && parsedOrigin.protocol === `${req.protocol}:`;
  } catch {
    return false;
  }
}

app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  next();
});
app.use(
  "/api",
  cors<Request>((req, callback) => {
    const origin = req.header("origin");
    if (!origin) {
      callback(null, { origin: false });
      return;
    }

    const normalizedOrigin = origin.toLowerCase();
    if (
      allowAnyOrigin ||
      normalizedAllowedOrigins.has(normalizedOrigin) ||
      isSameOrigin(origin, req)
    ) {
      callback(null, { origin: true, credentials: true });
      return;
    }

    callback(new Error("Origin not allowed by CORS"));
  }),
);
app.use(cookieParser());
app.use(express.json({ limit: "256kb" }));
app.use(ensureCsrfCookie);
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "unraid-pwa-bff", version });
});

app.use("/api/auth", auth.router);
app.use("/api", auth.requireAuth, apiRouter);
app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
  if (req.path.startsWith("/api")) {
    res.status(500).json({
      error: "Internal server error",
      detail: error instanceof Error ? error.message : "Unknown error",
    });
    return;
  }
  next(error);
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendDistPath = path.resolve(__dirname, "../public");

app.use(express.static(frontendDistPath));
app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api") || req.path === "/health") {
    next();
    return;
  }
  res.sendFile(path.join(frontendDistPath, "index.html"));
});

const host = production || auth.enabled ? (process.env.ARRAYPILOT_BIND_HOST ?? "0.0.0.0") : "127.0.0.1";
const listener = app.listen(port, host, () => {
  const address = listener.address();
  console.log(`ArrayPilot BFF listening on ${host}:${typeof address === "object" && address ? address.port : port}`);
});
