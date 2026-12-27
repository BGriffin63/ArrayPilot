import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { callApi, getCsrfFromCookie } from "../../api";
import type { ServerRecord } from "../../types";
import { FrostedCard } from "../FrostedCard";

type Check = { kind: "Docker" | "VM" | "Plugin"; name: string; status: "ready" | "missing" | "unverified" };
type Run = { id: string; phase: string; updatedAt: string; events: Array<{ at: string; message: string }>; checks: Check[] };
type Status = { disabledReason: string | null; busy: boolean; run: Run | null };
type Startup = { checks: Check[]; vmStates: Array<{ name: string; running: boolean }> | null; limitations: string[] };
type Storage = { state: string; capacity: { used: string; total: string }; alerts: string[] };

const labels: Record<string, string> = {
  preflight: "Running preflight", stopping: "Stopping array", rebooting: "Waiting for a new boot",
  starting: "Starting array", verifying: "Verifying startup", succeeded: "Verified",
  attention: "Needs attention", failed: "Preflight failed",
};

function StartupRows({ checks }: { checks: Check[] }) {
  if (!checks.length) return <p>No startup items in this report.</p>;
  return <ul className="maintenance-list">{checks.map((item) => (
    <li key={`${item.kind}:${item.name}`}>
      <span>{item.kind} · {item.name}</span>
      <strong data-state={item.status}>{item.status === "ready" ? (item.kind === "Plugin" ? "Registered" : "Running") : item.status === "missing" ? "Not ready" : "Unverified"}</strong>
    </li>
  ))}</ul>;
}

export function ManagementPanel({ server, onClose }: { server: ServerRecord; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const base = `/api/servers/${encodeURIComponent(server.id)}/maintenance`;
  const [status, setStatus] = useState<Status | null>(null);
  const [startup, setStartup] = useState<Startup | null>(null);
  const [storage, setStorage] = useState<Storage | null>(null);
  const [preview, setPreview] = useState<{ id: string; checks: Check[] } | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [statusError, setStatusError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let refreshId: number;
    async function refresh() {
      try {
        setStatus(await callApi<Status>(base, { signal: controller.signal }));
        setStatusError("");
      } catch (failure) {
        if (!controller.signal.aborted) setStatusError(failure instanceof Error ? failure.message : "Cannot load maintenance status.");
      } finally {
        if (!controller.signal.aborted) refreshId = window.setTimeout(() => void refresh(), 4_000);
      }
    }
    void refresh();
    return () => { controller.abort(); window.clearTimeout(refreshId); };
  }, [base]);

  async function run(action: () => Promise<void>) {
    setPending(true);
    setError("");
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Maintenance request failed."); }
    finally { setPending(false); }
  }

  function post<T>(route: string, body?: unknown) {
    return callApi<T>(`${base}/${route}`, {
      method: "POST", timeoutMs: 30_000, headers: { "x-csrf-token": getCsrfFromCookie() ?? "" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  return (
    <dialog className="dialog dialog--closable management-dialog" aria-labelledby="management-title" ref={dialog}
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <button className="dialog-close-icon" type="button" aria-label="Close management" onClick={onClose}><X size={16} /></button>
      <div className="dialog-header">
        <h2 id="management-title">Management</h2>
        <p className="dialog-subtitle">{server.name}</p>
      </div>
      {statusError && <p role="alert">Status unavailable: {statusError}</p>}
      {error && <p role="alert">{error}</p>}
      {pending && <p role="status">Running check…</p>}
      <FrostedCard>
        <h3>Startup readiness</h3>
        <p>Check the current state of configured startup workloads.</p>
        <button type="button" className="secondary" disabled={pending || status?.busy} onClick={() => void run(async () => {
          setStartup(null);
          setStartup(await callApi<Startup>(`${base}/startup`, { timeoutMs: 25_000 }));
        })}>Check startup</button>
        {startup && <>
          <StartupRows checks={startup.checks} />
          {startup.limitations.map((entry) => <p key={entry}><small>{entry}</small></p>)}
          {startup.limitations.some((entry) => entry.startsWith("VM")) && Boolean(startup.vmStates?.length) && (
            <ul className="maintenance-list" aria-label="Current VM states">{startup.vmStates?.map((vm) => <li key={vm.name}><span>{vm.name}</span><span>{vm.running ? "Running" : "Not running"}</span></li>)}</ul>
          )}
        </>}
      </FrostedCard>
      <FrostedCard>
        <h3>Storage health</h3>
        <p>Check array state, capacity, parity and reported disk errors.</p>
        <button type="button" className="secondary" disabled={pending || status?.busy} onClick={() => void run(async () => {
          setStorage(null);
          setStorage(await callApi<Storage>(`${base}/storage`, { timeoutMs: 35_000 }));
        })}>Check storage</button>
        {storage && <div role="status">
          <p>{storage.state} · {storage.capacity.used} used of {storage.capacity.total}</p>
          {storage.alerts.length ? <ul>{storage.alerts.map((alert) => <li key={alert}>{alert}</li>)}</ul> : <p>No issues reported in this check.</p>}
        </div>}
      </FrostedCard>
      <FrostedCard>
        <h3>Full reboot</h3>
        <p>Stop the array, reboot the host, start the array, then verify startup workloads. This interrupts shares, Docker and VMs.</p>
        {!status && <p>Checking availability…</p>}
        {status?.disabledReason && <p>{status.disabledReason} <a className="url-link" href="https://github.com/BGriffin63/ArrayPilot/blob/main/docs/maintenance.md" target="_blank" rel="noreferrer">Controller setup</a></p>}
        {status && !status.disabledReason && (
          <button type="button" className="secondary" disabled={pending || status.busy || Boolean(statusError)} onClick={() => void run(async () => {
            setPreview(null); setConfirmation("");
            setPreview(await post<{ id: string; checks: Check[] }>("preflight"));
          })}>Run reboot preflight</button>
        )}
        {preview && !status?.busy && <form onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const next = await post<Run>("reboot", { confirmation, id: preview.id });
            setStatus({ disabledReason: null, busy: true, run: next });
            setPreview(null); setConfirmation("");
          });
        }}>
          <h4>Expected after restart</h4>
          <StartupRows checks={preview.checks} />
          <label>Type {server.name} to confirm
            <input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" />
          </label>
          <div className="actions">
            <button type="button" className="secondary" onClick={() => setPreview(null)}>Cancel</button>
            <button type="submit" disabled={pending || Boolean(statusError) || confirmation !== server.name}>Reboot {server.name}</button>
          </div>
        </form>}
        {status?.run && <div className="maintenance-run">
          <p role="status"><strong>{labels[status.run.phase] ?? status.run.phase}</strong></p>
          <ol className="maintenance-events">{status.run.events.map((event, index) => <li key={`${event.at}:${index}`}><small>{new Date(event.at).toLocaleTimeString()}</small> {event.message}</li>)}</ol>
          {status.run.checks.length > 0 && <StartupRows checks={status.run.checks} />}
        </div>}
      </FrostedCard>
    </dialog>
  );
}
