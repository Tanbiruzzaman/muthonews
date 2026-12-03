import { render, type CollectionEntry } from "astro:content";
import { authorsHandler } from "@/lib/handlers/authors";
import { getTranslations } from "@muthonews/i18n";
import defaultImage from "@/assets/images/default-image.jpg";
import type { ArticleMeta, Meta } from "@/lib/types";
import { capitalizeFirstLetter } from "@/lib/utils/letter";
import { normalizeDate } from "@/lib/utils/date";
import { localizedArticle, type Language } from "@/lib/utils/localizedArticle";

type GetMetaCollection = CollectionEntry<"articles" | "views">;

const renderCache = new Map<string, any>();

export const getMeta = async (
  collection: GetMetaCollection,
  category?: string,
  language: Language = "en"
): Promise<Meta | ArticleMeta> => {
  try {
      const site = getTranslations(language).site;
      const collectionId = `${collection.collection}-${collection.id}-${language}`;

    if (collection.collection === "articles") {

      if (renderCache.has(collectionId)) {
        return renderCache.get(collectionId);
      }

      const { remarkPluginFrontmatter } = await render(collection);
      const localized = localizedArticle(collection, language);
      const authors = authorsHandler.getAuthors(localized.authors);

      const meta: ArticleMeta = {
        title: `${capitalizeFirstLetter(localized.title)} - ${site.title}`,
        metaTitle: `${capitalizeFirstLetter(localized.title)} - ${site.title}`,
        description: localized.description,
        ogImage: localized.image.src,
        ogImageAlt: collection.data.covert_alt || `${localized.title} - ${site.title}`,
        publishedTime: normalizeDate(collection.data.publishedTime),
        lastModified: remarkPluginFrontmatter.lastModified,
        authors: authors.map((author) => ({
          name: author.data.name,
          link: `${author.id}`,
        })),
        type: "article",
      }

      renderCache.set(collectionId, meta);

      return meta;
    }

    if (collection.collection === "views") {

      const cacheKey = category ? `${collectionId}-${category}` : collectionId;
      if (renderCache.has(cacheKey)) {
        return renderCache.get(cacheKey);
      }

      const isHome = collection.id === "home";
      const pageTitle = collection.id === "categories" && category
        ? capitalizeFirstLetter(category)
        : capitalizeFirstLetter(collection.data.title);
      const title = isHome ? site.title : `${pageTitle} - ${site.title}`;

      const meta: Meta = {
        title,
        metaTitle: title,
        description: isHome ? site.description : collection.data.description,
        ogImage: defaultImage.src,
        ogImageAlt: site.title,
        type: "website",
      };
      renderCache.set(cacheKey, meta);
      return meta;
    }

    throw new Error(`Invalid collection type: ${(collection as GetMetaCollection).collection}`);
  } catch (error) {
    console.error(`Error generating metadata for ${collection.id}:`, error);
    throw error;
  }
};
