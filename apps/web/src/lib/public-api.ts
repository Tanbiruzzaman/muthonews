const apiBase = import.meta.env.PUBLIC_API_URL ?? (import.meta.env.DEV ? "http://localhost:3001/api/v1" : "https://api.muthonews.com/api/v1");
const mediaOrigin = apiBase.replace(/\/api\/v1\/?$/, "");
export type PublicArticle = { title: string; summary: string | null; body: string; slug: string; alternates: Partial<Record<"en" | "bn", string>>; seoTitle: string | null; seoDescription: string | null; author: { slug: string; name: string; bio: string | null; avatar: string | null } | null; authors: { slug: string; name: string; bio: string | null; avatar: string | null }[]; categories: { slug: string; name: string }[]; featuredImage: { url: string; alt: string; caption: string | null; credit: string | null; width: number | null; height: number | null } | null; publishedAt: string | null; lastModified: string; language: string; fallback: { requested: string; served: string } | null };
export type PublicCategory = { slug: string; name: string; description: string | null };
export type PublicAuthor = { slug: string; name: string; bio: string | null; avatar: string | null; articleCount: number };
export async function publicApi<T>(path: string): Promise<T> {
  const response = await fetch(`${apiBase}/public/${path}`, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`Public API returned ${response.status} for ${path}`);
  return response.json() as Promise<T>;
}
function withAbsoluteMedia<T>(value: T): T {
  if (!value || typeof value !== "object") return value;
  const row = value as Record<string, any>;
  if (row.avatar && typeof row.avatar === "string" && row.avatar.startsWith("/")) row.avatar = new URL(row.avatar, mediaOrigin).href;
  if (row.featuredImage?.url?.startsWith("/")) row.featuredImage.url = new URL(row.featuredImage.url, mediaOrigin).href;
  if (Array.isArray(row.authors)) row.authors.forEach(withAbsoluteMedia);
  return value;
}
export async function allPublicArticles(lang: string): Promise<PublicArticle[]> {
  const first = await publicApi<{ items: PublicArticle[]; pages: number }>(`articles?lang=${lang}&limit=100`);
  const rest = await Promise.all(Array.from({ length: Math.max(0, first.pages - 1) }, (_, i) => publicApi<{ items: PublicArticle[] }>(`articles?lang=${lang}&limit=100&page=${i + 2}`)));
  return [...first.items, ...rest.flatMap((page) => page.items)].map(withAbsoluteMedia);
}
export async function publicList<T>(path: string): Promise<T[]> {
  return (await publicApi<{ items: T[] }>(path)).items.map(withAbsoluteMedia);
}
