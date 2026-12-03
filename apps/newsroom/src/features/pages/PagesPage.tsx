import { useEffect, useMemo, useState } from "react";
import type { User } from "../../types/auth";
import { apiClient } from "../../services/api-client";
import { Button, Card, SearchInput } from "../../components/ui/primitives";

type PageStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";
type PageRecord = { id: string; slug: string; titleBn: string; titleEn: string; contentBn: string; contentEn: string; summaryBn?: string | null; summaryEn?: string | null; seoTitleBn?: string | null; seoTitleEn?: string | null; seoDescriptionBn?: string | null; seoDescriptionEn?: string | null; status: PageStatus; updatedAt: string };
type MediaItem = { id: string; publicUrl: string; originalFilename: string };
const blank = (): PageRecord => ({ id: "", slug: "", titleBn: "", titleEn: "", contentBn: "", contentEn: "", status: "DRAFT", updatedAt: "" });
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
function previewHtml(source: string) {
  return source.split(/\n\s*\n/).map(block => {
    const heading = /^(#{1,6})\s+(.+)$/.exec(block);
    const tag = heading ? `h${heading[1].length}` : "p";
    let html = escapeHtml(heading ? heading[2] : block).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\*(.+?)\*/g, "<em>$1</em>");
    html = html.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_match, alt: string, url: string) => {
      const safeUrl = /^(https?:\/\/|\/api\/v1\/media-files\/)/.test(url) ? escapeHtml(url) : "";
      return safeUrl ? `<img src="${safeUrl}" alt="${alt}" style="max-width:100%"/>` : escapeHtml(`![${alt}](${url})`);
    });
    return `<${tag}>${html.replaceAll("\n", "<br>")}</${tag}>`;
  }).join("");
}
export default function PagesPage({ user: _user }: { user: User }) {
  const [items, setItems] = useState<PageRecord[]>([]); const [page, setPage] = useState<PageRecord>(blank());
  const [query, setQuery] = useState(""); const [statusFilter, setStatusFilter] = useState(""); const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const [media, setMedia] = useState<MediaItem[]>([]); const [preview, setPreview] = useState<"en" | "bn" | null>(null);
  async function load() { setItems((await apiClient.get<{ items: PageRecord[] }>("/pages")).items); }
  useEffect(() => { void Promise.all([load(), apiClient.get<{ items: MediaItem[] }>("/media?status=ACTIVE&mediaType=IMAGE&limit=100").then(x => setMedia(x.items))]).catch(e => setError(e.message)); }, []);
  const shown = useMemo(() => items.filter(x => (!statusFilter || x.status === statusFilter) && `${x.slug} ${x.titleEn} ${x.titleBn}`.toLowerCase().includes(query.toLowerCase())), [items, query, statusFilter]);
  function change<K extends keyof PageRecord>(key: K, value: PageRecord[K]) { setPage(current => ({ ...current, [key]: value })); }
  async function save() { setError(""); setNotice(""); try { const saved = page.id ? await apiClient.patch<PageRecord>(`/pages/${page.id}`, page) : await apiClient.post<PageRecord>("/pages", page); setPage(saved); await load(); setNotice(saved.status === "PUBLISHED" ? "Page published." : "Draft saved."); } catch (e) { setError(e instanceof Error ? e.message : "Could not save page."); } }
  async function archive() { if (!page.id) return; setError(""); try { await apiClient.request(`/pages/${page.id}`, { method: "DELETE" }); setPage(blank()); await load(); setNotice("Page archived."); } catch (e) { setError(e instanceof Error ? e.message : "Could not archive page."); } }
  function insertImage(language: "en" | "bn", mediaId: string) { const item = media.find(x => x.id === mediaId); if (!item) return; const key = language === "en" ? "contentEn" : "contentBn"; const current = page[key]; change(key, `${current}${current.trim() ? "\n\n" : ""}![${item.originalFilename}](${item.publicUrl})`); }
  return <div className="pages-admin"><div className="page-heading"><div><h1>Pages</h1><p>Static bilingual content. Pages do not require authors, categories, or article metadata.</p></div><Button className="button-primary" onClick={() => { setPage(blank()); setPreview(null); }}>New page</Button></div>
    {error && <p role="alert" className="form-error">{error}</p>}{notice && <p role="status">{notice}</p>}
    <Card><div className="pages-filters"><SearchInput aria-label="Search pages" placeholder="Search titles or slugs" value={query} onChange={e => setQuery(e.target.value)}/><label>Filter status <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}><option value="">All statuses</option><option value="DRAFT">Draft</option><option value="PUBLISHED">Published</option><option value="ARCHIVED">Archived</option></select></label></div>
      {shown.map(item => <p key={item.id}><button className="user-name-link" onClick={() => { setPage(item); setPreview(null); }}>{item.titleEn || item.slug}</button> · <span>{item.status}</span> · <span lang="bn">{item.titleBn}</span> <Button onClick={() => { setPage(item); setPreview(null); }}>Edit</Button></p>)}{!shown.length && <p>No pages match this search.</p>}</Card>
    <Card><h2>{page.id ? "Edit page" : "New page"}</h2><label>Slug<input value={page.slug} onChange={e => change("slug", e.target.value)}/></label><label>Status<select value={page.status} onChange={e => change("status", e.target.value as PageStatus)}><option value="DRAFT">Draft</option><option value="PUBLISHED">Published</option><option value="ARCHIVED">Archived</option></select></label>
      {(["en", "bn"] as const).map(language => { const suffix = language === "en" ? "En" : "Bn"; const contentKey = language === "en" ? "contentEn" : "contentBn"; const titleKey = language === "en" ? "titleEn" : "titleBn"; const summaryKey = language === "en" ? "summaryEn" : "summaryBn"; const seoTitleKey = language === "en" ? "seoTitleEn" : "seoTitleBn"; const seoDescriptionKey = language === "en" ? "seoDescriptionEn" : "seoDescriptionBn"; return <section key={language} lang={language}><h3>{language === "en" ? "English" : "বাংলা"}</h3><label>Title<input value={page[titleKey]} onChange={e => change(titleKey, e.target.value)}/></label><label>Summary<textarea value={page[summaryKey] ?? ""} onChange={e => change(summaryKey, e.target.value)}/></label><div className="pages-editor-tools"><label>Insert image<select defaultValue="" onChange={e => insertImage(language, e.target.value)}><option value="">Choose approved image…</option>{media.map(m => <option key={m.id} value={m.id}>{m.originalFilename}</option>)}</select></label><Button type="button" onClick={() => setPreview(preview === language ? null : language)}>{preview === language ? "Edit content" : "Preview"}</Button></div>{preview === language ? <div className="page-content-preview prose" dangerouslySetInnerHTML={{ __html: previewHtml(page[contentKey]) }}/> : <label>Content (Markdown supported)<textarea rows={12} value={page[contentKey]} onChange={e => change(contentKey, e.target.value)}/></label>}<details><summary>SEO</summary><label>SEO title<input value={page[seoTitleKey] ?? ""} onChange={e => change(seoTitleKey, e.target.value)}/></label><label>SEO description<textarea value={page[seoDescriptionKey] ?? ""} onChange={e => change(seoDescriptionKey, e.target.value)}/></label></details></section>; })}
      <p>Pages have no author, category, or article workflow fields.</p><Button className="button-primary" onClick={() => void save()}>Save page</Button>{page.id && page.status !== "ARCHIVED" && <Button className="button-danger" onClick={() => void archive()}>Archive</Button>}
    </Card></div>;
}
