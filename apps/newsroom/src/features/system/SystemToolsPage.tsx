import { useEffect, useState } from "react";
import { apiClient } from "../../services/api-client";
import { Button, Card, ConfirmDialog, Toast } from "../../components/ui/primitives";

const sections = ["Overview", "Environment", "Storage", "Event Queue", "Notification Queue", "Maintenance", "About"] as const;
type Section = typeof sections[number];
type Snapshot = Record<string, any>;
type Action = "cache" | "events" | "notifications" | "storage" | "maintenance";
const labels: Record<Action, string> = { cache: "Clear system cache", events: "Retry failed events", notifications: "Retry failed notifications", storage: "Recalculate storage usage", maintenance: "Save maintenance settings" };
const description: Record<Action, string> = { cache: "Clear the API settings cache. Continue?", events: "Queue all failed events for retry. Continue?", notifications: "Reset failed notification deliveries for retry. Continue?", storage: "Recalculate media and disk usage metrics. Continue?", maintenance: "Apply the maintenance mode settings shown below?" };
const bytes = (value: string | number | null | undefined) => {
  if (value == null) return "Unavailable";
  const bytesValue = BigInt(value);
  const gib = 1024n ** 3n;
  const whole = bytesValue / gib;
  const hundredths = (bytesValue % gib) * 100n / gib;
  return `${whole}.${hundredths.toString().padStart(2, "0")} GB`;
};
const humanize = (value: string) => value.replace(/([A-Z])/g, " $1").replace(/^./, (s) => s.toUpperCase());

