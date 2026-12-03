import { NotificationChannel, Prisma } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import { eventBus, EventConsumers, EventTypes, type DomainEvent } from "../events/event-bus.js";

const templates = [
  ["auth.login.success", "New sign in", "A sign in to your account was completed.", "নতুন সাইন ইন", "আপনার অ্যাকাউন্টে সাইন ইন সম্পন্ন হয়েছে।", true],
  ["auth.password.changed", "Password changed", "Your password was changed.", "পাসওয়ার্ড পরিবর্তিত", "আপনার পাসওয়ার্ড পরিবর্তন করা হয়েছে।", true],
  ["user.created", "Account created", "A new user account was created.", "অ্যাকাউন্ট তৈরি", "একটি নতুন ব্যবহারকারী অ্যাকাউন্ট তৈরি হয়েছে।", false],
  ["user.blocked", "Account blocked", "Your account access was blocked.", "অ্যাকাউন্ট বন্ধ", "আপনার অ্যাকাউন্টের প্রবেশাধিকার বন্ধ করা হয়েছে।", true],
  ["user.unblocked", "Account restored", "Your account access was restored.", "অ্যাকাউন্ট পুনরায় চালু", "আপনার অ্যাকাউন্টের প্রবেশাধিকার পুনরায় চালু করা হয়েছে।", true],
  ["user.password.reset", "Password reset", "Your account password was reset.", "পাসওয়ার্ড পুনঃস্থাপন", "আপনার অ্যাকাউন্টের পাসওয়ার্ড পুনঃস্থাপন করা হয়েছে।", true],
  ["user.role.assigned", "Role assigned", "A role was assigned to your account.", "ভূমিকা নির্ধারিত", "আপনার অ্যাকাউন্টে একটি ভূমিকা নির্ধারণ করা হয়েছে।", false],
  ["user.role.revoked", "Role removed", "A role was removed from your account.", "ভূমিকা সরানো হয়েছে", "আপনার অ্যাকাউন্ট থেকে একটি ভূমিকা সরানো হয়েছে।", false],
  ["author.assigned", "Author assigned", "An author profile was assigned.", "লেখক নির্ধারিত", "একটি লেখক প্রোফাইল নির্ধারণ করা হয়েছে।", false],
  ["user.author.revoked", "Author access removed", "An author profile was removed from your account.", "লেখক প্রবেশাধিকার সরানো হয়েছে", "আপনার অ্যাকাউন্ট থেকে একটি লেখক প্রোফাইল সরানো হয়েছে।", false],
  ["article.submitted", "Article waiting for review", "An article is waiting for editorial review.", "প্রবন্ধ পর্যালোচনার অপেক্ষায়", "একটি প্রবন্ধ সম্পাদকীয় পর্যালোচনার অপেক্ষায় রয়েছে।", false],
  ["article.approved", "Article approved", "Your article was approved.", "প্রবন্ধ অনুমোদিত", "আপনার প্রবন্ধ অনুমোদিত হয়েছে।", false],
  ["article.rejected", "Article needs changes", "An article was rejected for changes.", "প্রবন্ধে সংশোধন প্রয়োজন", "একটি প্রবন্ধে সংশোধন প্রয়োজন।", false],
  ["article.scheduled", "Article scheduled", "An article was scheduled for publication.", "প্রবন্ধ প্রকাশের সময় নির্ধারিত", "একটি প্রবন্ধ প্রকাশের জন্য সময় নির্ধারণ করা হয়েছে।", false],
  ["article.published", "Article published", "An article was published.", "প্রবন্ধ প্রকাশিত", "একটি প্রবন্ধ প্রকাশিত হয়েছে।", false],
  ["page.published", "Page published", "A CMS page was published.", "পাতা প্রকাশিত", "একটি সিএমএস পাতা প্রকাশিত হয়েছে।", false],
  ["article.archived", "Article archived", "An article was archived.", "প্রবন্ধ সংরক্ষণাগারে নেওয়া হয়েছে", "একটি প্রবন্ধ সংরক্ষণাগারে নেওয়া হয়েছে।", false],
  ["media.uploaded", "Media uploaded", "New media was uploaded.", "মিডিয়া আপলোড হয়েছে", "নতুন মিডিয়া আপলোড হয়েছে।", false],
  ["media.approved", "Media approved", "Uploaded media was approved.", "মিডিয়া অনুমোদিত", "আপলোড করা মিডিয়া অনুমোদিত হয়েছে।", false],
  ["media.rejected", "Media needs changes", "Uploaded media was rejected. Review it and update its metadata before resubmitting.", "মিডিয়া প্রত্যাখ্যাত", "আপলোড করা মিডিয়া প্রত্যাখ্যাত হয়েছে। পুনরায় জমা দেওয়ার আগে তথ্য পর্যালোচনা করুন।", false],
  ["system.maintenance", "Scheduled maintenance", "The system is scheduled for maintenance.", "নির্ধারিত রক্ষণাবেক্ষণ", "সিস্টেমে রক্ষণাবেক্ষণ নির্ধারিত হয়েছে।", false],
  ["system.backup.completed", "Backup completed", "A system backup completed.", "ব্যাকআপ সম্পন্ন", "সিস্টেম ব্যাকআপ সম্পন্ন হয়েছে।", false],
] as const;
let templateInitialization: Promise<void> | undefined;
export async function ensureNotificationTemplates() {
  if (templateInitialization) return templateInitialization;
  templateInitialization = (async () => {
  for (const [type, titleEn, bodyEn, titleBn, bodyBn, mandatory] of templates) await prisma.notificationTemplate.upsert({ where: { type }, create: { type, titleEn, bodyEn, titleBn, bodyBn, mandatory, variables: [], channels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL] }, update: {} });
  })();
  try { await templateInitialization; } catch (error) { templateInitialization = undefined; throw error; }
}
const eventToType: Partial<Record<string, string>> = { [EventTypes.LoginSucceeded]: "auth.login.success", [EventTypes.PasswordChanged]: "auth.password.changed", [EventTypes.UserCreated]: "user.created", [EventTypes.UserBlocked]: "user.blocked", [EventTypes.UserUnblocked]: "user.unblocked", [EventTypes.UserPasswordReset]: "user.password.reset", [EventTypes.RoleAssigned]: "user.role.assigned", [EventTypes.RoleRevoked]: "user.role.revoked", [EventTypes.AuthorAssigned]: "author.assigned", [EventTypes.UserAuthorAssigned]: "author.assigned", [EventTypes.UserAuthorRevoked]: "user.author.revoked", [EventTypes.ArticleSubmitted]: "article.submitted", [EventTypes.ArticleApproved]: "article.approved", [EventTypes.ArticleRejected]: "article.rejected", [EventTypes.ArticleScheduled]: "article.scheduled", [EventTypes.ArticlePublished]: "article.published", [EventTypes.PagePublished]: "page.published", [EventTypes.ArticleArchived]: "article.archived", [EventTypes.MediaUploaded]: "media.uploaded", [EventTypes.MediaApproved]: "media.approved", [EventTypes.MediaRejected]: "media.rejected", [EventTypes.SystemMaintenance]: "system.maintenance", [EventTypes.BackupCompleted]: "system.backup.completed" };

