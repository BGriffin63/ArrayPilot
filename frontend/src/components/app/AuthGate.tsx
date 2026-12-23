import { useCallback, useEffect, useState, type ReactNode } from "react";
import { callApi, getCsrfFromCookie } from "../../api";
import { FrostedCard } from "../FrostedCard";

type AuthStatus = { enabled: boolean; authenticated: boolean };

export function AuthGate({ children }: { children: (onLogout?: () => void) => ReactNode }) {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setStatus(await callApi<AuthStatus>("/api/auth/status"));
      setError("");
    } catch {
      setStatus(null);
      setError("Unable to reach ArrayPilot. Check that the backend is running.");
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onUnauthorized = () => setStatus({ enabled: true, authenticated: false });
    window.addEventListener("arraypilot:unauthorized", onUnauthorized);
    return () => window.removeEventListener("arraypilot:unauthorized", onUnauthorized);
  }, [refresh]);

  async function login() {
    setBusy(true);
    setError("");
    try {
      await callApi("/api/auth/login", {
        method: "POST",
        headers: { "x-csrf-token": getCsrfFromCookie() ?? "" },
        body: JSON.stringify({ password }),
      });
      setPassword("");
      await refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Sign in failed.");
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    try {
      await callApi("/api/auth/logout", {
        method: "POST",
        headers: { "x-csrf-token": getCsrfFromCookie() ?? "" },
      });
      setStatus({ enabled: true, authenticated: false });
      setError("");
    } catch {
      await refresh();
    }
  }

  if (status?.authenticated) return <>{children(status.enabled ? () => void logout() : undefined)}</>;

  return (
    <main className="app theme-dark">
      <div className="gradient" />
      <section className="panel auth-panel">
        <header className="header"><h1>ArrayPilot</h1></header>
        <FrostedCard>
          {status ? (
            <form onSubmit={(event) => { event.preventDefault(); void login(); }}>
              <h2>Sign in</h2>
              <label>Administrator password
                <input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
              </label>
              {error && <p role="alert">{error}</p>}
              <button type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
            </form>
          ) : (
            <>
              <p role="status">{error || "Connecting…"}</p>
              {error && <button onClick={() => void refresh()}>Retry</button>}
            </>
          )}
        </FrostedCard>
      </section>
    </main>
  );
}
