import { useEffect, useMemo, useState } from "react";
import { apiClient } from "../../services/api-client";
import { Button, Card, EmptyState } from "../../components/ui/primitives";

const types = ["articles", "categories", "authors", "media", "users", "menus", "homepage"] as const;
type Type = typeof types[number];
type Item = { id: string; href: string; title?: string | null; name?: string | null; username?: string; originalFilename?: string; englishName?: string; summary?: string | null; slug?: string; type?: string; matchedLabels?: string };
type Response = { results: Partial<Record<Type, { items: Item[]; page: number; limit: number; total: number; pages: number }>> };
function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const parts = text.split(new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "ig"));
  return <>{parts.map((part, index) => part.toLowerCase() === query.toLowerCase() ? <mark key={index}>{part}</mark> : part)}</>;
}
export default function SearchPage({ initialQuery = "" }: { initialQuery?: string }) {
  const [query, setQuery] = useState(initialQuery); const [debounced, setDebounced] = useState(initialQuery); const [selected, setSelected] = useState<Type[]>([...types]);
  const [page, setPage] = useState(1); const [data, setData] = useState<Response | null>(null); const [loading, setLoading] = useState(false); const [error, setError] = useState("");
  useEffect(() => { setQuery(initialQuery); setDebounced(initialQuery); }, [initialQuery]);
  useEffect(() => { const timer = window.setTimeout(() => setDebounced(query.trim()), 300); return () => window.clearTimeout(timer); }, [query]);
  useEffect(() => { setPage(1); }, [debounced, selected]);
  useEffect(() => {
    let active = true;
    if (!debounced) { setData(null); setLoading(false); return () => { active = false; }; }
    setLoading(true); setError("");
    const params = new URLSearchParams({ q: debounced, types: selected.join(","), page: String(page), limit: "10" });
    void apiClient.get<Response>(`/search?${params}`).then((result) => { if (active) setData(result); }).catch((err: Error) => { if (active) setError(err.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [debounced, selected, page]);
  const groups = useMemo(() => types.flatMap((type) => { const group = data?.results[type]; return group?.total ? [{ type, ...group }] : []; }), [data]);
  function toggle(type: Type) { setSelected((current) => current.includes(type) ? current.filter((item) => item !== type) : [...current, type]); }
  return <section className="search-page">
    <div className="page-heading"><div><h1>Global search</h1><p>Search content and tools you can access.</p></div></div>
    <Card className="search-panel"><label className="search-input-label">Search all modules<input autoFocus type="search" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") setDebounced(query.trim()); }} placeholder="Articles, people, media…" /></label>
      <fieldset className="search-filters"><legend>Filter by type</legend>{types.map((type) => <label key={type}><input type="checkbox" checked={selected.includes(type)} onChange={() => toggle(type)} />{type[0]!.toUpperCase() + type.slice(1)}</label>)}</fieldset>
    </Card>
    {loading && <p className="search-status" role="status">Searching…</p>}{error && <div className="form-error" role="alert">{error}</div>}
    {!debounced && <EmptyState title="Start searching" description="Enter a query to search across the modules available to you." />}
    {debounced && !loading && !error && groups.length === 0 && <EmptyState title="No results found" description={`No results matched “${debounced}”. Try another search or resource type.`} />}
    <div className="search-groups">{groups.map((group) => <section key={group.type} className="search-group"><h2>{group.type[0]!.toUpperCase() + group.type.slice(1)} <small>{group.total}</small></h2>{group.items.map((item) => {
      const title = item.title || item.name || item.username || item.englishName || item.originalFilename || item.type || "Untitled";
      return <a className="search-result" href={item.href} key={item.id}><b><Highlight text={title} query={debounced}/></b>{item.slug && <small><Highlight text={item.slug} query={debounced}/></small>}{item.matchedLabels && <small><Highlight text={item.matchedLabels} query={debounced}/></small>}{item.summary && <p><Highlight text={item.summary.slice(0, 180)} query={debounced}/></p>}{item.originalFilename && item.title && <small>{item.originalFilename}</small>}</a>;
    })}{group.pages > 1 && <div className="search-pagination"><Button disabled={group.page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous</Button><span>Page {group.page} of {group.pages}</span><Button disabled={group.page >= group.pages} onClick={() => setPage((value) => value + 1)}>Next</Button></div>}</section>)}</div>
  </section>;
}
