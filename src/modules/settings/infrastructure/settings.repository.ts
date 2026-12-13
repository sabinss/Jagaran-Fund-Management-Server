import type { PrismaClient, Prisma } from "@prisma/client";

/** The group profile is a single row with this id (see the check constraint). */
export const GROUP_SETTINGS_ID = 1;

/** Audit rows need a UUID entity id, so the group profile gets a fixed one. */
export const GROUP_SETTINGS_AUDIT_ID = "00000000-0000-0000-0000-000000000001";

export const DEFAULT_GROUP_NAME = "Hamro Bachat Samuha";

export interface GroupSettingsRecord {
  name: string;
  address: string | null;
  registrationNumber: string | null;
  foundedOn: Date | null;
  defaultFineAmount: import("@prisma/client/runtime/library").Decimal;
  defaultDepositAmount: import("@prisma/client/runtime/library").Decimal;
  defaultKoshAmount: import("@prisma/client/runtime/library").Decimal;
  defaultInterestRate: import("@prisma/client/runtime/library").Decimal;
  updatedAt: Date;
}

export interface GroupSettingsUpdate {
  name?: string;
  address?: string | null;
  registrationNumber?: string | null;
  foundedOn?: Date | null;
  defaultFineAmount?: number;
  defaultDepositAmount?: number;
  defaultKoshAmount?: number;
  defaultInterestRate?: number;
}

export interface RoleWithPermissions {
  name: string;
  description: string | null;
  permissions: string[];
}

export class SettingsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async getGroupSettings(): Promise<GroupSettingsRecord> {
    return this.prisma.groupSettings.upsert({
      where: { id: GROUP_SETTINGS_ID },
      update: {},
      create: { id: GROUP_SETTINGS_ID, name: DEFAULT_GROUP_NAME },
    });
  }

  /** Updates the profile and writes its audit row in one transaction. */
  async updateGroupSettings(
    data: GroupSettingsUpdate,
    changes: Prisma.InputJsonObject,
    performedBy: string,
  ): Promise<GroupSettingsRecord> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.groupSettings.update({
        where: { id: GROUP_SETTINGS_ID },
        data,
      });
      await tx.auditLog.create({
        data: {
          entityType: "group_settings",
          entityId: GROUP_SETTINGS_AUDIT_ID,
          action: "UPDATE",
          changes,
          performedBy,
        },
      });
      return updated;
    });
  }

  async listRolesWithPermissions(): Promise<RoleWithPermissions[]> {
    const roles = await this.prisma.role.findMany({
      orderBy: { name: "asc" },
      select: {
        name: true,
        description: true,
        rolePermissions: { select: { permission: { select: { code: true } } } },
      },
    });

    return roles.map((role) => ({
      name: role.name,
      description: role.description,
      permissions: role.rolePermissions
        .map((rp) => rp.permission.code)
        .sort(),
    }));
  }
}
