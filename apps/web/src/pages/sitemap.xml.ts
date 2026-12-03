import type { APIRoute } from "astro";
import { allPublicArticles, publicList, type PublicAuthor, type PublicCategory } from "@/lib/public-api";

export const GET: APIRoute = async ({ site }) => {
  const [articlesEn, articlesBn, categories, authors, pages] = await Promise.all([
    allPublicArticles("en"), allPublicArticles("bn"),
    publicList<PublicCategory>("categories?lang=en"),
    publicList<PublicAuthor>("authors?lang=en"),
    publicList<{ slug: string }>("pages"),
  ]);
  const urls = [
    ...articlesEn.map((article) => new URL(`/en/article/${article.slug}/`, site).href),
    ...articlesBn.map((article) => new URL(`/bn/article/${article.slug}/`, site).href),
    ...categories.flatMap((category) => ["en", "bn"].map((lang) => new URL(`/${lang}/category/${category.slug}/`, site).href)),
    ...authors.flatMap((author) => ["en", "bn"].map((lang) => new URL(`/${lang}/author/${author.slug}/`, site).href)),
    ...pages.flatMap((page) => ["en", "bn"].map((lang) => new URL(`/${lang}/page/${page.slug}/`, site).href)),
  ];
  const escapeXml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((url) => `<url><loc>${escapeXml(url)}</loc></url>`).join("")}</urlset>`, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=300" } });
};
