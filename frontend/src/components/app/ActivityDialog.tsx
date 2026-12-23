import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { callApi } from "../../api";
import { FrostedCard } from "../FrostedCard";

type ActivityEvent = { timestamp: string; action: string; target: string; result: "ok" | "failed"; durationMs?: number };

export function ActivityDialog({ onClose }: { onClose: () => void }) {
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    callApi<{ events: ActivityEvent[] }>("/api/activity", { signal: controller.signal })
      .then(({ events }) => { setEvents(events); setError(""); })
      .catch((failure) => { if (!controller.signal.aborted) setError(failure.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [reload]);

  return (
    <div className="dialog-backdrop" role="dialog" aria-modal="true" aria-label="Activity history" onClick={onClose}>
      <div className="dialog settings-dialog dialog--closable" onClick={(event) => event.stopPropagation()}>
        <button className="dialog-close-icon" aria-label="Close activity" onClick={onClose}><X size={16} /></button>
        <div className="dialog-header"><h3>Activity history</h3><small>Recent management actions</small></div>
        <button className="secondary" onClick={() => setReload((value) => value + 1)} disabled={loading}>Refresh</button>
        {loading && <p role="status">Loading activity…</p>}
        {error && <p role="alert">{error}</p>}
        {!loading && !error && events.length === 0 && <p>No actions recorded yet.</p>}
        {!loading && !error && events.map((event, index) => (
          <FrostedCard key={`${event.timestamp}-${index}`}>
            <div className="row"><strong>{event.action.replace(":", " · ")}</strong><span>{event.result === "ok" ? "Succeeded" : "Failed"}</span></div>
            <div>{event.target}</div>
            <small>{new Date(event.timestamp).toLocaleString()}{event.durationMs !== undefined ? ` · ${event.durationMs} ms` : ""}</small>
          </FrostedCard>
        ))}
      </div>
    </div>
  );
}
