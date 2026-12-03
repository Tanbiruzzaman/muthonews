import { ArticleStatus, CategoryStatus, MenuType, PrismaClient, RecordStatus } from "@prisma/client";
import { env } from "../src/config/env.js";

// This fixture is deliberately separate from the production-safe account/role seed.
// It only runs when explicitly invoked in a development environment.
if (env.NODE_ENV !== "development") {
  throw new Error("Development content seed refused: NODE_ENV must be development");
}

const prisma = new PrismaClient();
const authors = [
  { slug: "jane-doe", englishName: "Jane Doe", bengaliName: "জেন ডো", englishBio: "Technology and culture reporter.", bengaliBio: "প্রযুক্তি ও সংস্কৃতি বিষয়ক প্রতিবেদক।" },
  { slug: "ahmed-khan", englishName: "Ahmed Khan", bengaliName: "আহমেদ খান", englishBio: "Writer covering health and everyday life.", bengaliBio: "স্বাস্থ্য ও দৈনন্দিন জীবন নিয়ে লেখেন।" },
];
const categories = [
  { slug: "technology", en: "Technology", bn: "প্রযুক্তি", descriptionEn: "Technology and the people shaping it.", descriptionBn: "প্রযুক্তি এবং এর রূপকারদের গল্প।" },
  { slug: "health", en: "Health", bn: "স্বাস্থ্য", descriptionEn: "Ideas for healthier lives.", descriptionBn: "সুস্থ জীবনের নানা ভাবনা।" },
  { slug: "lifestyle", en: "Lifestyle", bn: "জীবনধারা", descriptionEn: "Culture, habits, and daily life.", descriptionBn: "সংস্কৃতি, অভ্যাস ও দৈনন্দিন জীবন।" },
];
const stories = [
  { id: "10000000-0000-4000-8000-000000000001", author: "jane-doe", category: "technology", enSlug: "building-better-digital-habits", bnSlug: "building-better-digital-habits-bn", enTitle: "Building Better Digital Habits", bnTitle: "ডিজিটাল জীবনে ভালো অভ্যাস গড়ে তোলা", enSummary: "Small choices can make technology work better for everyday life.", bnSummary: "ছোট কিছু অভ্যাস প্রযুক্তিকে দৈনন্দিন জীবনে আরও কার্যকর করে তুলতে পারে।", enBody: "Technology is most useful when it supports the way people want to live. A few thoughtful boundaries around screens, notifications, and focused time can make digital tools easier to use.", bnBody: "মানুষের জীবনযাপনকে সহায়তা করলেই প্রযুক্তি সবচেয়ে কার্যকর হয়। পর্দা, নোটিফিকেশন এবং মনোযোগের সময় নিয়ে কিছু সচেতন নিয়ম ডিজিটাল টুলকে সহজ করে তুলতে পারে।" },
  { id: "10000000-0000-4000-8000-000000000002", author: "ahmed-khan", category: "health", enSlug: "the-value-of-a-daily-walk", bnSlug: "the-value-of-a-daily-walk-bn", enTitle: "The Value of a Daily Walk", bnTitle: "প্রতিদিন হাঁটার উপকারিতা", enSummary: "A regular walk is a simple way to make room for movement and fresh air.", bnSummary: "নিয়মিত হাঁটা শরীরচর্চা ও নির্মল বাতাসের জন্য সহজ একটি উপায়।", enBody: "A daily walk can be adapted to almost any schedule. Start with a comfortable pace, choose a safe route, and build a routine that feels sustainable.", bnBody: "প্রায় যেকোনো সময়সূচির সঙ্গে প্রতিদিনের হাঁটা মানিয়ে নেওয়া যায়। স্বচ্ছন্দ গতিতে শুরু করুন, নিরাপদ পথ বেছে নিন এবং দীর্ঘদিন চালিয়ে যাওয়া যায় এমন অভ্যাস গড়ুন।" },
  { id: "10000000-0000-4000-8000-000000000003", author: "jane-doe", category: "lifestyle", enSlug: "making-time-for-reading", bnSlug: "making-time-for-reading-bn", enTitle: "Making Time for Reading", bnTitle: "বই পড়ার জন্য সময় বের করা", enSummary: "A few quiet minutes can turn reading into a lasting daily ritual.", bnSummary: "কয়েক মিনিটের নিরিবিলি সময় পড়াকে প্রতিদিনের সুন্দর অভ্যাসে পরিণত করতে পারে।", enBody: "Reading does not need a perfect setting or a long stretch of free time. Keep a book nearby, begin with a few pages, and let the habit grow naturally.", bnBody: "পড়ার জন্য নিখুঁত পরিবেশ বা অনেকটা অবসর দরকার হয় না। কাছে একটি বই রাখুন, কয়েক পৃষ্ঠা দিয়ে শুরু করুন, আর অভ্যাসটিকে ধীরে ধীরে বাড়তে দিন।" },
];

