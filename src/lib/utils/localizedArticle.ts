import type { CollectionEntry } from "astro:content";

export type Language = "bn" | "en";
export function languageFromPath(pathname: string): Language {
  return pathname === "/bn" || pathname.startsWith("/bn/") ? "bn" : "en";
}
export function localizedPath(pathname: string, language = languageFromPath(pathname)) {
  const withoutLanguage = pathname.replace(/^\/(bn|en)(?=\/|$)/, "") || "/";
  return `/${language}${withoutLanguage === "/" ? "/" : withoutLanguage}`;
}
export const localizedCategoryTitle = (category: { data: { title: string; titleBn?: string; titleEn?: string } }, language: Language) =>
  language === "bn" ? category.data.titleBn || category.data.title : category.data.titleEn || category.data.title;
type Article = CollectionEntry<"articles">;

export function localizedArticle(article: Article, language: Language) {
  const { data } = article;
  const requested = data[language] ?? {};
  const fallback = data[data.defaultLanguage] ?? {};
  // Root-level fields are retained only for legacy English entries. New Bengali
  // default entries must fall back to their Bengali object, never English roots.
  const legacy = data.defaultLanguage === "en" ? {
    title: data.title, description: data.description, content: undefined,
    category: data.category, image: data.cover, tags: data.tags ?? [], authors: data.authors,
  } : {};
  return {
    title: requested.title || fallback.title || legacy.title,
    description: requested.description || fallback.description || legacy.description,
    content: requested.content || fallback.content || legacy.content,
    category: requested.category ?? fallback.category ?? legacy.category,
    image: requested.image ?? fallback.image ?? legacy.image,
    tags: requested.tags ?? fallback.tags ?? legacy.tags,
    authors: requested.authors ?? fallback.authors ?? legacy.authors,
  };
}
