import { Prisma, type PrismaClient } from "@prisma/client";
import type { MeetingStatus, ChangeRequestStatus } from "../domain/types.js";

const MEETING_INCLUDE = {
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

  async findById(id: string) {
    return this.prisma.meeting.findUnique({
      where: { id },
      include: MEETING_INCLUDE,
    });
  }

  async findByPeriod(period: string) {
    return this.prisma.meeting.findUnique({
      where: { period },
      include: MEETING_INCLUDE,
    });
  }

  async list(page: number, limit: number) {
    const [data, total] = await Promise.all([
      this.prisma.meeting.findMany({
        orderBy: { period: "desc" },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          _count: { select: { agendaItems: true } },
          attendances: { select: { present: true } },
        },
      }),
      this.prisma.meeting.count(),
    ]);

    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async updateStatus(id: string, status: MeetingStatus) {
    return this.prisma.meeting.update({
      where: { id },
      data: { status },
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
      depositAmount?: number;
      koshAmount?: number;
      fineAmount?: number;
      fineReason?: string | null;
      interestAmount?: number;
      loanId?: string | null;
    }>,
  ) {
    await this.prisma.$transaction(
      rows.map((r) =>
        this.prisma.meetingCollection.upsert({
          where: { meetingId_memberId: { meetingId, memberId: r.memberId } },
          update: {
            depositAmount: r.depositAmount ?? 0,
            koshAmount: r.koshAmount ?? 0,
            fineAmount: r.fineAmount ?? 0,
            fineReason: r.fineReason ?? null,
            interestAmount: r.interestAmount ?? 0,
            loanId: r.loanId ?? null,
          },
          create: {
            meetingId,
            memberId: r.memberId,
            depositAmount: r.depositAmount ?? 0,
            koshAmount: r.koshAmount ?? 0,
            fineAmount: r.fineAmount ?? 0,
            fineReason: r.fineReason ?? null,
            interestAmount: r.interestAmount ?? 0,
            loanId: r.loanId ?? null,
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
