import type { PrismaClient, User } from "@prisma/client";

export interface UserWithAuth {
  id: string;
  name: string;
  email: string;
  status: string;
  passwordHash: string | null;
  roles: string[];
  permissions: string[];
  /** The member record this login belongs to, if one has been linked. */
  memberId?: string | null;
}

export class UserRepository {
  constructor(private readonly prisma: PrismaClient) {}

  /** Includes soft-deleted users on purpose: the email stays reserved. */
  async findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { email } });
  }

  async findById(id: string): Promise<User | null> {
    return this.prisma.user.findFirst({ where: { id, deletedAt: null } });
  }

  async findByIdWithAuth(id: string): Promise<UserWithAuth | null> {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: {
        member: { select: { id: true, deletedAt: true } },
        userRoles: {
          include: {
            role: {
              include: {
                rolePermissions: {
                  include: { permission: true },
                },
              },
            },
          },
        },
      },
    });

    if (!user) return null;

    const roles = user.userRoles.map((ur) => ur.role.name);
    const permissions = [
      ...new Set(
        user.userRoles.flatMap((ur) =>
          ur.role.rolePermissions.map((rp) => rp.permission.code),
        ),
      ),
    ];

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      status: user.status,
      passwordHash: user.passwordHash,
      roles,
      permissions,
      memberId: user.member && !user.member.deletedAt ? user.member.id : null,
    };
  }

  /** Each role the user holds, with the permissions that role grants. */
  async findRolesWithPermissions(
    userId: string,
  ): Promise<Array<{ name: string; permissions: string[] }>> {
    const userRoles = await this.prisma.userRole.findMany({
      where: { userId },
      orderBy: { role: { name: "asc" } },
      include: {
        role: {
          include: {
            rolePermissions: {
              include: { permission: true },
              orderBy: { permission: { code: "asc" } },
            },
          },
        },
      },
    });

    return userRoles.map((ur) => ({
      name: ur.role.name,
      permissions: ur.role.rolePermissions.map((rp) => rp.permission.code),
    }));
  }

  async findByEmailWithAuth(email: string): Promise<UserWithAuth | null> {
    const user = await this.prisma.user.findFirst({
      where: { email, deletedAt: null },
      include: {
        userRoles: {
          include: {
            role: {
              include: {
                rolePermissions: {
                  include: { permission: true },
                },
              },
            },
          },
        },
      },
    });

    if (!user) return null;

    const roles = user.userRoles.map((ur) => ur.role.name);
    const permissions = [
      ...new Set(
        user.userRoles.flatMap((ur) =>
          ur.role.rolePermissions.map((rp) => rp.permission.code),
        ),
      ),
    ];

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      status: user.status,
      passwordHash: user.passwordHash,
      roles,
      permissions,
    };
  }

  async create(data: {
    name: string;
    email: string;
    activationTokenHash: string;
    activationExpiresAt: Date;
    roleNames: string[];
  }): Promise<User> {
    return this.prisma.user.create({
      data: {
        name: data.name,
        email: data.email,
        activationTokenHash: data.activationTokenHash,
        activationExpiresAt: data.activationExpiresAt,
        userRoles: {
          create: await Promise.all(
            data.roleNames.map(async (roleName) => {
              const role = await this.prisma.role.findUniqueOrThrow({
                where: { name: roleName },
              });
              return { roleId: role.id };
            }),
          ),
        },
      },
    });
  }

  async activate(id: string, passwordHash: string): Promise<User> {
    const [user] = await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id },
        data: {
          status: "ACTIVE",
          passwordHash,
          activationTokenHash: null,
          activationExpiresAt: null,
        },
      }),
      this.prisma.member.updateMany({
        where: { userId: id, status: "PENDING" },
        data: { status: "ACTIVE" },
      }),
    ]);
    return user;
  }

  /**
   * Replace the pending user's activation token. Overwriting the stored hash
   * is what invalidates any previously issued link.
   */
  async rotateActivationToken(
    id: string,
    activationTokenHash: string,
    activationExpiresAt: Date,
    performedBy: string,
  ): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id },
        data: { activationTokenHash, activationExpiresAt },
      }),
      this.prisma.auditLog.create({
        data: {
          entityType: "user",
          entityId: id,
          action: "RESEND_INVITATION",
          performedBy,
        },
      }),
    ]);
  }

  async findByActivationTokenHash(hash: string): Promise<User | null> {
    return this.prisma.user.findFirst({
      where: { activationTokenHash: hash, deletedAt: null },
    });
  }

  async updateStatus(
    id: string,
    status: "ACTIVE" | "INACTIVE",
    performedBy: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { status } });
      // Deactivation revokes every refresh session immediately.
      if (status === "INACTIVE") {
        await tx.session.deleteMany({ where: { userId: id } });
      }
      await tx.auditLog.create({
        data: {
          entityType: "user",
          entityId: id,
          action: status === "INACTIVE" ? "DEACTIVATE" : "REACTIVATE",
          changes: { status },
          performedBy,
        },
      });
    });
  }

  /**
   * Soft delete: the row is kept (email stays reserved, history stays
   * intact) but hidden from every query and unable to authenticate.
   * Any linked member is unlinked so the member record can be re-linked.
   */
  async softDelete(id: string, performedBy: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id },
        data: {
          deletedAt: new Date(),
          status: "INACTIVE",
          activationTokenHash: null,
          activationExpiresAt: null,
        },
      }),
      this.prisma.member.updateMany({
        where: { userId: id },
        data: { userId: null },
      }),
      this.prisma.session.deleteMany({ where: { userId: id } }),
      this.prisma.auditLog.create({
        data: {
          entityType: "user",
          entityId: id,
          action: "SOFT_DELETE",
          performedBy,
        },
      }),
    ]);
  }

  async countActiveAdmins(excludeUserId: string): Promise<number> {
    return this.prisma.user.count({
      where: {
        id: { not: excludeUserId },
        deletedAt: null,
        status: "ACTIVE",
        userRoles: { some: { role: { name: "admin" } } },
      },
    });
  }

  async replaceRoles(userId: string, roleNames: string[]): Promise<void> {
    await this.prisma.userRole.deleteMany({ where: { userId } });
    for (const roleName of roleNames) {
      const role = await this.prisma.role.findUniqueOrThrow({
        where: { name: roleName },
      });
      await this.prisma.userRole.create({
        data: { userId, roleId: role.id },
      });
    }
  }

  async findAllRoles(): Promise<
    Array<{ name: string; description: string | null }>
  > {
    const roles = await this.prisma.role.findMany({
      orderBy: { name: "asc" },
      select: { name: true, description: true },
    });
    return roles;
  }

  async findAll(): Promise<
    Array<{
      id: string;
      name: string;
      email: string;
      status: string;
      createdAt: Date;
      roles: string[];
    }>
  > {
    const users = await this.prisma.user.findMany({
      where: { deletedAt: null },
      include: {
        userRoles: { include: { role: true } },
      },
      orderBy: { createdAt: "asc" },
    });

    return users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      status: u.status,
      createdAt: u.createdAt,
      roles: u.userRoles.map((ur) => ur.role.name),
    }));
  }
}
