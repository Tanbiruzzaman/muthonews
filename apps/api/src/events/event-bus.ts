import { Prisma } from "@prisma/client";
import { prisma } from "../db/prisma.js";

export const EventTypes = {
  RoleCreated: "role.created", RoleUpdated: "role.updated", RoleDeleted: "role.deleted", RoleBlocked: "role.blocked", RoleUnblocked: "role.unblocked",
  RolePermissionAssigned: "role.permission.assigned", RolePermissionRemoved: "role.permission.removed",
  AuthorCreated: "author.created", AuthorUpdated: "author.updated", AuthorDeleted: "author.deleted", AuthorBlocked: "author.blocked", AuthorUnblocked: "author.unblocked", AuthorUserAssigned: "author.user.assigned", AuthorUserRevoked: "author.user.revoked",
  CategoryCreated: "category.created", CategoryUpdated: "category.updated", CategorySubmitted: "category.submitted", CategoryApproved: "category.approved", CategoryRejected: "category.rejected", CategoryDeleted: "category.deleted",
  MediaUpdated: "media.updated", MediaRejected: "media.rejected", MediaDeleted: "media.deleted",
  ArticleCreated: "article.created", ArticleUpdated: "article.updated", ArticleDeleted: "article.deleted", ArticleDraftSaved: "article.draft_saved", ArticleTranslationUpdated: "article.translation_updated", ArticleAuthorChanged: "article.author_changed", ArticleCategoriesChanged: "article.categories_changed", ArticleFeaturedMediaChanged: "article.featured_media_changed",
  UserCreated: "user.created", UserUpdated: "user.updated", UserDeleted: "user.deleted", PasswordChanged: "auth.password.changed", UserPasswordReset: "user.password.reset",
  RoleAssigned: "user.role.assigned", RoleRevoked: "user.role.revoked", AuthorAssigned: "author.assigned", UserAuthorAssigned: "user.author.assigned", UserAuthorRevoked: "user.author.revoked",
  ArticleSubmitted: "article.submitted", ArticleApproved: "article.approved", ArticleRejected: "article.rejected", ArticleScheduled: "article.scheduled", ArticlePublished: "article.published", ArticleArchived: "article.archived",
  MediaUploaded: "media.uploaded", MediaApproved: "media.approved", SettingsUpdated: "settings.updated", LoginSucceeded: "auth.login.success",
  UserBlocked: "user.blocked", UserUnblocked: "user.unblocked", SystemMaintenance: "system.maintenance", BackupCompleted: "system.backup.completed",
  HomepageUpdated: "homepage.updated", HomepageBlockCreated: "homepage.block.created", HomepageBlockUpdated: "homepage.block.updated", HomepageBlockDeleted: "homepage.block.deleted", HomepageBlockReordered: "homepage.block.reordered",
  ArticleBreakingEnabled: "article.breaking_enabled", ArticleBreakingDisabled: "article.breaking_disabled", ArticleBreakingUpdated: "article.breaking_updated",
  MenuCreated: "menu.created", MenuUpdated: "menu.updated", MenuDeleted: "menu.deleted", MenuItemCreated: "menu.item.created", MenuItemUpdated: "menu.item.updated", MenuItemDeleted: "menu.item.deleted", MenuItemReordered: "menu.item.reordered",
  PageCreated: "page.created", PageUpdated: "page.updated", PagePublished: "page.published", PageDeleted: "page.deleted",
} as const;
export const EventConsumers = {
  AuditLog: "audit-log",
  Notification: "notification",
  Email: "email",
  Webhook: "webhook",
  Analytics: "analytics",
} as const;
export type EventType = typeof EventTypes[keyof typeof EventTypes];
export type DomainEvent<T extends EventType = EventType> = {
  id: string;
  type: T;
  payload: Record<string, unknown>;
  actorId?: string;
  createdAt: Date;
};
export type EventConsumer = (event: DomainEvent, tx: Prisma.TransactionClient, idempotencyKey: string) => Promise<void>;

const consumers = new Map<string, EventConsumer>();
export const eventBus = {
  registerConsumer(name: string, consumer: EventConsumer) {
    if (consumers.has(name)) throw new Error(`Event consumer already registered: ${name}`);
    consumers.set(name, consumer);
    return () => consumers.delete(name);
  },
  getConsumers() { return [...consumers.entries()]; },
  async publish<T extends EventType>(type: T, payload: Record<string, unknown>, actorId?: string, tx: Prisma.TransactionClient = prisma) {
    const event: DomainEvent<T> = { id: crypto.randomUUID(), type, payload, actorId, createdAt: new Date() };
    await tx.domainEventRecord.create({ data: {
      id: event.id, type: event.type, payload: event.payload as Prisma.InputJsonObject,
      actorId: actorId ?? null, createdAt: event.createdAt,
    } });
    return event;
  },
};
