import type { PrismaClient } from "@prisma/client";

export class RosterRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async getRoster() {
    return this.prisma.agendaRosterEntry.findMany({
      orderBy: { sortOrder: "asc" },
      include: {
        member: {
          select: { id: true, memberNumber: true, fullName: true, status: true },
        },
      },
    });
  }

  async setRoster(memberIds: string[]) {
    await this.prisma.$transaction(async (tx) => {
      await tx.agendaRosterEntry.deleteMany();
      if (memberIds.length > 0) {
        await tx.agendaRosterEntry.createMany({
          data: memberIds.map((memberId, i) => ({
            memberId,
            sortOrder: i,
          })),
        });
      }
      await tx.groupSettings.update({
        where: { id: 1 },
        data: { lastRosterIndex: 0 },
      });
    });
  }

  async getActiveMembers() {
    return this.prisma.member.findMany({
      where: { status: "ACTIVE", deletedAt: null },
      select: { id: true, memberNumber: true, fullName: true },
      orderBy: { memberNumber: "asc" },
    });
  }

  async getLastRosterIndex(): Promise<number> {
    const settings = await this.prisma.groupSettings.findUnique({
      where: { id: 1 },
      select: { lastRosterIndex: true },
    });
    return settings?.lastRosterIndex ?? 0;
  }
}
