import crypto from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { requireCsrf } from "./csrf.js";
import { writeRateLimit } from "./writeRateLimit.js";

const cookieName = "arraypilot_session";
const sessionLifetimeMs = 12 * 60 * 60 * 1000;
const maxSessions = 256;

export function createAuth(password: string | undefined, production: boolean) {
  const enabled = Boolean(password) || production;
  if (enabled && (!password || password.length < 16 || password.length > 1024)) {
    throw new Error("ARRAYPILOT_ADMIN_PASSWORD must contain between 16 and 1024 characters when authentication is enabled.");
  }
  const digest = (value: string) => crypto.createHash("sha256").update(value).digest();
  const expected = password ? digest(password) : null;
  const sessions = new Map<string, number>();
  const router = Router();

  function authenticated(req: Request): boolean {
    if (!enabled) return true;
    const token = req.cookies[cookieName];
    if (typeof token !== "string") return false;
    const expiry = sessions.get(token);
    if (!expiry || expiry <= Date.now()) {
      sessions.delete(token);
      return false;
    }
    return true;
  }

  router.get("/status", (req, res) => {
    res.json({ enabled, authenticated: authenticated(req) });
  });

  router.post("/login", requireCsrf, writeRateLimit, (req, res) => {
    if (!enabled) { res.json({ ok: true }); return; }
    const candidate = req.body?.password;
    if (typeof candidate !== "string" || candidate.length > 1024 || !expected || !crypto.timingSafeEqual(digest(candidate), expected)) {
      res.status(401).json({ error: "Invalid password." });
      return;
    }
    const now = Date.now();
    for (const [token, expiry] of sessions) {
      if (expiry <= now) sessions.delete(token);
    }
    if (typeof req.cookies[cookieName] === "string") sessions.delete(req.cookies[cookieName]);
    if (sessions.size >= maxSessions) {
      res.status(503).json({ error: "Too many active sessions." });
      return;
    }
    const token = crypto.randomBytes(32).toString("hex");
    sessions.set(token, now + sessionLifetimeMs);
    res.cookie(cookieName, token, { httpOnly: true, sameSite: "strict", secure: req.secure, path: "/", maxAge: sessionLifetimeMs });
    res.json({ ok: true });
  });

  router.post("/logout", requireCsrf, (req, res) => {
    if (typeof req.cookies[cookieName] === "string") sessions.delete(req.cookies[cookieName]);
    res.clearCookie(cookieName, { httpOnly: true, sameSite: "strict", secure: req.secure, path: "/" });
    res.json({ ok: true });
  });

  function requireAuth(req: Request, res: Response, next: NextFunction): void {
    if (!authenticated(req)) {
      res.status(401).json({ error: "Sign in to ArrayPilot." });
      return;
    }
    next();
  }

  return { router, requireAuth, enabled };
}
