import type { CollectionEntry } from "astro:content";
import type { Language } from "@muthonews/i18n";

export type { Language } from "@muthonews/i18n";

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
  // Root-level title and description are legacy English fields. Don't use them
  // as a fallback for Bengali entries; shared article metadata can use roots.
  const legacyEnglishTitle = data.defaultLanguage === "en" ? data.title : "";
  const legacyEnglishDescription = data.defaultLanguage === "en" ? data.description : "";
  return {
    title: requested.title || fallback.title || legacyEnglishTitle,
    description: requested.description || fallback.description || legacyEnglishDescription,
    content: requested.content || fallback.content,
    category: requested.category ?? fallback.category ?? data.category,
    image: requested.image ?? fallback.image ?? data.cover,
    tags: requested.tags ?? fallback.tags ?? data.tags ?? [],
    authors: requested.authors ?? fallback.authors ?? data.authors,
  };
}
