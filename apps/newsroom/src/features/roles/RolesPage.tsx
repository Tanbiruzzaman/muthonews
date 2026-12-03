import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { User } from "../../types/auth";
import { apiClient } from "../../services/api-client";
import { Button, Card, DataTable, StatusBadge, Toast } from "../../components/ui/primitives";
import { Can } from "../auth/Can";
import "./roles.css";

type Permission = { id: string; name: string; description: string | null };
type Role = { id: string; name: string; description: string | null; status: string; permissions: { permission: Permission }[]; _count?: { users: number } };
const categories: Record<string, string> = { user: "Users", role: "Roles", permission: "Permissions", author: "Authors", article: "Articles", category: "Categories", media: "Media", settings: "Settings", logs: "Audit Logs" };
const permissionCategory = (name: string) => categories[name.split(".")[0]] ?? "Other";

export default function RolesPage({ user, roleId, mode, onOpen, onBack }: { user: User; roleId?: string; mode: "list" | "detail" | "matrix"; onOpen: (id: string) => void; onBack: () => void }) {
  const [roles, setRoles] = useState<Role[]>([]); const [permissions, setPermissions] = useState<Permission[]>([]); const [selected, setSelected] = useState<Role | null>(null);
  const [name, setName] = useState(""); const [description, setDescription] = useState(""); const [creating, setCreating] = useState(false); const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [busy, setBusy] = useState(false);
  const grouped = useMemo(() => permissions.reduce<Record<string, Permission[]>>((acc, p) => { const group = permissionCategory(p.name); (acc[group] ??= []).push(p); return acc; }, {}), [permissions]);
  async function load() {
    try { const result = await apiClient.get<Role[]>("/roles"); setRoles(result); if (roleId) { const role = await apiClient.get<Role>(`/roles/${roleId}`); setSelected(role); setName(role.name); setDescription(role.description ?? ""); } if (user.permissions.includes("permission.view")) setPermissions(await apiClient.get<Permission[]>("/permissions")); setError(""); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not load roles."); }
  }
  useEffect(() => { void load(); }, [roleId, mode]);
  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try { if (selected) await apiClient.patch(`/roles/${selected.id}`, { name, description: description || null }); else { const role = await apiClient.post<Role>("/roles", { name, description: description || null }); onOpen(role.id); } setNotice("Role saved."); setCreating(false); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save role."); } finally { setBusy(false); }
  }
  async function setPermission(permission: Permission, checked: boolean) {
    if (!selected) return; setBusy(true); setError("");
    try { if (checked) await apiClient.post(`/roles/${selected.id}/permissions/${permission.id}`); else await apiClient.request(`/roles/${selected.id}/permissions/${permission.id}`, { method: "DELETE" }); await load(); setNotice("Permissions updated."); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update permissions."); } finally { setBusy(false); }
  }
  async function setStatus(action: "block" | "unblock") { if (!selected) return; try { await apiClient.post(`/roles/${selected.id}/${action}`); await load(); setNotice(`Role ${action === "block" ? "blocked" : "unblocked"}.`); } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not change role status."); } }
  async function deleteRole() { if (!selected || !window.confirm(`Delete role “${selected.name}”?`)) return; try { await apiClient.request(`/roles/${selected.id}`, { method: "DELETE" }); setNotice("Role deleted."); onBack(); } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not delete role."); } }
  if (!user.permissions.includes("role.view") && mode !== "matrix") return <Can permission="role.view" user={user}><></></Can>;
  return <div className="roles-page">
    <div className="page-heading"><div><h1>{mode === "matrix" ? "Permission matrix" : selected ? selected.name : "Roles"}</h1><p>{mode === "matrix" ? "Compare effective permissions across roles." : selected ? "Manage role details and assigned permissions." : "Manage roles and their access to newsroom features."}</p></div><div className="heading-actions">{mode !== "list" && <Button onClick={onBack}>Back to roles</Button>}<Can permission="role.create" user={user}>{mode === "list" && <Button className="button-primary" onClick={() => setCreating((v) => !v)}>{creating ? "Cancel" : "Create role"}</Button>}</Can></div></div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {creating && <Card><h2>Create role</h2><form className="role-form" onSubmit={(e) => void save(e)}><label>Name<input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)}/></label><label>Description<textarea value={description} onChange={(e) => setDescription(e.target.value)}/></label><Button className="button-primary" disabled={busy}>Create role</Button></form></Card>}
    {mode === "list" && <Card><DataTable headers={["Name", "Description", "Status", "Users", "Actions"]} empty="No roles found.">{roles.map((role) => <tr key={role.id}><td><button className="user-name-link" onClick={() => onOpen(role.id)}>{role.name}</button></td><td>{role.description || "—"}</td><td><StatusBadge>{role.status}</StatusBadge></td><td>{role._count?.users ?? 0}</td><td><Button onClick={() => onOpen(role.id)}>Edit</Button></td></tr>)}</DataTable><div className="matrix-link"><Can permission="permission.view" user={user}><Button onClick={() => onOpen("matrix")}>View permission matrix</Button></Can></div></Card>}
    {mode === "detail" && selected && <><Can permission="role.edit" user={user}><Card><h2>Role details</h2><form className="role-form" onSubmit={(e) => void save(e)}><label>Name<input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)}/></label><label>Description<textarea value={description} onChange={(e) => setDescription(e.target.value)}/></label><Button className="button-primary" disabled={busy}>Save changes</Button></form></Card></Can><Card><div className="role-section-title"><h2>Permissions</h2><span>{selected.permissions.length} assigned</span></div>{Object.entries(grouped).map(([group, items]) => <section className="permission-group" key={group}><h3>{group}</h3><div className="permission-grid">{items.map((permission) => <label className="permission-option" key={permission.id}><input type="checkbox" checked={selected.permissions.some(({ permission: current }) => current.id === permission.id)} disabled={busy || !user.permissions.includes("permission.assign")} onChange={(e) => void setPermission(permission, e.target.checked)}/><span><b>{permission.name}</b>{permission.description && <small>{permission.description}</small>}</span></label>)}</div></section>)}</Card><Card className="role-actions"><h2>Role status and deletion</h2><Can permission="role.edit" user={user}><Button onClick={() => void setStatus(selected.status === "BLOCKED" ? "unblock" : "block")}>{selected.status === "BLOCKED" ? "Unblock role" : "Block role"}</Button></Can><Can permission="role.delete" user={user}><Button className="button-danger" onClick={() => void deleteRole()}>Delete role</Button></Can></Card></>}
    {mode === "matrix" && <Card className="matrix-card"><div className="matrix-scroll"><table className="permission-matrix"><thead><tr><th>Permission</th>{roles.map((role) => <th key={role.id}>{role.name}</th>)}</tr></thead><tbody>{Object.entries(grouped).flatMap(([group, items]) => [<tr className="matrix-category" key={`group-${group}`}><th colSpan={roles.length + 1}>{group}</th></tr>, ...items.map((permission) => <tr key={permission.id}><th>{permission.name}</th>{roles.map((role) => <td key={role.id} aria-label={`${role.name}: ${role.permissions.some(({ permission: p }) => p.id === permission.id) ? "granted" : "not granted"}`}>{role.status === "ACTIVE" && role.permissions.some(({ permission: p }) => p.id === permission.id) ? "✓" : "—"}</td>)}</tr>)])}</tbody></table></div></Card>}
    {notice && <Toast message={notice} onClose={() => setNotice("")}/>}
  </div>;
}
