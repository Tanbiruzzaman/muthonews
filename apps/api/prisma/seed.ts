import { PrismaClient, RecordStatus } from "@prisma/client";
import { env } from "../src/config/env.js";
import { hashPassword } from "../src/utils/password.js";
import { legacyPermissionAliases, permissionNames } from "../src/constants/permissions.js";
const prisma = new PrismaClient();
const roles = ["Super Admin", "Administrator", "Managing Editor", "News Editor", "Reporter", "Translator", "Photographer", "Guest Writer"];
const permissionDescriptions: Record<string, string> = {
  "logs.view_hidden": "View audit logs hidden by other users.",
  "logs.delete": "Permanently delete audit logs.",
  "logs.manage_retention": "Manage automatic audit log retention policies.",
};

async function main() {
  const email = env.SUPER_ADMIN_EMAIL.trim().toLowerCase();
  const password = env.SUPER_ADMIN_PASSWORD;

  const roleRecords = await Promise.all(roles.map((name) => prisma.role.upsert({
    where: { name }, update: {}, create: { name, description: `Default ${name} role` },
  })));
  const permissionRecords = await Promise.all(permissionNames.map((name) => prisma.permission.upsert({
    where: { name }, update: {}, create: { name, description: permissionDescriptions[name] ?? `${name.split(".")[0]} permission: ${name.split(".")[1]}` },
  })));

  for (const [legacyName, canonicalName] of legacyPermissionAliases) {
    const legacy = await prisma.permission.findUnique({ where: { name: legacyName } });
    if (!legacy) continue;
    if (canonicalName) {
      const canonical = await prisma.permission.findUnique({ where: { name: canonicalName } });
      if (!canonical) throw new Error(`Canonical permission ${canonicalName} was not seeded`);
      const assignments = await prisma.rolePermission.findMany({ where: { permissionId: legacy.id }, select: { roleId: true } });
      await prisma.$transaction([
        ...assignments.map(({ roleId }) => prisma.rolePermission.upsert({
          where: { roleId_permissionId: { roleId, permissionId: canonical.id } },
          update: {}, create: { roleId, permissionId: canonical.id },
        })),
        prisma.permission.delete({ where: { id: legacy.id } }),
      ]);
    } else {
      await prisma.permission.delete({ where: { id: legacy.id } });
    }
  }

  const passwordHash = await hashPassword(password);
  const usernameBase = email.split("@")[0].replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 70) || "admin";
  const admin = await prisma.user.upsert({
    where: { email },
    update: { status: RecordStatus.ACTIVE },
    create: { email, username: usernameBase, passwordHash },
  });

  const superAdmin = roleRecords.find((role) => role.name === "Super Admin");
  if (!superAdmin) throw new Error("Super Admin role was not created");
  await prisma.$transaction([
    ...permissionRecords.map((permission) => prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: superAdmin.id, permissionId: permission.id } },
      update: {}, create: { roleId: superAdmin.id, permissionId: permission.id },
    })),
    prisma.userRole.upsert({
      where: { userId_roleId: { userId: admin.id, roleId: superAdmin.id } },
      update: {}, create: { userId: admin.id, roleId: superAdmin.id },
    }),
  ]);
}

main().finally(() => prisma.$disconnect());
