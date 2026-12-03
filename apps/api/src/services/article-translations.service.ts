import { prisma } from "../db/prisma.js";

export const DEFAULT_LANGUAGE = "en";

/** Returns the requested article translation, falling back to English when absent. */
export async function getArticleTranslation(articleId: string, languageCode: string) {
  const requested = await prisma.articleTranslation.findUnique({
    where: { articleId_languageCode: { articleId, languageCode } },
  });
  if (requested || languageCode === DEFAULT_LANGUAGE) return requested;
  return prisma.articleTranslation.findUnique({
    where: { articleId_languageCode: { articleId, languageCode: DEFAULT_LANGUAGE } },
  });
}
