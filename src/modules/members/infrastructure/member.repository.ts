import type { PrismaClient, Member, MemberStatus, Prisma } from "@prisma/client";

export interface MemberFilters {
  search?: string;
  status?: MemberStatus;
  page: number;
  limit: number;
}

export interface RelationshipInfo {
  id: string;
  relatedMemberId: string;
  relationship: string;
  relatedMember: {
    id: string;
    memberNumber: number;
    fullName: string;
  };
}

export interface MemberWithUser {
  id: string;
  memberNumber: number;
  memberCode: string | null;
  fullName: string;
  phone: string | null;
  address: string | null;
  joinDate: Date;
  status: MemberStatus;
  userId: string | null;
  createdAt: Date;
  updatedAt: Date;
  user: { id: string; name: string; email: string; status?: string } | null;
  relationships?: RelationshipInfo[];
}

/** A list row: the member plus the roles of its linked account. */
export interface MemberListItem extends MemberWithUser {
  /** Role names of the linked account. Empty when unlinked or the account is inactive or deleted. */
  accountRoles: string[];
}

type MemberListRow = Member & {
  user: {
    id: string;
    name: string;
    email: string;
    status: string;
    deletedAt: Date | null;
    userRoles: Array<{ role: { name: string } }>;
  } | null;
};

/** Strips account internals and reduces roles to names for the list. */
export function toMemberListItem(row: MemberListRow): MemberListItem {
  const { user, ...member } = row;
  const accountIsActive = user !== null && user.status === "ACTIVE" && user.deletedAt === null;
  return {
    ...member,
    user: user ? { id: user.id, name: user.name, email: user.email } : null,
    accountRoles: accountIsActive ? user.userRoles.map((ur) => ur.role.name) : [],
  };
}

export interface PaginatedResult<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export class MemberRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findAll(filters: MemberFilters): Promise<PaginatedResult<MemberListItem>> {
    const where: Prisma.MemberWhereInput = { deletedAt: null };

    if (filters.status) {
      where.status = filters.status;
    }

    if (filters.search) {
      const term = filters.search;
      where.OR = [
        { fullName: { contains: term, mode: "insensitive" } },
        { phone: { contains: term, mode: "insensitive" } },
        { address: { contains: term, mode: "insensitive" } },
        { memberCode: { contains: term, mode: "insensitive" } },
      ];

      const asNumber = parseInt(term, 10);
      if (!isNaN(asNumber)) {
        where.OR.push({ memberNumber: asNumber });
      }
    }

    const [rows, total] = await Promise.all([
      this.prisma.member.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              status: true,
              deletedAt: true,
              userRoles: { select: { role: { select: { name: true } } } },
            },
          },
        },
        orderBy: { memberNumber: "asc" },
        skip: (filters.page - 1) * filters.limit,
        take: filters.limit,
      }),
      this.prisma.member.count({ where }),
    ]);

    return {
      data: rows.map(toMemberListItem),
      total,
      page: filters.page,
      limit: filters.limit,
      totalPages: Math.ceil(total / filters.limit),
    };
  }

  async findById(id: string): Promise<MemberWithUser | null> {
    return this.prisma.member.findFirst({
      where: { id, deletedAt: null },
      include: {
        user: { select: { id: true, name: true, email: true, status: true } },
        relationships: {
          where: { relatedMember: { deletedAt: null } },
          select: {
            id: true,
            relatedMemberId: true,
            relationship: true,
            relatedMember: {
              select: { id: true, memberNumber: true, fullName: true },
            },
          },
        },
      },
    });
  }

  /** Includes soft-deleted members on purpose: numbers are never reused. */
  async findByMemberNumber(memberNumber: number): Promise<Member | null> {
    return this.prisma.member.findUnique({ where: { memberNumber } });
  }

  async create(data: {
    memberNumber: number;
    memberCode: string;
    fullName: string;
    phone?: string;
    address?: string;
    joinDate: Date;
    userId?: string;
  }): Promise<Member> {
    return this.prisma.member.create({ data });
  }

  async update(
    id: string,
    data: Partial<{
      fullName: string;
      phone: string | null;
      address: string | null;
      joinDate: Date;
      status: MemberStatus;
      userId: string | null;
    }>,
  ): Promise<MemberWithUser> {
    return this.prisma.member.update({
      where: { id },
      data,
      include: {
        user: { select: { id: true, name: true, email: true, status: true } },
      },
    });
  }

  /** Soft delete the member; unlink the user so the account can be re-linked. */
  async softDelete(id: string, performedBy: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.member.update({
        where: { id },
        data: { deletedAt: new Date(), status: "INACTIVE", userId: null },
      }),
      this.prisma.auditLog.create({
        data: {
          entityType: "member",
          entityId: id,
          action: "SOFT_DELETE",
          performedBy,
        },
      }),
    ]);
  }

  async recordAudit(
    id: string,
    action: string,
    changes: Prisma.InputJsonObject,
    performedBy: string,
  ): Promise<void> {
    await this.prisma.auditLog.create({
      data: { entityType: "member", entityId: id, action, changes, performedBy },
    });
  }

  async countOpenLoans(memberId: string): Promise<number> {
    return this.prisma.loan.count({
      where: {
        memberId,
        status: { in: ["PENDING", "APPROVED", "DISBURSED"] },
      },
    });
  }

  async nextMemberNumber(): Promise<number> {
    const last = await this.prisma.member.findFirst({
      orderBy: { memberNumber: "desc" },
      select: { memberNumber: true },
    });
    return (last?.memberNumber ?? 0) + 1;
  }

  async existsByUserId(userId: string): Promise<boolean> {
    const count = await this.prisma.member.count({ where: { userId } });
    return count > 0;
  }

  async addRelationship(
    memberId: string,
    relatedMemberId: string,
    relationship: string,
  ): Promise<void> {
    await this.prisma.memberRelationship.create({
      data: { memberId, relatedMemberId, relationship },
    });
  }

  async removeRelationship(id: string): Promise<void> {
    await this.prisma.memberRelationship.delete({ where: { id } });
  }

  async findRelationship(memberId: string, relatedMemberId: string) {
    return this.prisma.memberRelationship.findUnique({
      where: { memberId_relatedMemberId: { memberId, relatedMemberId } },
    });
  }

  async findRelationshipById(id: string) {
    return this.prisma.memberRelationship.findUnique({ where: { id } });
  }

  async importMany(
    members: Array<{
      memberNumber: number;
      memberCode: string;
      fullName: string;
      phone?: string;
      address?: string;
      joinDate: Date;
      status?: MemberStatus;
    }>,
  ): Promise<number> {
    const result = await this.prisma.member.createMany({
      data: members,
      skipDuplicates: true,
    });
    return result.count;
  }
}
