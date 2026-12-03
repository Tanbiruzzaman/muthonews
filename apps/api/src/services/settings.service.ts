import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { corsOrigins as environmentCorsOrigins } from "../config/env.js";

const optionalText = z.string().max(2000);
export const settingsSchema = z.object({
  general: z.object({ siteTitleEn: z.string().min(1).max(120), siteTitleBn: z.string().min(1).max(120), siteTaglineEn: optionalText, siteTaglineBn: optionalText, siteLogo: z.string().url().or(z.literal("")), favicon: z.string().url().or(z.literal("")), contactEmail: z.string().email().or(z.literal("")), contactPhone: z.string().max(40), officeAddressEn: optionalText, officeAddressBn: optionalText }),
  branding: z.object({ primaryLogo: z.string().url().or(z.literal("")), secondaryLogo: z.string().url().or(z.literal("")), darkModeLogo: z.string().url().or(z.literal("")), appleTouchIcon: z.string().url().or(z.literal("")), defaultSocialShareImage: z.string().url().or(z.literal("")) }),
  localization: z.object({ defaultLanguage: z.enum(["en", "bn"]), supportedLanguages: z.array(z.enum(["en", "bn"])).min(1), timezone: z.string().min(1).max(100), dateFormat: z.string().min(1).max(40), timeFormat: z.enum(["12h", "24h"]) }),
  seo: z.object({ defaultMetaTitleEn: z.string().max(300), defaultMetaTitleBn: z.string().max(300), defaultMetaDescriptionEn: optionalText, defaultMetaDescriptionBn: optionalText, defaultOpenGraphImage: z.string().url().or(z.literal("")), defaultTwitterCardImage: z.string().url().or(z.literal("")) }),
  publishing: z.object({ defaultArticleStatus: z.enum(["DRAFT", "SUBMITTED"]), requireEditorialReview: z.boolean(), allowScheduledPublishing: z.boolean(), autoSaveInterval: z.number().int().min(5).max(600) }),
  media: z.object({ maximumUploadSize: z.number().int().min(1).max(1024), allowedImageTypes: z.array(z.string().regex(/^image\/[\w.+-]+$/)), allowedFileTypes: z.array(z.string().regex(/^[\w.+-]+\/[\w.+-]+$/)), automaticImageOptimization: z.boolean(), automaticWebpGeneration: z.boolean(), thumbnailSizes: z.array(z.object({ name: z.string().min(1).max(40), width: z.number().int().min(1).max(4096), height: z.number().int().min(1).max(4096) })).max(20) }),
  security: z.object({ sessionLifetime: z.number().int().min(5).max(43200), maximumFailedLoginAttempts: z.number().int().min(1).max(100), passwordPolicy: z.object({ minimumLength: z.number().int().min(8).max(128), requireUppercase: z.boolean(), requireNumber: z.boolean(), requireSymbol: z.boolean() }), passwordExpiry: z.number().int().min(0).max(3650).nullable(), forceHttps: z.boolean(), trustedProxyConfiguration: z.array(z.string().max(200)) }),
  notifications: z.object({ defaultEmailNotificationsEnabled: z.boolean(), defaultInAppNotificationsEnabled: z.boolean(), notificationRetentionPeriod: z.number().int().min(1).max(3650) }),
  audit: z.object({ auditRetentionPeriod: z.number().int().min(1).max(36500), enableAuditExport: z.boolean() }),
  api: z.object({ publicApiEnabled: z.boolean(), apiRateLimits: z.object({ windowSeconds: z.number().int().min(1).max(86400), maxRequests: z.number().int().min(1).max(100000) }), corsOrigins: z.array(z.string().url()).max(100) }),
});
export type Settings = z.infer<typeof settingsSchema>;

