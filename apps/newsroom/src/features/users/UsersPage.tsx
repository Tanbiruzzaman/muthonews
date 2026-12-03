import { useEffect, useState, type FormEvent } from "react";
import type { User } from "../../types/auth";
import { apiClient } from "../../services/api-client";
import { Button, Card, DataTable, Pagination, SearchInput, StatusBadge, Toast } from "../../components/ui/primitives";
import { Can } from "../auth/Can";

type UserRow = { id: string; username: string; email: string; status: string; createdAt: string; lastLoginAt: string | null; roles: { role: { id: string; name: string } }[] };
type UserPage = { items: UserRow[]; page: number; limit: number; total: number; pages: number };
type Role = { id: string; name: string };
const statuses = ["ACTIVE", "INACTIVE", "BLOCKED"] as const;

export default function UsersPage({ currentUser, onOpenUser }: { currentUser: User; onOpenUser: (id: string) => void }) {
  const [q, setQ] = useState(""); const [status, setStatus] = useState(""); const [roleId, setRoleId] = useState("");
  const [page, setPage] = useState(1); const [result, setResult] = useState<UserPage | null>(null); const [roles, setRoles] = useState<Role[]>([]);
  const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [creating, setCreating] = useState(false); const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ username: "", email: "", password: "" });
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ page: String(page), limit: "20" });
      if (q.trim()) params.set("q", q.trim()); if (status) params.set("status", status); if (roleId) params.set("roleId", roleId);
      void apiClient.get<UserPage>(`/users?${params}`).then((value) => { if (live) { setResult(value); setError(""); } }).catch((reason: Error) => { if (live) setError(reason.message); });
    }, 200);
    return () => { live = false; window.clearTimeout(timer); };
  }, [q, status, roleId, page]);
  useEffect(() => { if (currentUser.permissions.includes("role.view")) void apiClient.get<Role[]>("/roles").then(setRoles).catch(() => setRoles([])); }, [currentUser.permissions]);
  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const created = await apiClient.post<UserRow>("/users", form);
      setCreating(false); setForm({ username: "", email: "", password: "" }); setPage(1); setQ(""); setNotice("User created.");
      onOpenUser(created.id);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not create user."); } finally { setBusy(false); }
  }
  return <Can permission="user.view" user={currentUser} fallback={<Card><p role="alert">You do not have permission to view users.</p></Card>}><div className="users-page">
    <div className="page-heading"><div><h1>User management</h1><p>Manage user accounts, roles, authors, and security.</p></div><Can permission="user.create" user={currentUser}><Button className="button-primary" onClick={() => setCreating((value) => !value)}>{creating ? "Cancel" : "Create user"}</Button></Can></div>
    {creating && <Card className="user-create-card"><h2>Create user</h2><form className="user-create-form" onSubmit={(event) => void createUser(event)}><label>Username<input required minLength={1} maxLength={80} value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })}/></label><label>Email<input required type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })}/></label><label>Temporary password<input required minLength={12} type="password" autoComplete="new-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })}/></label><Button className="button-primary" type="submit" disabled={busy}>{busy ? "Creating…" : "Create account"}</Button></form></Card>}
    <Card className="users-toolbar"><SearchInput aria-label="Search users" placeholder="Search username or email" value={q} onChange={(event) => { setQ(event.target.value); setPage(1); }}/><label>Status<select aria-label="Filter by status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="">All statuses</option>{statuses.map((value) => <option key={value} value={value}>{value[0] + value.slice(1).toLowerCase()}</option>)}</select></label>{currentUser.permissions.includes("role.view") && <label>Role<select aria-label="Filter by role" value={roleId} onChange={(event) => { setRoleId(event.target.value); setPage(1); }}><option value="">All roles</option>{roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select></label>}<span className="users-total">{result?.total ?? "…"} users</span></Card>
    {error && <p className="form-error" role="alert">{error}</p>}
    <DataTable headers={["User", "Email", "Roles", "Status", "Last sign in", ""]} empty={result ? "No users match these filters." : "Loading users…"}>
      {result?.items.map((item) => <tr key={item.id}><td><button className="user-name-link" onClick={() => onOpenUser(item.id)}>{item.username}</button></td><td>{item.email}</td><td>{item.roles.map(({ role }) => role.name).join(", ") || "—"}</td><td><StatusBadge>{item.status}</StatusBadge></td><td>{item.lastLoginAt ? new Date(item.lastLoginAt).toLocaleString() : "Never"}</td><td><Button onClick={() => onOpenUser(item.id)} aria-label={`View ${item.username}`}>View</Button></td></tr>)}
    </DataTable>
    {result && result.pages > 1 && <Pagination page={result.page} pages={result.pages} onPage={setPage}/>}
    {notice && <Toast message={notice} onClose={() => setNotice("")}/ >}
  </div></Can>;
}
