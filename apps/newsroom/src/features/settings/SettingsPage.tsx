import { useEffect, useState } from "react";
import { apiClient } from "../../services/api-client";
import { Button, Card, Toast } from "../../components/ui/primitives";

const sections = ["general", "branding", "localization", "seo", "publishing", "media", "security", "notifications", "audit", "api"] as const;
type Settings = Record<(typeof sections)[number], Record<string, unknown>>;
const labels: Record<string, string> = { general: "General", branding: "Branding", localization: "Localization", seo: "SEO", publishing: "Publishing", media: "Media", security: "Security", notifications: "Notifications", audit: "Audit", api: "API" };
const humanize = (key: string) => key.replace(/([A-Z])/g, " $1").replace(/^./, (letter) => letter.toUpperCase());
const stringify = (value: unknown) => typeof value === "string" ? value : typeof value === "boolean" ? String(value) : JSON.stringify(value);
export default function SettingsPage() {
  const [settings, setSettings] = useState<Settings | null>(null); const [section, setSection] = useState<(typeof sections)[number]>("general");
  const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { void apiClient.get<Settings>("/settings").then(setSettings).catch((reason: Error) => setError(reason.message)); }, []);
  function update(key: string, raw: string, type: string) {
    if (!settings) return;
    let next: unknown = raw;
    try { if (type === "boolean") next = raw === "true"; else if (type === "number") next = Number(raw); else if (type === "json") next = JSON.parse(raw); } catch { /* keep text visible until save reports a clear validation issue */ }
    setSettings({ ...settings, [section]: { ...settings[section], [key]: next } });
  }
  async function save() { if (!settings) return; setBusy(true); setError(""); setNotice(""); try { const result = await apiClient.patch<Settings>("/settings", { [section]: settings[section] }); setSettings(result); setNotice(`${labels[section]} settings saved.`); } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to save settings."); } finally { setBusy(false); } }
  if (!settings) return <Card><p role="status">{error || "Loading settings…"}</p></Card>;
  return <div className="settings-layout"><div className="settings-sections" role="tablist" aria-label="Settings sections">{sections.map((name) => <button key={name} role="tab" aria-selected={section === name} className={section === name ? "settings-tab active" : "settings-tab"} onClick={() => setSection(name)}>{labels[name]}</button>)}</div><Card className="settings-card"><div className="page-heading"><div><h2>{labels[section]}</h2><p>Update platform configuration. Changes are recorded in the audit log.</p></div><Button className="button-primary" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save changes"}</Button></div><div className="settings-fields">{Object.entries(settings[section]).map(([key, value]) => {
    const type = typeof value === "boolean" ? "boolean" : typeof value === "number" ? "number" : typeof value === "string" ? "text" : "json";
    return <label className="settings-field" key={key}><span>{humanize(key)}</span>{type === "boolean" ? <input type="checkbox" checked={value as boolean} onChange={(event) => update(key, String(event.target.checked), type)}/> : type === "json" ? <textarea rows={4} value={stringify(value)} onChange={(event) => update(key, event.target.value, type)} aria-describedby={`${key}-help`}/> : <input type={key.toLowerCase().includes("email") ? "email" : type} value={String(value)} onChange={(event) => update(key, event.target.value, type)}/ >}{type === "json" && <small id={`${key}-help`}>Enter valid JSON.</small>}</label>;
  })}</div>{notice && <Toast message={notice} onClose={() => setNotice("")}/ >}{error && <p role="alert" className="form-error">{error}</p>}</Card></div>;
}