export const defaultSettings: Settings = {
  general: { siteTitleEn: "Mutho News", siteTitleBn: "মুঠো নিউজ", siteTaglineEn: "News and perspectives", siteTaglineBn: "সংবাদ ও দৃষ্টিভঙ্গি", siteLogo: "", favicon: "", contactEmail: "", contactPhone: "", officeAddressEn: "", officeAddressBn: "" },
  branding: { primaryLogo: "", secondaryLogo: "", darkModeLogo: "", appleTouchIcon: "", defaultSocialShareImage: "" },
  localization: { defaultLanguage: "en", supportedLanguages: ["en", "bn"], timezone: "Asia/Dhaka", dateFormat: "yyyy-MM-dd", timeFormat: "24h" },
  seo: { defaultMetaTitleEn: "Mutho News", defaultMetaTitleBn: "মুঠো নিউজ", defaultMetaDescriptionEn: "News and perspectives.", defaultMetaDescriptionBn: "সংবাদ ও দৃষ্টিভঙ্গি।", defaultOpenGraphImage: "", defaultTwitterCardImage: "" },
  publishing: { defaultArticleStatus: "DRAFT", requireEditorialReview: true, allowScheduledPublishing: true, autoSaveInterval: 30 },
  media: { maximumUploadSize: 20, allowedImageTypes: ["image/jpeg", "image/png", "image/webp"], allowedFileTypes: ["application/pdf"], automaticImageOptimization: true, automaticWebpGeneration: true, thumbnailSizes: [{ name: "small", width: 320, height: 200 }, { name: "medium", width: 800, height: 500 }] },
  security: { sessionLifetime: 1440, maximumFailedLoginAttempts: 5, passwordPolicy: { minimumLength: 12, requireUppercase: true, requireNumber: true, requireSymbol: false }, passwordExpiry: null, forceHttps: true, trustedProxyConfiguration: [] },
  notifications: { defaultEmailNotificationsEnabled: true, defaultInAppNotificationsEnabled: true, notificationRetentionPeriod: 90 },
  audit: { auditRetentionPeriod: 365, enableAuditExport: true },
  api: { publicApiEnabled: true, apiRateLimits: { windowSeconds: 60, maxRequests: 120 }, corsOrigins: environmentCorsOrigins },
};
export async function getSettings(): Promise<Settings> {
  const [general, branding, localization, seo, publishing, media, security, notifications, audit, api] = await Promise.all([
    prisma.generalSettings.findUnique({ where: { id: 1 } }), prisma.brandingSettings.findUnique({ where: { id: 1 } }),
    prisma.localizationSettings.findUnique({ where: { id: 1 } }), prisma.seoSettings.findUnique({ where: { id: 1 } }),
    prisma.publishingSettings.findUnique({ where: { id: 1 } }), prisma.mediaSettings.findUnique({ where: { id: 1 }, include: { thumbnailSizes: true } }),
    prisma.securitySettings.findUnique({ where: { id: 1 } }), prisma.notificationSettings.findUnique({ where: { id: 1 } }),
    prisma.auditSettings.findUnique({ where: { id: 1 } }), prisma.apiSettings.findUnique({ where: { id: 1 } }),
  ]);
  return settingsSchema.parse({
    general: { ...defaultSettings.general, ...general }, branding: { ...defaultSettings.branding, ...branding },
    localization: { ...defaultSettings.localization, ...localization }, seo: { ...defaultSettings.seo, ...seo },
    publishing: { ...defaultSettings.publishing, ...publishing },
    media: { ...defaultSettings.media, ...media, thumbnailSizes: media?.thumbnailSizes.map(({ name, width, height }) => ({ name, width, height })) ?? defaultSettings.media.thumbnailSizes },
    security: { ...defaultSettings.security, ...security, passwordPolicy: { ...defaultSettings.security.passwordPolicy, ...(security ? { minimumLength: security.minimumPasswordLength, requireUppercase: security.requirePasswordUppercase, requireNumber: security.requirePasswordNumber, requireSymbol: security.requirePasswordSymbol } : {}) } },
    notifications: { ...defaultSettings.notifications, ...notifications }, audit: { ...defaultSettings.audit, ...audit },
    api: { ...defaultSettings.api, publicApiEnabled: api?.publicApiEnabled ?? defaultSettings.api.publicApiEnabled, apiRateLimits: { windowSeconds: api?.rateLimitWindowSeconds ?? defaultSettings.api.apiRateLimits.windowSeconds, maxRequests: api?.rateLimitMaxRequests ?? defaultSettings.api.apiRateLimits.maxRequests }, corsOrigins: api?.corsOrigins ?? defaultSettings.api.corsOrigins },
  });
}
let corsCache: { expires: number; origins: string[] } | undefined;
export async function getConfiguredCorsOrigins() {
  if (corsCache && corsCache.expires > Date.now()) return corsCache.origins;
  const settings = await prisma.apiSettings.findUnique({ where: { id: 1 }, select: { corsOrigins: true } });
  corsCache = { origins: [...new Set([...environmentCorsOrigins, ...(settings?.corsOrigins ?? [])])], expires: Date.now() + 60_000 };
  return corsCache.origins;
}
export function clearSettingsCache() { corsCache = undefined; }
export async function saveSettings(value: unknown, _actorId: string) {
  const settings = settingsSchema.parse(value);
  const { media, security, api, ...plain } = settings;
  await prisma.$transaction(async (tx) => {
    await tx.generalSettings.upsert({ where: { id: 1 }, create: { id: 1, ...plain.general }, update: plain.general });
    await tx.brandingSettings.upsert({ where: { id: 1 }, create: { id: 1, ...plain.branding }, update: plain.branding });
    await tx.localizationSettings.upsert({ where: { id: 1 }, create: { id: 1, ...plain.localization }, update: plain.localization });
    await tx.seoSettings.upsert({ where: { id: 1 }, create: { id: 1, ...plain.seo }, update: plain.seo });
    await tx.publishingSettings.upsert({ where: { id: 1 }, create: { id: 1, ...plain.publishing }, update: plain.publishing });
    const mediaData = { maximumUploadSize: media.maximumUploadSize, allowedImageTypes: media.allowedImageTypes, allowedFileTypes: media.allowedFileTypes, automaticImageOptimization: media.automaticImageOptimization, automaticWebpGeneration: media.automaticWebpGeneration };
    await tx.mediaSettings.upsert({ where: { id: 1 }, create: { id: 1, ...mediaData, thumbnailSizes: { create: media.thumbnailSizes } }, update: { ...mediaData, thumbnailSizes: { deleteMany: {}, create: media.thumbnailSizes } } });
    await tx.securitySettings.upsert({ where: { id: 1 }, create: { id: 1, sessionLifetime: security.sessionLifetime, maximumFailedLoginAttempts: security.maximumFailedLoginAttempts, minimumPasswordLength: security.passwordPolicy.minimumLength, requirePasswordUppercase: security.passwordPolicy.requireUppercase, requirePasswordNumber: security.passwordPolicy.requireNumber, requirePasswordSymbol: security.passwordPolicy.requireSymbol, passwordExpiry: security.passwordExpiry, forceHttps: security.forceHttps, trustedProxyConfiguration: security.trustedProxyConfiguration }, update: { sessionLifetime: security.sessionLifetime, maximumFailedLoginAttempts: security.maximumFailedLoginAttempts, minimumPasswordLength: security.passwordPolicy.minimumLength, requirePasswordUppercase: security.passwordPolicy.requireUppercase, requirePasswordNumber: security.passwordPolicy.requireNumber, requirePasswordSymbol: security.passwordPolicy.requireSymbol, passwordExpiry: security.passwordExpiry, forceHttps: security.forceHttps, trustedProxyConfiguration: security.trustedProxyConfiguration } });
    await tx.notificationSettings.upsert({ where: { id: 1 }, create: { id: 1, ...plain.notifications }, update: plain.notifications });
    await tx.auditSettings.upsert({ where: { id: 1 }, create: { id: 1, ...plain.audit }, update: plain.audit });
    await tx.apiSettings.upsert({ where: { id: 1 }, create: { id: 1, publicApiEnabled: api.publicApiEnabled, rateLimitWindowSeconds: api.apiRateLimits.windowSeconds, rateLimitMaxRequests: api.apiRateLimits.maxRequests, corsOrigins: api.corsOrigins }, update: { publicApiEnabled: api.publicApiEnabled, rateLimitWindowSeconds: api.apiRateLimits.windowSeconds, rateLimitMaxRequests: api.apiRateLimits.maxRequests, corsOrigins: api.corsOrigins } });
  });
  clearSettingsCache();
  return settings;
}
