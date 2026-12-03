import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, stat, unlink } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ArticleStatus, AuthorType, CategoryStatus, MediaStatus, MediaType, MenuType, PageStatus,
  PrismaClient, RecordStatus,
} from "@prisma/client";
import content from "./muthonews2-import.json" with { type: "json" };

const prisma = new PrismaClient();
const repo = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const sourceRoot = resolve(process.env.MUTHONEWS2_SOURCE ?? resolve(repo, "../muthonews2"));
const mediaRoot = resolve(process.env.MUTHO_MEDIA_STORAGE_PATH ?? fileURLToPath(new URL("../uploads", import.meta.url)));
const mustConfirm = process.argv.includes("--confirm-reset");

function stableUuid(value: string) {
  const bytes = createHash("sha256").update(`muthonews2:${value}`).digest("hex").slice(0, 32).split("");
  bytes[12] = "5";
  bytes[16] = ((parseInt(bytes[16]!, 16) & 3) | 8).toString(16);
  const hex = bytes.join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function mimeType(path: string) {
  switch (extname(path).toLowerCase()) {
    case ".jpg": case ".jpeg": return "image/jpeg";
    case ".png": return "image/png";
    case ".webp": return "image/webp";
    case ".avif": return "image/avif";
    default: throw new Error(`Unsupported source media type: ${path}`);
  }
}

async function main() {
  if (!mustConfirm) throw new Error("This operation resets content. Rerun with --confirm-reset after reviewing docs/muthonews2-migration.md.");
  const admin = await prisma.user.findFirst({
    where: { status: RecordStatus.ACTIVE, deletedAt: null, roles: { some: { role: { name: "Super Admin", status: RecordStatus.ACTIVE } } } },
    orderBy: { createdAt: "asc" }, select: { id: true },
  });
  if (!admin) throw new Error("No active Super Admin exists; run the API account seed before importing.");

  const copiedFiles: string[] = [];
  const importedMedia: Array<{ id: string; storageKey: string; publicUrl: string; originalFilename: string; storedFilename: string; mimeType: string; extension: string; fileSize: bigint; checksum: string; mediaType: MediaType; uploadedById: string; approvedById: string; approvedAt: Date; status: MediaStatus; sourcePath: string; altEn: string; altBn: string }> = [];
  const mediaFor = async (sourcePath: string, key: string, altEn: string, altBn: string) => {
    const source = resolve(sourceRoot, sourcePath);
    if (!source.startsWith(`${sourceRoot}${sep}`)) throw new Error(`Invalid source media path: ${sourcePath}`);
    const fileStat = await stat(source);
    const bytes = await readFile(source);
    const ext = extname(source).slice(1).toLowerCase();
    const storageKey = `muthonews2/${key}${extname(source).toLowerCase()}`;
    const destination = resolve(mediaRoot, storageKey);
    if (!destination.startsWith(`${mediaRoot}${sep}`)) throw new Error(`Invalid destination media path: ${storageKey}`);
    await mkdir(resolve(destination, ".."), { recursive: true });
    const existed = await stat(destination).then(() => true, () => false);
    await copyFile(source, destination);
    if (!existed) copiedFiles.push(destination);
    const digest = createHash("sha256").update(bytes).digest("hex");
    const id = stableUuid(`media:${key}`);
    const publicUrl = `/api/v1/media-files/${storageKey}`;
    importedMedia.push({ id, storageKey, publicUrl, originalFilename: source.split(sep).at(-1)!, storedFilename: storageKey.split("/").at(-1)!, mimeType: mimeType(source), extension: ext, fileSize: BigInt(fileStat.size), checksum: digest, mediaType: MediaType.IMAGE, uploadedById: admin.id, approvedById: admin.id, approvedAt: new Date(), status: MediaStatus.ACTIVE, sourcePath, altEn, altBn });
    return id;
  };

  try {
    const coverIds = new Map<string, string>();
    for (const article of content.articles) coverIds.set(article.slug, await mediaFor(article.cover, `articles/${article.slug}/cover`, article.titleEn, article.titleBn));
    const avatarIds = new Map<string, string>();
    for (const author of content.authors) avatarIds.set(author.slug, await mediaFor(author.avatar, `authors/${author.slug}/avatar`, author.nameEn, author.nameBn));

    const oldMedia = await prisma.media.findMany({ select: { storageKey: true } });
    const deletedCounts = {
      articles: await prisma.article.count(), articleTranslations: await prisma.articleTranslation.count(),
      articleCategories: await prisma.articleCategory.count(), articleMedia: await prisma.articleMedia.count(),
      articleAuthors: await prisma.articleAuthor.count(),
      authors: await prisma.author.count(), categories: await prisma.category.count(),
      pages: await prisma.page.count(),
      userAuthorAssignments: await prisma.userAuthor.count(),
      categoryTranslations: await prisma.categoryTranslation.count(), media: await prisma.media.count(),
      mediaTranslations: await prisma.mediaTranslation.count(), menus: await prisma.menu.count(),
      menuItems: await prisma.menuItem.count(), homepageBlocks: await prisma.homepageBlock.count(),
    };
    await prisma.$transaction(async (tx) => {
      // Preserve users, roles, permissions, authentication, settings, and audit history.
      await tx.menuItem.deleteMany();
      await tx.menu.deleteMany();
      await tx.homepageBlock.deleteMany();
      await tx.article.deleteMany();
      await tx.page.deleteMany();
      await tx.category.updateMany({ data: { parentId: null } });
      await tx.category.deleteMany();
      await tx.author.deleteMany();
      await tx.media.deleteMany();

      const categories = new Map<string, string>();
      for (const item of content.categories) {
        const row = await tx.category.create({ data: { slug: item.slug, status: CategoryStatus.ACTIVE } });
        categories.set(item.slug, row.id);
        await tx.categoryTranslation.createMany({ data: [
          { categoryId: row.id, languageCode: "en", name: item.nameEn },
          { categoryId: row.id, languageCode: "bn", name: item.nameBn, description: item.descriptionBn, metaTitle: item.nameBn, metaDescription: item.descriptionBn },
        ] });
      }
      for (const media of importedMedia) {
        const { sourcePath: _sourcePath, altEn, altBn, ...row } = media;
        await tx.media.create({ data: { ...row, translations: { create: [
          { languageCode: "en", altText: altEn }, { languageCode: "bn", altText: altBn },
        ] } } });
      }
      const authorIds = new Map<string, string>();
      for (const author of content.authors) {
        const row = await tx.author.create({ data: {
          slug: author.slug, englishName: author.nameEn, bengaliName: author.nameBn,
          englishBio: author.bioEn, bengaliBio: author.bioBn, avatarMediaId: avatarIds.get(author.slug),
          type: AuthorType.PERSON, status: RecordStatus.ACTIVE,
        } });
        authorIds.set(author.slug, row.id);
      }
      await tx.userAuthor.createMany({ data: [...authorIds.values()].map((authorId) => ({ userId: admin.id, authorId, assignedBy: admin.id })) });
      const articleIds = new Map<string, string>();
      for (const item of content.articles) {
        const id = stableUuid(`article:${item.slug}`);
        const coverId = coverIds.get(item.slug)!;
        const publishedAt = new Date(item.publishedAt);
        const article = await tx.article.create({ data: {
          id, status: ArticleStatus.PUBLISHED, creatorUserId: admin.id, publisherUserId: admin.id,
          publishedAt, authorId: authorIds.get(item.authors[0]!) ?? null,
          featuredMediaSharedId: coverId, featuredMediaMode: "SHARED",
          ...(item.mainHeadline ? { breakingEnabled: false } : {}),
          translations: { create: [
            { languageCode: "en", slug: item.slug, title: item.titleEn, summary: item.summaryEn, body: item.bodyEn, seoTitle: item.titleEn, seoDescription: item.summaryEn },
            { languageCode: "bn", slug: `${item.slug}-bn`, title: item.titleBn, summary: item.summaryBn, body: item.bodyBn, seoTitle: item.titleBn, seoDescription: item.summaryBn },
          ] },
          categories: { create: [{ categoryId: categories.get(item.category)! }] },
          media: { create: [{ mediaId: coverId }] },
        } });
        articleIds.set(item.slug, article.id);
        const coAuthors = item.authors.slice(1).map((slug, displayOrder) => ({ articleId: article.id, authorId: authorIds.get(slug)!, displayOrder }));
        if (coAuthors.length) await tx.articleAuthor.createMany({ data: coAuthors });
        await tx.articleEditor.create({ data: { articleId: article.id, userId: admin.id } });
      }

      // The legacy About and Contact views had no editable translations. Import their
      // user-facing titles and descriptions in both languages; omit build instructions.
      const legacyPages = [
        { slug: "about", titleEn: "About Mutho News", titleBn: "মুথো নিউজ সম্পর্কে", summaryEn: "Learn about Mutho News and our commitment to clear, reliable journalism.", summaryBn: "মুথো নিউজ এবং নির্ভরযোগ্য সাংবাদিকতার প্রতি আমাদের অঙ্গীকার সম্পর্কে জানুন।", contentEn: "# About Mutho News\n\nMutho News brings readers timely, useful news and information. We are committed to accuracy, clarity, and serving our community.", contentBn: "# মুথো নিউজ সম্পর্কে\n\nমুথো নিউজ পাঠকদের সময়োপযোগী ও দরকারি সংবাদ এবং তথ্য পৌঁছে দেয়। আমরা নির্ভুলতা, স্বচ্ছতা এবং আমাদের পাঠকসমাজের সেবায় প্রতিশ্রুতিবদ্ধ।" },
        { slug: "contact", titleEn: "Contact Mutho News", titleBn: "মুথো নিউজে যোগাযোগ করুন", summaryEn: "Contact us with questions, feedback, or news tips.", summaryBn: "প্রশ্ন, মতামত বা সংবাদসংক্রান্ত তথ্য জানাতে আমাদের সঙ্গে যোগাযোগ করুন।", contentEn: "# Contact\n\nWe welcome your questions and feedback. Please contact the Mutho News team through our newsroom.", contentBn: "# যোগাযোগ\n\nআপনাদের প্রশ্ন ও মতামতকে আমরা স্বাগত জানাই। নিউজরুমের মাধ্যমে মুথো নিউজ দলের সঙ্গে যোগাযোগ করুন।" },
      ];
      for (const page of legacyPages) await tx.page.create({ data: { id: stableUuid(`page:${page.slug}`), ...page, status: PageStatus.PUBLISHED, seoTitleEn: page.titleEn, seoTitleBn: page.titleBn, seoDescriptionEn: page.summaryEn, seoDescriptionBn: page.summaryBn } });

      const mainMenu = await tx.menu.create({ data: { name: "প্রধান নেভিগেশন", type: MenuType.MAIN } });
      let order = 0;
      for (const item of [{ label: "Home", route: "/" }, ...content.categories.map((c) => ({ label: c.nameEn, categoryId: categories.get(c.slug)! })), { label: "Articles", route: "/articles" }, { label: "Authors", route: "/authors" }, { label: "About us", route: "/page/about" }, { label: "Contact", route: "/page/contact" }]) {
        await tx.menuItem.create({ data: { menuId: mainMenu.id, displayOrder: order++, labelEn: item.label, labelBn: item.categoryId ? content.categories.find((c) => categories.get(c.slug) === item.categoryId)!.nameBn : content.labels[item.label as keyof typeof content.labels], ...(item.categoryId ? { categoryId: item.categoryId } : { internalRoute: item.route }) } });
      }
      const footer = await tx.menu.create({ data: { name: "ফুটার নেভিগেশন", type: MenuType.FOOTER } });
      for (const [index, label] of ["About us", "Contact", "Privacy", "Terms", "Cookie Policy", "RSS", "Sitemap"].entries()) {
        const route = ({ "About us": "/page/about", Contact: "/page/contact", Privacy: "/privacy", Terms: "/terms", "Cookie Policy": "/cookie-policy", RSS: "/rss.xml", Sitemap: "/sitemap-index.xml" } as Record<string, string>)[label]!;
        await tx.menuItem.create({ data: { menuId: footer.id, displayOrder: index, labelEn: label, labelBn: content.labels[label as keyof typeof content.labels], internalRoute: route } });
      }
      const mainStory = content.articles.find((article) => article.mainHeadline)!;
      await tx.homepageBlock.createMany({ data: [
        { type: "HERO_STORY", displayOrder: 0, titleEn: "Top Story", titleBn: "প্রধান সংবাদ", articleLimit: 1, config: { mode: "manual", articleIds: [articleIds.get(mainStory.slug)] } },
        { type: "LATEST_ARTICLES", displayOrder: 1, titleEn: "Latest News", titleBn: "সর্বশেষ সংবাদ", articleLimit: 8, config: {} },
      ] });

      const [articleCount, authorCount, categoryCount, mediaCount, menuCount, menuItemCount, homepageCount, enArticles, bnArticles, linkedAuthors, articleCategories, articleMedia, featured, bnMedia, bnCategories, coAuthors, authorAssignments] = await Promise.all([
        tx.article.count(), tx.author.count(), tx.category.count(), tx.media.count(), tx.menu.count(), tx.menuItem.count(), tx.homepageBlock.count(),
        tx.articleTranslation.count({ where: { languageCode: "en", title: { not: null }, body: { not: null } } }),
        tx.articleTranslation.count({ where: { languageCode: "bn", title: { not: null }, body: { not: null } } }),
        tx.article.count({ where: { authorId: { not: null } } }), tx.articleCategory.count(), tx.articleMedia.count(),
        tx.article.count({ where: { featuredMediaSharedId: { not: null } } }),
        tx.mediaTranslation.count({ where: { languageCode: "bn", altText: { not: null } } }),
        tx.categoryTranslation.count({ where: { languageCode: "bn", name: { not: "" } } }),
        tx.articleAuthor.count(),
        tx.userAuthor.count({ where: { userId: admin.id } }),
      ]);
      const expected = [content.articles.length, content.authors.length, content.categories.length, importedMedia.length, 2, 19, 2, content.articles.length, content.articles.length, content.articles.length, content.articles.length, content.articles.length, content.articles.length, importedMedia.length, content.categories.length, content.articles.reduce((sum, item) => sum + item.authors.length - 1, 0), content.authors.length];
      const actual = [articleCount, authorCount, categoryCount, mediaCount, menuCount, menuItemCount, homepageCount, enArticles, bnArticles, linkedAuthors, articleCategories, articleMedia, featured, bnMedia, bnCategories, coAuthors, authorAssignments];
      if (actual.some((value, index) => value !== expected[index])) throw new Error(`Post-import integrity check failed: ${actual.join(",")}`);
    }, { timeout: 120_000 });

    const importedKeys = new Set(importedMedia.map((media) => media.storageKey));
    for (const { storageKey } of oldMedia) {
      if (importedKeys.has(storageKey)) continue;
      const oldPath = resolve(mediaRoot, storageKey);
      if (oldPath.startsWith(`${mediaRoot}${sep}`)) await unlink(oldPath).catch(() => undefined);
    }
    console.log("Deleted content records:", JSON.stringify(deletedCounts));
    console.log(`Imported ${content.articles.length} articles, ${content.authors.length} authors, ${content.categories.length} categories, 2 pages, ${importedMedia.length} media files, 2 menus, 19 menu links and 2 homepage blocks.`);
  } catch (error) {
    await Promise.all(copiedFiles.map((path) => unlink(path).catch(() => undefined)));
    throw error;
  }
}

main().finally(() => prisma.$disconnect());
