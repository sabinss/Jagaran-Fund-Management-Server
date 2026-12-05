import { PrismaClient } from "@prisma/client";
import { scrypt, randomBytes } from "node:crypto";
import { promisify } from "node:util";
import {
  ALL_PERMISSIONS,
  ROLE_PERMISSIONS,
} from "../src/common/permissions.js";
import { CHART_OF_ACCOUNTS } from "../src/modules/accounting/domain/accounts.js";

const prisma = new PrismaClient();
const scryptAsync = promisify(scrypt);

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

async function main() {
  console.log("Seeding database...");

  // 1. Seed permissions
  const permissionRecords: Record<string, string> = {};
  for (const code of ALL_PERMISSIONS) {
    const module = code.split(":")[0]!;
    const permission = await prisma.permission.upsert({
      where: { code },
      update: {},
      create: {
        code,
        module,
        description: code.replace(":", " — ").replaceAll("_", " "),
      },
    });
    permissionRecords[code] = permission.id;
  }
  console.log(`  ${ALL_PERMISSIONS.length} permissions seeded`);

  // 2. Seed roles
  const roleNames = ["admin", "president", "treasurer", "committee_member", "member"];
  const roleRecords: Record<string, string> = {};

  for (const name of roleNames) {
    const role = await prisma.role.upsert({
      where: { name },
      update: {},
      create: {
        name,
        description: name.replaceAll("_", " "),
        isSystem: true,
      },
    });
    roleRecords[name] = role.id;
  }
  console.log(`  ${roleNames.length} roles seeded`);

  // 3. Assign permissions to roles
  for (const [roleName, permissions] of Object.entries(ROLE_PERMISSIONS)) {
    const roleId = roleRecords[roleName];
    if (!roleId) continue;

    for (const permCode of permissions) {
      const permId = permissionRecords[permCode];
      if (!permId) continue;

      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId, permissionId: permId } },
        update: {},
        create: { roleId, permissionId: permId },
      });
    }
  }
  console.log("  Role-permission mappings created");

  // 4. Create default admin user
  const adminEmail = "admin@kosh.local";
  const existingAdmin = await prisma.user.findUnique({
    where: { email: adminEmail },
  });

  if (!existingAdmin) {
    const passwordHash = await hashPassword("admin123");
    const adminRoleId = roleRecords["admin"]!;

    await prisma.user.create({
      data: {
        name: "System Admin",
        email: adminEmail,
        status: "ACTIVE",
        passwordHash,
        userRoles: {
          create: { roleId: adminRoleId },
        },
      },
    });
    console.log(`  Admin user created (${adminEmail} / admin123)`);
  } else {
    console.log(`  Admin user already exists (${adminEmail})`);
  }

  // 5. Seed chart of accounts
  for (const account of CHART_OF_ACCOUNTS) {
    await prisma.account.upsert({
      where: { code: account.code },
      update: { name: account.name, type: account.type },
      create: {
        code: account.code,
        name: account.name,
        type: account.type,
        isSystem: true,
      },
    });
  }
  console.log(`  ${CHART_OF_ACCOUNTS.length} accounts seeded`);

  // 6. Clean up old role names from Phase 1 seed
  const oldRoles = ["super_admin", "secretary"];
  for (const name of oldRoles) {
    const old = await prisma.role.findUnique({ where: { name } });
    if (old) {
      await prisma.rolePermission.deleteMany({ where: { roleId: old.id } });
      await prisma.userRole.deleteMany({ where: { roleId: old.id } });
      await prisma.role.delete({ where: { name } });
      console.log(`  Removed old role: ${name}`);
    }
  }

  console.log("Seeding complete.");
}

main()
  .catch((e) => {
    console.error("Seed failed:", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
