import { EventProcessingStatus, Prisma } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import { eventBus, EventTypes, type DomainEvent } from "./event-bus.js";
import { env } from "../config/env.js";

const MAX_ATTEMPTS = 5;
let workerStartedAt: Date | null = null;
let workerLastTickAt: Date | null = null;
let workerLastError: string | null = null;
const LOCK_LEASE_MS = 15 * 60 * 1000;
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000] as const;
const retryAt = (attempt: number, now = new Date()) => new Date(now.getTime() + RETRY_DELAYS_MS[Math.min(attempt - 1, RETRY_DELAYS_MS.length - 1)]);
const lockExpiredAt = () => new Date(Date.now() - LOCK_LEASE_MS);

type ClaimedEvent = { id: string; type: string; payload: Prisma.JsonValue; actorId: string | null; createdAt: Date; attemptCount: number };
type ClaimResult = "completed" | "pending" | "failed";

async function claimEvent(): Promise<ClaimedEvent | null> {
  return prisma.$transaction(async (tx) => {
    const found = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT "id" FROM "domain_events"
      WHERE ("status" = 'pending'::"event_processing_status" AND ("next_attempt_at" IS NULL OR "next_attempt_at" <= NOW()))
         OR ("status" = 'processing'::"event_processing_status" AND "locked_at" < ${lockExpiredAt()})
      ORDER BY "created_at" ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    `);
    const id = found[0]?.id;
    if (!id) return null;
    await tx.domainEventRecord.update({ where: { id }, data: { status: EventProcessingStatus.PROCESSING, attemptCount: { increment: 1 }, lockedAt: new Date(), lastError: null } });
    return tx.domainEventRecord.findUnique({ where: { id }, select: { id: true, type: true, payload: true, actorId: true, createdAt: true, attemptCount: true } });
  });
}

async function runConsumer(event: DomainEvent, name: string, consume: ReturnType<typeof eventBus.getConsumers>[number][1]): Promise<ClaimResult> {
  const key = `${event.id}:${name}`;
  const unique = { eventId_consumerName: { eventId: event.id, consumerName: name } };
  const existing = await prisma.eventConsumerReceipt.findUnique({ where: unique });
  if (existing?.status === EventProcessingStatus.COMPLETED) return "completed";
  if (existing?.status === EventProcessingStatus.FAILED) return "failed";
  if (existing?.nextAttemptAt && existing.nextAttemptAt > new Date()) return "pending";

  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO "event_consumer_receipts" ("id", "event_id", "consumer_name", "status", "attempt_count")
        VALUES (gen_random_uuid(), ${event.id}::uuid, ${name}, 'pending'::"event_processing_status", 0)
        ON CONFLICT ("event_id", "consumer_name") DO NOTHING
      `);
      const claimed = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        UPDATE "event_consumer_receipts"
        SET "status" = 'processing'::"event_processing_status", "attempt_count" = "attempt_count" + 1,
            "locked_at" = NOW(), "next_attempt_at" = NULL, "last_error" = NULL
        WHERE "event_id" = ${event.id}::uuid AND "consumer_name" = ${name}
          AND ("status" = 'pending'::"event_processing_status" OR
               ("status" = 'processing'::"event_processing_status" AND "locked_at" < ${lockExpiredAt()}))
          AND ("next_attempt_at" IS NULL OR "next_attempt_at" <= NOW())
        RETURNING "id"
      `);
      if (!claimed.length) return;
      await consume(event, tx, key);
      await tx.eventConsumerReceipt.update({ where: unique, data: { status: EventProcessingStatus.COMPLETED, processedAt: new Date(), lockedAt: null, lastError: null } });
    });
    const receipt = await prisma.eventConsumerReceipt.findUnique({ where: unique });
    return receipt?.status === EventProcessingStatus.COMPLETED ? "completed" : receipt?.status === EventProcessingStatus.FAILED ? "failed" : "pending";
  } catch (error) {
    const attempt = (existing?.attemptCount ?? 0) + 1;
    const terminal = attempt >= MAX_ATTEMPTS;
    const status = terminal ? "failed" : "pending";
    const lastError = error instanceof Error ? error.message : "Consumer failed";
    const nextAttemptAt = terminal ? null : retryAt(attempt);
    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO "event_consumer_receipts" ("id", "event_id", "consumer_name", "status", "attempt_count", "last_error", "next_attempt_at")
      VALUES (gen_random_uuid(), ${event.id}::uuid, ${name}, ${status}::"event_processing_status", 1, ${lastError}, ${nextAttemptAt})
      ON CONFLICT ("event_id", "consumer_name") DO UPDATE SET
        "status" = EXCLUDED."status", "attempt_count" = "event_consumer_receipts"."attempt_count" + 1,
        "last_error" = EXCLUDED."last_error", "next_attempt_at" = EXCLUDED."next_attempt_at", "locked_at" = NULL, "processed_at" = NULL
      WHERE "event_consumer_receipts"."status" IN ('pending'::"event_processing_status", 'processing'::"event_processing_status")
    `);
    return terminal ? "failed" : "pending";
  }
}