async function main() {
  const user = await prisma.user.findFirst({ where: { status: RecordStatus.ACTIVE }, orderBy: { createdAt: "asc" } });
  if (!user) throw new Error("Run the standard API seed first so a development user exists.");

  const authorBySlug = new Map<string, string>();
  for (const author of authors) {
    const saved = await prisma.author.upsert({ where: { slug: author.slug }, update: { ...author, status: RecordStatus.ACTIVE }, create: { ...author, status: RecordStatus.ACTIVE } });
    authorBySlug.set(author.slug, saved.id);
  }
  const categoryBySlug = new Map<string, string>();
  for (const category of categories) {
    // The database checks bilingual completeness at transaction commit, so the
    // category and both translations must be written atomically.
    const saved = await prisma.$transaction(async (tx) => {
      const existing = await tx.category.findUnique({ where: { slug: category.slug }, select: { id: true } });
      const row = existing
        ? await tx.category.update({ where: { id: existing.id }, data: { status: CategoryStatus.ACTIVE } })
        : await tx.category.create({ data: { slug: category.slug, status: CategoryStatus.ACTIVE } });
      for (const translation of [
        { languageCode: "en", name: category.en, description: category.descriptionEn, metaTitle: category.en, metaDescription: category.descriptionEn },
        { languageCode: "bn", name: category.bn, description: category.descriptionBn, metaTitle: category.bn, metaDescription: category.descriptionBn },
      ]) await tx.categoryTranslation.upsert({ where: { categoryId_languageCode: { categoryId: row.id, languageCode: translation.languageCode } }, update: translation, create: { categoryId: row.id, ...translation } });
      return row;
    });
    categoryBySlug.set(category.slug, saved.id);
  }

  for (let index = 0; index < stories.length; index++) {
    const story = stories[index]!;
    const articleData = { status: ArticleStatus.PUBLISHED, publishedAt: new Date(Date.now() - index * 3_600_000), creatorUserId: user.id, publisherUserId: user.id, authorId: authorBySlug.get(story.author)!, breakingEnabled: index === 0, breakingPriority: index === 0 ? 100 : 0, breakingTitleEn: index === 0 ? story.enTitle : null, breakingTitleBn: index === 0 ? story.bnTitle : null };
    const article = await prisma.article.upsert({ where: { id: story.id }, update: articleData, create: { id: story.id, ...articleData } });
    for (const row of [
      { languageCode: "en", slug: story.enSlug, title: story.enTitle, summary: story.enSummary, body: story.enBody, seoTitle: story.enTitle, seoDescription: story.enSummary },
      { languageCode: "bn", slug: story.bnSlug, title: story.bnTitle, summary: story.bnSummary, body: story.bnBody, seoTitle: story.bnTitle, seoDescription: story.bnSummary },
    ]) await prisma.articleTranslation.upsert({ where: { articleId_languageCode: { articleId: article.id, languageCode: row.languageCode } }, update: row, create: { articleId: article.id, ...row } });
    await prisma.articleCategory.upsert({ where: { articleId_categoryId: { articleId: article.id, categoryId: categoryBySlug.get(story.category)! } }, update: {}, create: { articleId: article.id, categoryId: categoryBySlug.get(story.category)! } });
  }

  const blocks = [
    { id: "20000000-0000-4000-8000-000000000001", type: "HERO_STORY", titleEn: "Top Story", titleBn: "প্রধান সংবাদ", articleLimit: 1, config: { mode: "manual", articleIds: [stories[0]!.id] } },
    { id: "20000000-0000-4000-8000-000000000002", type: "BREAKING_NEWS", titleEn: "Breaking News", titleBn: "জরুরি সংবাদ", articleLimit: 1, config: {} },
    { id: "20000000-0000-4000-8000-000000000003", type: "LATEST_ARTICLES", titleEn: "Latest News", titleBn: "সর্বশেষ সংবাদ", articleLimit: 6, config: {} },
    { id: "20000000-0000-4000-8000-000000000004", type: "CATEGORY_BLOCK", titleEn: "Technology", titleBn: "প্রযুক্তি", articleLimit: 4, config: { categoryId: categoryBySlug.get("technology") } },
    { id: "20000000-0000-4000-8000-000000000005", type: "CATEGORY_BLOCK", titleEn: "Health", titleBn: "স্বাস্থ্য", articleLimit: 4, config: { categoryId: categoryBySlug.get("health") } },
    { id: "20000000-0000-4000-8000-000000000006", type: "CATEGORY_BLOCK", titleEn: "Lifestyle", titleBn: "জীবনধারা", articleLimit: 4, config: { categoryId: categoryBySlug.get("lifestyle") } },
  ];
  for (const [displayOrder, block] of blocks.entries()) {
    const { id, ...data } = block;
    await prisma.homepageBlock.upsert({ where: { id }, update: { ...data, enabled: true, displayOrder }, create: { id, ...data, enabled: true, displayOrder } });
  }

  const menuDefinitions = [
    { type: MenuType.MAIN, name: "Main", items: [
      { labelEn: "Home", labelBn: "নীড়পাতা", internalRoute: "/" }, { labelEn: "Articles", labelBn: "প্রবন্ধ", internalRoute: "/articles" },
      { labelEn: "Categories", labelBn: "বিভাগসমূহ", internalRoute: "/categories" }, { labelEn: "About", labelBn: "আমাদের সম্পর্কে", internalRoute: "/about" },
      { labelEn: "Authors", labelBn: "লেখকবৃন্দ", internalRoute: "/authors" }, { labelEn: "Contact", labelBn: "যোগাযোগ", internalRoute: "/contact" },
    ] },
    { type: MenuType.FOOTER, name: "Footer", items: [
      { labelEn: "About", labelBn: "আমাদের সম্পর্কে", internalRoute: "/about" }, { labelEn: "Contact", labelBn: "যোগাযোগ", internalRoute: "/contact" },
      { labelEn: "Privacy", labelBn: "গোপনীয়তা", internalRoute: "/privacy" }, { labelEn: "Terms", labelBn: "ব্যবহারের শর্তাবলি", internalRoute: "/terms" },
      { labelEn: "Cookie Policy", labelBn: "কুকি নীতি", internalRoute: "/cookie-policy" }, { labelEn: "RSS", labelBn: "আরএসএস", internalRoute: "/rss.xml" },
      { labelEn: "Sitemap", labelBn: "সাইটম্যাপ", internalRoute: "/sitemap-index.xml" },
    ] },
    { type: MenuType.MOBILE, name: "Mobile", items: [
      { labelEn: "Home", labelBn: "নীড়পাতা", internalRoute: "/" }, { labelEn: "Articles", labelBn: "প্রবন্ধ", internalRoute: "/articles" },
      { labelEn: "Categories", labelBn: "বিভাগসমূহ", internalRoute: "/categories" }, { labelEn: "About", labelBn: "আমাদের সম্পর্কে", internalRoute: "/about" },
      { labelEn: "Authors", labelBn: "লেখকবৃন্দ", internalRoute: "/authors" }, { labelEn: "Contact", labelBn: "যোগাযোগ", internalRoute: "/contact" },
      { labelEn: "Privacy", labelBn: "গোপনীয়তা", internalRoute: "/privacy" }, { labelEn: "Terms", labelBn: "ব্যবহারের শর্তাবলি", internalRoute: "/terms" },
      { labelEn: "Cookie Policy", labelBn: "কুকি নীতি", internalRoute: "/cookie-policy" }, { labelEn: "RSS", labelBn: "আরএসএস", internalRoute: "/rss.xml" },
      { labelEn: "Sitemap", labelBn: "সাইটম্যাপ", internalRoute: "/sitemap-index.xml" },
    ] },
  ];
  for (const definition of menuDefinitions) {
    const menu = await prisma.menu.upsert({ where: { type: definition.type }, update: {}, create: { type: definition.type, name: definition.name } });
    for (const [displayOrder, item] of definition.items.entries()) {
      const id = `30000000-0000-4000-8000-${String((definition.type === MenuType.MAIN ? 100 : definition.type === MenuType.FOOTER ? 200 : 300) + displayOrder + 1).padStart(12, "0")}`;
      await prisma.menuItem.upsert({ where: { id }, update: { ...item, menuId: menu.id, displayOrder, enabled: true, openInNewTab: false }, create: { id, ...item, menuId: menu.id, displayOrder, enabled: true, openInNewTab: false } });
    }
  }
  console.log("Development demo content, homepage blocks, and navigation are ready.");
}

main().finally(() => prisma.$disconnect());
