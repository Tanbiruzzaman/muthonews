import rss from "@astrojs/rss";
import { allPublicArticles } from "@/lib/public-api";
import { getTranslations } from "@muthonews/i18n";
const site = getTranslations("en").site;

export async function GET(context) {
  const articles = await allPublicArticles("en");
  return rss({
    title: site.title,
    description: site.description,
    site: context.site,
    items: articles.map((article) => ({
      title: article.title,
      pubDate: article.publishedAt ? new Date(article.publishedAt) : new Date(),
      description: article.summary ?? "",
      link: `/en/article/${article.slug}/`,
    })),
  });
}
