import { Prisma } from "@prisma/client";
import { eventBus, EventConsumers } from "./event-bus.js";

eventBus.registerConsumer(EventConsumers.AuditLog, async (event, tx) => {
  const settingsEvent = event.type === "settings.updated";
  await tx.auditLog.create({ data: {
    action: settingsEvent ? "settings.updated" : `event.${event.type}`,
    userId: event.actorId ?? null,
    entityType: settingsEvent ? "system_settings" : "domain_event",
    entityId: settingsEvent ? "1" : event.id,
    metadata: { eventId: event.id, createdAt: event.createdAt.toISOString(), payload: event.payload } as Prisma.InputJsonObject,
  } });
});