async function finishEvent(event: ClaimedEvent, result: ClaimResult, error?: string) {
  if (result === "completed") {
    await prisma.domainEventRecord.update({ where: { id: event.id }, data: { status: EventProcessingStatus.COMPLETED, processedAt: new Date(), lockedAt: null, nextAttemptAt: null, lastError: null } });
    return;
  }
  if (result === "failed" || event.attemptCount >= MAX_ATTEMPTS) {
    await prisma.domainEventRecord.update({ where: { id: event.id }, data: { status: EventProcessingStatus.FAILED, lockedAt: null, nextAttemptAt: null, lastError: error ?? "A consumer exhausted its retry attempts" } });
    return;
  }
  const receipts = await prisma.eventConsumerReceipt.findMany({ where: { eventId: event.id, status: EventProcessingStatus.PENDING }, select: { nextAttemptAt: true } });
  const nextAttemptAt = receipts.map((receipt) => receipt.nextAttemptAt).filter((date): date is Date => Boolean(date)).sort((a, b) => a.getTime() - b.getTime())[0] ?? retryAt(event.attemptCount);
  await prisma.domainEventRecord.update({ where: { id: event.id }, data: { status: EventProcessingStatus.PENDING, lockedAt: null, nextAttemptAt, lastError: error ?? "One or more consumers need retry" } });
}

// The webhook is an external side effect, so it must run after every database
// transaction has committed. Its durable receipt and stable idempotency key
// make worker retries safe for providers that honor the key.
async function deliverRebuildWebhook(event: DomainEvent): Promise<ClaimResult> {
  if (!env.PUBLIC_SITE_REBUILD_WEBHOOK_URL || !/^(article|author|category|media|menu|page|homepage)\./.test(event.type)) return "completed";
  const unique = { eventId_consumerName: { eventId: event.id, consumerName: "rebuild-webhook" } };
  const now = new Date();
  const claimed = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "event_consumer_receipts" ("id", "event_id", "consumer_name", "status", "attempt_count")
      VALUES (gen_random_uuid(), ${event.id}::uuid, 'rebuild-webhook', 'pending'::"event_processing_status", 0)
      ON CONFLICT ("event_id", "consumer_name") DO NOTHING
    `);
    const rows = await tx.$queryRaw<Array<{ status: string }>>(Prisma.sql`
      UPDATE "event_consumer_receipts"
      SET "status" = 'processing'::"event_processing_status", "attempt_count" = "attempt_count" + 1,
          "locked_at" = ${now}, "next_attempt_at" = NULL, "last_error" = NULL
      WHERE "event_id" = ${event.id}::uuid AND "consumer_name" = 'rebuild-webhook'
        AND ("status" = 'pending'::"event_processing_status" OR
             ("status" = 'processing'::"event_processing_status" AND "locked_at" < ${lockExpiredAt()}))
        AND ("next_attempt_at" IS NULL OR "next_attempt_at" <= ${now})
      RETURNING "status"
    `);
    if (rows.length) return true;
    const receipt = await tx.eventConsumerReceipt.findUnique({ where: unique });
    return receipt?.status === EventProcessingStatus.COMPLETED ? false : null;
  });
  if (claimed === false) return "completed";
  if (claimed === null) return "pending";

  try {
    const response = await fetch(env.PUBLIC_SITE_REBUILD_WEBHOOK_URL, {
      method: "POST",
      headers: { "Idempotency-Key": event.id, "Content-Type": "application/json" },
      body: JSON.stringify({ eventId: event.id, type: event.type }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Public site rebuild webhook returned ${response.status}`);
    await prisma.eventConsumerReceipt.update({ where: unique, data: { status: EventProcessingStatus.COMPLETED, processedAt: new Date(), lockedAt: null, lastError: null, nextAttemptAt: null } });
    return "completed";
  } catch (error) {
    const message = error instanceof Error ? error.message : "Public site rebuild webhook failed";
    const receipt = await prisma.eventConsumerReceipt.findUnique({ where: unique, select: { attemptCount: true } });
    const attempts = receipt?.attemptCount ?? 1;
    await prisma.eventConsumerReceipt.update({ where: unique, data: { status: attempts >= MAX_ATTEMPTS ? EventProcessingStatus.FAILED : EventProcessingStatus.PENDING, lockedAt: null, lastError: message, nextAttemptAt: attempts >= MAX_ATTEMPTS ? null : retryAt(attempts) } });
    return attempts >= MAX_ATTEMPTS ? "failed" : "pending";
  }
}