// EmailDeliveryAdapter is intentionally a no-op until a provider is selected.
export interface EmailDeliveryAdapter { send(to: string, subject: string, body: string, idempotencyKey: string): Promise<void> }
export const notificationEngine = {
  async consume(event: DomainEvent, tx: Prisma.TransactionClient) {
    const type = eventToType[event.type];
    const targets = [...new Set([...(typeof event.payload.userId === "string" ? [event.payload.userId] : []), ...(Array.isArray(event.payload.userIds) ? event.payload.userIds.filter((value): value is string => typeof value === "string") : [])])];
    if (!type || !targets.length) return;
    await ensureNotificationTemplates();
    const template = await tx.notificationTemplate.findUnique({ where: { type } });
    if (!template?.enabled) return;
    for (const target of targets) {
      const [pref, user] = await Promise.all([
        tx.notificationPreference.findUnique({ where: { userId: target } }),
        tx.user.findUnique({ where: { id: target }, select: { email: true } }),
      ]);
      if (!user) continue;
      const disabled = pref?.disabledTypes.includes(type) ?? false;
      const recipients: NotificationChannel[] = [];
      if (template.mandatory || (!disabled && (pref?.inApp ?? true))) recipients.push(NotificationChannel.IN_APP);
      if (template.channels.includes(NotificationChannel.EMAIL) && user.email && (template.mandatory || (!disabled && (pref?.email ?? true)))) recipients.push(NotificationChannel.EMAIL);
      if (recipients.length) await tx.notification.create({ data: { type, templateId: template.id, payload: event.payload as Prisma.InputJsonObject, recipients: { create: recipients.map((channel) => ({ userId: target, channel })) } } });
    }
  },
};
eventBus.registerConsumer(EventConsumers.Notification, async (event, tx) => notificationEngine.consume(event, tx));
