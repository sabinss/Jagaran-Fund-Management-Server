import type { MemberStatus } from "@prisma/client";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../../common/errors/app-error.js";
import { generateMemberCode } from "../domain/member-code.js";
import type {
  MemberRepository,
  MemberFilters,
} from "../infrastructure/member.repository.js";

export class MemberService {
  constructor(private readonly memberRepo: MemberRepository) {}

  async list(filters: MemberFilters) {
    return this.memberRepo.findAll(filters);
  }

  async getById(id: string) {
    const member = await this.memberRepo.findById(id);
    if (!member) throw new NotFoundError("Member not found");
    return member;
  }

  async create(data: {
    memberNumber?: number;
    fullName: string;
    phone?: string;
    address?: string;
    joinDate: string;
    userId?: string;
  }) {
    const memberNumber =
      data.memberNumber ?? (await this.memberRepo.nextMemberNumber());

    const existing = await this.memberRepo.findByMemberNumber(memberNumber);
    if (existing) {
      throw new ConflictError(
        `Member number ${memberNumber} is already taken`,
      );
    }

    if (data.userId) {
      const linked = await this.memberRepo.existsByUserId(data.userId);
      if (linked) {
        throw new ConflictError(
          "This user account is already linked to another member",
        );
      }
    }

    return this.memberRepo.create({
      memberNumber,
      memberCode: generateMemberCode(data.fullName, memberNumber),
      fullName: data.fullName,
      phone: data.phone,
      address: data.address,
      joinDate: new Date(data.joinDate),
      userId: data.userId,
    });
  }

  async nextNumber() {
    const memberNumber = await this.memberRepo.nextMemberNumber();
    return { memberNumber };
  }

  async update(
    id: string,
    data: {
      fullName?: string;
      phone?: string | null;
      address?: string | null;
      joinDate?: string;
      status?: MemberStatus;
      userId?: string | null;
    },
    options: { canChangeStatus?: boolean } = {},
  ) {
    const member = await this.memberRepo.findById(id);
    if (!member) throw new NotFoundError("Member not found");

    if (data.status && data.status !== member.status && !options.canChangeStatus) {
      throw new ForbiddenError(
        "Insufficient permissions to change member status",
      );
    }

    if (data.userId) {
      const linked = await this.memberRepo.existsByUserId(data.userId);
      if (linked && data.userId !== member.userId) {
        throw new ConflictError(
          "This user account is already linked to another member",
        );
      }
    }

    return this.memberRepo.update(id, {
      ...data,
      joinDate: data.joinDate ? new Date(data.joinDate) : undefined,
    });
  }

  async updateStatus(id: string, status: MemberStatus, actorId?: string) {
    const member = await this.memberRepo.findById(id);
    if (!member) throw new NotFoundError("Member not found");

    if (member.status === status) {
      throw new BadRequestError(`Member is already ${status.toLowerCase()}`);
    }

    const updated = await this.memberRepo.update(id, { status });
    if (actorId) {
      await this.memberRepo.recordAudit(
        id,
        "STATUS_CHANGE",
        { from: member.status, to: status },
        actorId,
      );
    }
    return updated;
  }

  async delete(id: string, actorId: string): Promise<void> {
    const member = await this.memberRepo.findById(id);
    if (!member) throw new NotFoundError("Member not found");

    const openLoans = await this.memberRepo.countOpenLoans(id);
    if (openLoans > 0) {
      throw new ConflictError(
        "Cannot delete a member with pending or outstanding loans",
        "MEMBER_HAS_OPEN_LOANS",
      );
    }

    await this.memberRepo.softDelete(id, actorId);
  }

  async addRelationship(
    memberId: string,
    relatedMemberId: string,
    relationship: string,
  ) {
    if (memberId === relatedMemberId) {
      throw new BadRequestError("Cannot create a relationship with oneself");
    }

    const member = await this.memberRepo.findById(memberId);
    if (!member) throw new NotFoundError("Member not found");

    const related = await this.memberRepo.findById(relatedMemberId);
    if (!related) throw new NotFoundError("Related member not found");

    const existing = await this.memberRepo.findRelationship(
      memberId,
      relatedMemberId,
    );
    if (existing) {
      throw new ConflictError("Relationship already exists between these members");
    }

    const inverseMap: Record<string, string> = {
      spouse: "spouse",
      parent: "child",
      child: "parent",
      sibling: "sibling",
    };
    const inverseType = inverseMap[relationship];
    if (!inverseType) {
      throw new BadRequestError(
        `Invalid relationship type. Use: ${Object.keys(inverseMap).join(", ")}`,
      );
    }

    await this.memberRepo.addRelationship(memberId, relatedMemberId, relationship);
    await this.memberRepo.addRelationship(relatedMemberId, memberId, inverseType);

    return this.memberRepo.findById(memberId);
  }

  async removeRelationship(memberId: string, relationshipId: string) {
    const rel = await this.memberRepo.findRelationshipById(relationshipId);
    if (!rel || rel.memberId !== memberId) {
      throw new NotFoundError("Relationship not found");
    }

    const inverse = await this.memberRepo.findRelationship(
      rel.relatedMemberId,
      rel.memberId,
    );

    await this.memberRepo.removeRelationship(relationshipId);
    if (inverse) {
      await this.memberRepo.removeRelationship(inverse.id);
    }

    return this.memberRepo.findById(memberId);
  }

  async importMembers(
    rows: Array<{
      memberNumber: number;
      fullName: string;
      phone?: string;
      address?: string;
      joinDate: string;
      status?: string;
    }>,
  ) {
    const parsed = rows.map((r) => ({
      memberNumber: r.memberNumber,
      memberCode: generateMemberCode(r.fullName, r.memberNumber),
      fullName: r.fullName,
      phone: r.phone,
      address: r.address,
      joinDate: new Date(r.joinDate),
      status: (r.status as MemberStatus) || ("ACTIVE" as MemberStatus),
    }));

    const count = await this.memberRepo.importMany(parsed);
    return { imported: count, total: rows.length, skipped: rows.length - count };
  }
}
