import { Prisma, type PrismaClient } from "@prisma/client";
import { Decimal } from "@prisma/client/runtime/library";
import type { MeetingStatus, ChangeRequestStatus, PaymentMethod } from "../domain/types.js";

const MEETING_INCLUDE = {
  agendaAssignee: { select: { fullName: true } },
  agendaItems: { orderBy: { sortOrder: "asc" as const } },
  attendances: {
    include: { member: { select: { memberNumber: true, fullName: true } } },
  },
  collections: {
    include: { member: { select: { memberNumber: true, fullName: true } } },
  },
  changeRequests: { orderBy: { requestedAt: "desc" as const } },
} satisfies Prisma.MeetingInclude;

export class MeetingRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async create(data: { period: string; meetingDate: string; createdBy: string }) {
    return this.prisma.meeting.create({
      data: {
        period: data.period,
        meetingDate: new Date(data.meetingDate),
        createdBy: data.createdBy,
      },
      include: MEETING_INCLUDE,
    });
  }

  /** Deleted meetings are invisible everywhere except the admin "deleted" list. */
  async findById(id: string) {
    return this.prisma.meeting.findFirst({
      where: { id, deletedAt: null },
      include: MEETING_INCLUDE,
    });
  }

  async findByPeriod(period: string) {
    return this.prisma.meeting.findFirst({
      where: { period, deletedAt: null },
      include: MEETING_INCLUDE,
    });
  }

  /** @param deleted true lists only soft-deleted meetings, false only live ones. */
  async list(page: number, limit: number, deleted = false) {
    const where = deleted ? { deletedAt: { not: null } } : { deletedAt: null };
    const [data, total] = await Promise.all([
      this.prisma.meeting.findMany({
        where,
        orderBy: deleted ? { deletedAt: "desc" } : { period: "desc" },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          _count: { select: { agendaItems: true } },
          attendances: { select: { present: true } },
          agendaAssignee: { select: { fullName: true } },
        },
      }),
      this.prisma.meeting.count({ where }),
    ]);

    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async getUserNames(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  /**
   * Soft delete. The row stays (with who, when and why) and the same
   * transaction writes the audit entry, so neither can exist without the other.
   */
  async softDelete(
    meeting: { id: string; period: string; meetingDate: Date; status: string },
    reason: string,
    deletedBy: string,
  ): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.meeting.update({
        where: { id: meeting.id, deletedAt: null },
        data: { deletedAt: new Date(), deletedBy, deleteReason: reason },
      }),
      this.prisma.auditLog.create({
        data: {
          entityType: "meeting",
          entityId: meeting.id,
          action: "SOFT_DELETE",
          changes: {
            reason,
            period: meeting.period,
            meetingDate: meeting.meetingDate.toISOString().slice(0, 10),
            statusAtDeletion: meeting.status,
          },
          performedBy: deletedBy,
        },
      }),
    ]);
  }

  async updateStatus(id: string, status: MeetingStatus) {
    return this.prisma.meeting.update({
      where: { id },
      data: { status },
      include: MEETING_INCLUDE,
    });
  }

  async updateAssignee(id: string, agendaAssigneeId: string | null) {
    return this.prisma.meeting.update({
      where: { id },
      data: { agendaAssigneeId },
      include: MEETING_INCLUDE,
    });
  }

  async addAgendaItem(meetingId: string, title: string, description: string | null, sortOrder: number) {
    return this.prisma.meetingAgendaItem.create({
      data: { meetingId, title, description, sortOrder },
    });
  }

  async updateAgendaItem(id: string, data: { title?: string; description?: string | null; sortOrder?: number }) {
    return this.prisma.meetingAgendaItem.update({ where: { id }, data });
  }

  async deleteAgendaItem(id: string) {
    return this.prisma.meetingAgendaItem.delete({ where: { id } });
  }

  async getAgendaCount(meetingId: string) {
    return this.prisma.meetingAgendaItem.count({ where: { meetingId } });
  }

  async upsertAttendances(meetingId: string, records: Array<{ memberId: string; present: boolean }>) {
    await this.prisma.$transaction(
      records.map((r) =>
        this.prisma.meetingAttendance.upsert({
          where: { meetingId_memberId: { meetingId, memberId: r.memberId } },
          update: { present: r.present },
          create: { meetingId, memberId: r.memberId, present: r.present },
        }),
      ),
    );
  }

  async getAttendances(meetingId: string) {
    return this.prisma.meetingAttendance.findMany({
      where: { meetingId },
      include: { member: { select: { memberNumber: true, fullName: true } } },
    });
  }

  async upsertCollections(
    meetingId: string,
    rows: Array<{
      memberId: string;
      /** Omit to leave an existing row's method untouched (e.g. auto-fines). */
      paymentMethod?: PaymentMethod;
      depositAmount?: number;
      koshAmount?: number;
      fineAmount?: number;
      fineReason?: string | null;
      interestAmount?: number;
      principalAmount?: number;
      loanId?: string | null;
      remarks?: string | null;
    }>,
  ) {
    await this.prisma.$transaction(
      rows.map((r) =>
        this.prisma.meetingCollection.upsert({
          where: { meetingId_memberId: { meetingId, memberId: r.memberId } },
          update: {
            paymentMethod: r.paymentMethod,
            depositAmount: r.depositAmount ?? 0,
            koshAmount: r.koshAmount ?? 0,
            fineAmount: r.fineAmount ?? 0,
            fineReason: r.fineReason ?? null,
            interestAmount: r.interestAmount ?? 0,
            principalAmount: r.principalAmount ?? 0,
            loanId: r.loanId ?? null,
            remarks: r.remarks ?? null,
          },
          create: {
            meetingId,
            memberId: r.memberId,
            paymentMethod: r.paymentMethod ?? "CASH",
            depositAmount: r.depositAmount ?? 0,
            koshAmount: r.koshAmount ?? 0,
            fineAmount: r.fineAmount ?? 0,
            fineReason: r.fineReason ?? null,
            interestAmount: r.interestAmount ?? 0,
            principalAmount: r.principalAmount ?? 0,
            loanId: r.loanId ?? null,
            remarks: r.remarks ?? null,
          },
        }),
      ),
    );
  }

  async getCollections(meetingId: string) {
    return this.prisma.meetingCollection.findMany({
      where: { meetingId },
      include: { member: { select: { memberNumber: true, fullName: true } } },
      orderBy: { member: { memberNumber: "asc" } },
    });
  }

  async getActiveMembers() {
    return this.prisma.member.findMany({
      where: { status: "ACTIVE", deletedAt: null },
      select: { id: true, memberNumber: true, fullName: true },
      orderBy: { memberNumber: "asc" },
    });
  }

  async getActiveLoansForMembers(memberIds: string[]) {
    const loans = await this.prisma.loan.findMany({
      where: {
        memberId: { in: memberIds },
        status: "DISBURSED",
      },
      select: {
        id: true,
        memberId: true,
        principalAmount: true,
        interestRate: true,
        disbursementDate: true,
      },
    });

    const loanIds = loans.map((l) => l.id);
    const repayments = await this.prisma.meetingCollection.groupBy({
      by: ["loanId"],
      where: {
        loanId: { in: loanIds },
        meeting: { status: "APPROVED" },
      },
      _sum: { principalAmount: true },
    });

    const repaidMap = new Map(
      repayments.map((r) => [r.loanId, r._sum.principalAmount]),
    );

    return loans.map((l) => ({
      ...l,
      repaidPrincipal: repaidMap.get(l.id) ?? new Decimal(0),
    }));
  }

  async getDefaultFineAmount(): Promise<string> {
    const settings = await this.prisma.groupSettings.findUnique({
      where: { id: 1 },
      select: { defaultFineAmount: true },
    });
    return settings?.defaultFineAmount?.toString() ?? "50";
  }

  async createChangeRequest(meetingId: string, reason: string, requestedBy: string) {
    return this.prisma.meetingChangeRequest.create({
      data: { meetingId, reason, requestedBy },
    });
  }

  async findChangeRequestById(id: string) {
    return this.prisma.meetingChangeRequest.findUnique({ where: { id } });
  }

  async getChangeRequests(meetingId: string) {
    return this.prisma.meetingChangeRequest.findMany({
      where: { meetingId },
      orderBy: { requestedAt: "desc" },
    });
  }

  async updateChangeRequest(id: string, data: {
    status: ChangeRequestStatus;
    resolvedBy: string;
    resolution?: string;
  }) {
    return this.prisma.meetingChangeRequest.update({
      where: { id },
      data: {
        status: data.status,
        resolvedBy: data.resolvedBy,
        resolvedAt: new Date(),
        resolution: data.resolution ?? null,
      },
    });
  }
}
