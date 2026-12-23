import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import cookieParser from "cookie-parser";
import { createAuth } from "./auth.js";
import { ensureCsrfCookie } from "./csrf.js";

test("production requires a unique configured password", () => {
  assert.throws(() => createAuth(undefined, true), /ARRAYPILOT_ADMIN_PASSWORD/);
  assert.throws(() => createAuth("short", true), /ARRAYPILOT_ADMIN_PASSWORD/);
});

test("auth protects reads and supports CSRF-protected sign in and logout", async () => {
  const auth = createAuth("test-only-long-password", true);
  const app = express();
  app.use(cookieParser(), express.json(), ensureCsrfCookie);
  app.use("/auth", auth.router);
  app.get("/protected", auth.requireAuth, (_req, res) => res.json({ ok: true }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    assert.equal((await fetch(`${base}/protected`)).status, 401);
    const initial = await fetch(`${base}/auth/status`);
    const csrfCookie = initial.headers.get("set-cookie")!.split(";")[0];
    const csrfToken = csrfCookie.split("=")[1];
    const login = await fetch(`${base}/auth/login`, {
      method: "POST", headers: { "content-type": "application/json", cookie: csrfCookie, "x-csrf-token": csrfToken },
      body: JSON.stringify({ password: "test-only-long-password" }),
    });
    assert.equal(login.status, 200);
    const sessionCookie = login.headers.get("set-cookie")!.split(";")[0];
    assert.match(login.headers.get("set-cookie")!, /HttpOnly/i);
    const cookie = `${csrfCookie}; ${sessionCookie}`;
    assert.equal((await fetch(`${base}/protected`, { headers: { cookie } })).status, 200);
    assert.equal((await fetch(`${base}/auth/logout`, { method: "POST", headers: { cookie } })).status, 403);
    assert.equal((await fetch(`${base}/auth/logout`, { method: "POST", headers: { cookie, "x-csrf-token": csrfToken } })).status, 200);
    assert.equal((await fetch(`${base}/protected`, { headers: { cookie } })).status, 401);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