export async function processNextEvent(): Promise<boolean> {
  const claimed = await claimEvent();
  if (!claimed) return false;
  const event: DomainEvent = { id: claimed.id, type: claimed.type as DomainEvent["type"], payload: claimed.payload as Record<string, unknown>, actorId: claimed.actorId ?? undefined, createdAt: claimed.createdAt };
  let result: ClaimResult = "completed";
  let errorMessage: string | undefined;
  for (const [name, consumer] of eventBus.getConsumers()) {
    try {
      const consumerResult = await runConsumer(event, name, consumer);
      if (consumerResult === "failed") result = "failed";
      else if (consumerResult === "pending" && result !== "failed") result = "pending";
    } catch (error) {
      result = "pending";
      errorMessage = error instanceof Error ? error.message : "Event consumer processing failed";
    }
  }
  // Only notify the build provider after database consumers have committed.
  if (result === "completed") {
    const webhook = await deliverRebuildWebhook(event);
    if (webhook !== "completed") result = webhook;
  }
  await finishEvent(claimed, result, errorMessage);
  return true;
}

async function publishDueArticles() {
  const due = await prisma.article.findMany({
    where: { status: "SCHEDULED", scheduledAt: { lte: new Date() }, deletedAt: null },
    select: { id: true, scheduledByUserId: true, creatorUserId: true },
    orderBy: { scheduledAt: "asc" },
    take: 25,
  });
  for (const article of due) {
    const publishedAt = new Date();
    const publisherUserId = article.scheduledByUserId ?? article.creatorUserId;
    await prisma.$transaction(async (tx) => {
      const result = await tx.article.updateMany({
        where: { id: article.id, status: "SCHEDULED", scheduledAt: { lte: publishedAt }, deletedAt: null },
        data: { status: "PUBLISHED", publishedAt, publisherUserId, scheduledAt: null, scheduledByUserId: null },
      });
      if (!result.count) return;
      const recipients = await tx.articleEditor.findMany({ where: { articleId: article.id }, select: { userId: true } });
      const userIds = [...new Set([article.creatorUserId, ...recipients.map(({ userId }) => userId)])];
      const payload = { articleId: article.id, automatic: true, userIds };
      await tx.auditLog.create({ data: { userId: publisherUserId, action: "article.published", entityType: "article", entityId: article.id, metadata: { automatic: true, scheduledAt: publishedAt.toISOString() } } });
      await tx.domainEventRecord.create({ data: { id: crypto.randomUUID(), type: EventTypes.ArticlePublished, payload, actorId: publisherUserId, createdAt: publishedAt } });
    });
  }
}

export function startEventWorker(logger?: { error: (object: unknown, message: string) => void }, intervalMs = 1_000) {
  let currentTick: Promise<void> | undefined;
  const tick = () => {
    if (currentTick) return currentTick;
    currentTick = (async () => {
    workerLastTickAt = new Date();
    try {
      workerLastError = null;
      await publishDueArticles();
      for (let count = 0; count < 25; count += 1) if (!(await processNextEvent())) break;
    } catch (error) {
      workerLastError = error instanceof Error ? error.message : "Worker tick failed";
      logger?.error(error, "Event worker failed to process a pending event");
    } finally {
      currentTick = undefined;
    }
    })();
    return currentTick;
  };
  workerStartedAt = new Date();
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  void tick();
  return async () => { clearInterval(timer); await currentTick; };
}

export function getEventWorkerStatus() {
  const ageMs = workerLastTickAt ? Date.now() - workerLastTickAt.getTime() : Infinity;
  return { status: workerStartedAt && ageMs < 15_000 && !workerLastError ? "healthy" : "degraded", startedAt: workerStartedAt?.toISOString() ?? null, lastTickAt: workerLastTickAt?.toISOString() ?? null, lastError: workerLastError };
}

export const eventRetryPolicy = { maxAttempts: MAX_ATTEMPTS, delaysMs: RETRY_DELAYS_MS } as const;