export default function SystemToolsPage() {
  const [data, setData] = useState<Snapshot | null>(null); const [section, setSection] = useState<Section>("Overview");
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [confirm, setConfirm] = useState<Action | null>(null);
  const [maintenance, setMaintenance] = useState({ enabled: false, messageEn: "We’ll be back soon.", messageBn: "আমরা শীঘ্রই ফিরে আসব।", allowAdministrators: true, estimatedReturnAt: "", storageWarningPercent: 80 });
  async function refresh() {
    try { const next = await apiClient.get<Snapshot>("/system"); setData(next); setMaintenance({ enabled: next.maintenance.enabled, messageEn: next.maintenance.messageEn, messageBn: next.maintenance.messageBn, allowAdministrators: next.maintenance.allowAdministrators, estimatedReturnAt: next.maintenance.estimatedReturnAt ? next.maintenance.estimatedReturnAt.slice(0, 16) : "", storageWarningPercent: next.storage.warningThresholdPercent }); setError(""); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to load System Tools."); }
  }
  useEffect(() => { void refresh(); }, []);
  async function runAction(action: Action) {
    setConfirm(null); setBusy(true); setError(""); setNotice("");
    try {
      if (action === "cache") { await apiClient.post("/system/cache/clear"); setNotice("System cache cleared."); }
      if (action === "events") { const result = await apiClient.post<{ queued: number; remainingFailed: number }>("/system/events/retry"); setNotice(`${result.queued} failed event(s) queued; ${result.remainingFailed} failed event(s) remain.`); }
      if (action === "notifications") { const result = await apiClient.post<{ queued: number; remainingFailed: number }>("/system/notifications/retry"); setNotice(`${result.queued} notification(s) queued; ${result.remainingFailed} failed notification(s) remain.`); }
      if (action === "storage") { await apiClient.post("/system/storage/recalculate"); setNotice("Storage metrics recalculated."); }
      if (action === "maintenance") { await apiClient.patch("/system/maintenance", { ...maintenance, estimatedReturnAt: maintenance.estimatedReturnAt ? new Date(maintenance.estimatedReturnAt).toISOString() : null }); setNotice("Maintenance settings saved."); }
      await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "System action failed."); }
    finally { setBusy(false); }
  }
  if (!data) return <Card className="system-tools"><p role="status">{error || "Loading System Tools…"}</p></Card>;
  const health = data.health;
  const maintenanceField = (key: keyof typeof maintenance, value: string | boolean | number) => setMaintenance((current) => ({ ...current, [key]: value }));
  return <div className="system-tools">
    <div className="page-heading"><div><h1>System Tools</h1><p>Monitor service health and perform administrator maintenance.</p></div><Button disabled={busy} onClick={() => void refresh()}>Refresh</Button></div>
    <div className="settings-layout"><div className="settings-sections" role="tablist" aria-label="System Tools sections">{sections.map((name) => <button key={name} role="tab" aria-selected={section === name} className={section === name ? "settings-tab active" : "settings-tab"} onClick={() => setSection(name)}>{name}</button>)}</div>
      <Card className="system-card"><div className="system-heading"><h2>{section}</h2><span>Updated {new Date(data.environment.serverTime).toLocaleTimeString()}</span></div>
        {section === "Overview" && <><div className="system-grid">{Object.entries(health).map(([key, value]: [string, any]) => <div className="system-metric" key={key}><small>{humanize(key)}</small><b className={value?.status === "healthy" || value?.status === "reachable" ? "status-good" : "status-warn"}>{value?.status ?? "unknown"}</b>{value?.latencyMs !== undefined && <span>{value.latencyMs} ms</span>}{value?.version && <span>{value.version}</span>}{value?.uptimeSeconds !== undefined && <span>Uptime: {Math.floor(value.uptimeSeconds / 3600)}h {Math.floor((value.uptimeSeconds % 3600) / 60)}m</span>}{value?.lastTickAt && <span>Last tick: {new Date(value.lastTickAt).toLocaleString()}</span>}</div>)}</div><div className="system-grid">{[["Pending events", data.events.pending], ["Failed events", data.events.failed], ["Pending notifications", data.notifications.pending], ["Failed notifications", data.notifications.failed], ["Storage usage", data.storage.usagePercent == null ? "Unavailable" : `${data.storage.usagePercent}%`]].map(([label, value]) => <div className="system-metric" key={String(label)}><small>{label}</small><b>{String(value)}</b></div>)}</div></>}
        {section === "Environment" && <dl className="system-list">{Object.entries(data.environment).map(([key, value]) => <div key={key}><dt>{humanize(key)}</dt><dd>{String(value)}</dd></div>)}</dl>}
        {section === "Storage" && <><h3>Recorded media size</h3><div className="system-grid">{[["Database media bytes", bytes(data.storage.recordedMedia.mediaBytes)], ["Media files", data.storage.recordedMedia.mediaFiles]].map(([label, value]) => <div className="system-metric" key={String(label)}><small>{label}</small><b>{String(value)}</b></div>)}</div>{data.storage.recordedMedia.error && <p role="status">Media totals unavailable: {data.storage.recordedMedia.error}</p>}<h3>Filesystem metrics</h3><p>Actual filesystem availability for {data.storage.filesystem.path}; this is not Mutho News media usage.</p><div className="system-grid">{[["Filesystem available", bytes(data.storage.filesystem.availableBytes)], ["Filesystem total", bytes(data.storage.filesystem.totalBytes)], ["Filesystem used", data.storage.filesystem.usedPercent == null ? "Unavailable" : `${data.storage.filesystem.usedPercent}%`], ["Database size", bytes(data.storage.database.bytes)], ["Log table size", bytes(data.storage.logs.bytes)], ["Warning threshold", `${data.storage.warningThresholdPercent}%`]].map(([label, value]) => <div className="system-metric" key={String(label)}><small>{label}</small><b className={label === "Filesystem used" && data.storage.warning ? "status-warn" : ""}>{String(value)}</b></div>)}</div>{data.storage.filesystem.error && <p role="status">Filesystem metrics unavailable: {data.storage.filesystem.error}</p>}{data.storage.warning && <p className="system-warning">Filesystem usage is above the configured warning threshold.</p>}<Button disabled={busy} onClick={() => setConfirm("storage")}>Recalculate usage</Button></>}
        {section === "Event Queue" && <><div className="system-grid">{[["Pending", data.events.pending], ["Processing", data.events.processing], ["Failed", data.events.failed], ["Completed today", data.events.completedToday]].map(([label, value]) => <div className="system-metric" key={String(label)}><small>{label}</small><b>{String(value)}</b></div>)}</div><Button disabled={busy || !data.events.failed} onClick={() => setConfirm("events")}>Retry failed events</Button></>}
        {section === "Notification Queue" && <><div className="system-grid">{[["Pending", data.notifications.pending], ["Processing", data.notifications.processing], ["Failed", data.notifications.failed], ["Delivered today", data.notifications.deliveredToday]].map(([label, value]) => <div className="system-metric" key={String(label)}><small>{label}</small><b>{String(value)}</b></div>)}</div><Button disabled={busy || !data.notifications.failed} onClick={() => setConfirm("notifications")}>Retry failed notifications</Button></>}
        {section === "Maintenance" && <div className="system-form"><label><input type="checkbox" checked={maintenance.enabled} onChange={(event) => maintenanceField("enabled", event.target.checked)}/> Enable maintenance mode</label><label>English message<textarea rows={3} value={maintenance.messageEn} onChange={(event) => maintenanceField("messageEn", event.target.value)}/></label><label>Bengali message<textarea rows={3} value={maintenance.messageBn} onChange={(event) => maintenanceField("messageBn", event.target.value)}/></label><label><input type="checkbox" checked={maintenance.allowAdministrators} onChange={(event) => maintenanceField("allowAdministrators", event.target.checked)}/> Allow administrators on the public website</label><label>Estimated return time<input type="datetime-local" value={maintenance.estimatedReturnAt} onChange={(event) => maintenanceField("estimatedReturnAt", event.target.value)}/></label><label>Storage warning threshold (%)<input type="number" min="1" max="100" value={maintenance.storageWarningPercent} onChange={(event) => maintenanceField("storageWarningPercent", Number(event.target.value))}/></label><Button className="button-primary" disabled={busy} onClick={() => setConfirm("maintenance")}>Save maintenance settings</Button></div>}
        {section === "About" && <><dl className="system-list">{Object.entries(data.environment).map(([key, value]) => <div key={key}><dt>{humanize(key)}</dt><dd>{String(value)}</dd></div>)}</dl><Button disabled={busy} onClick={() => setConfirm("cache")}>Clear system cache</Button></>}
      </Card>
    </div>
    {error && <p role="alert" className="form-error">{error}</p>}{notice && <Toast message={notice} onClose={() => setNotice("")}/>}
    <ConfirmDialog open={Boolean(confirm)} title={confirm ? labels[confirm] : "Confirm"} description={confirm ? description[confirm] : ""} confirm={busy ? "Working…" : "Confirm"} cancel="Cancel" onConfirm={() => confirm && void runAction(confirm)} onClose={() => setConfirm(null)}/>
  </div>;
}
