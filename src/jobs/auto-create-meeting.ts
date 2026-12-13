import type { PrismaClient } from "@prisma/client";

export async function autoCreateMeeting(prisma: PrismaClient): Promise<void> {
  const now = new Date();
  const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

  // Includes soft-deleted meetings on purpose: if an admin deleted this month's
  // meeting, the scheduler must not quietly bring it back.
  const existing = await prisma.meeting.findFirst({ where: { period } });
  if (existing) return;

  const meetingDate = getFirstSaturday(now.getFullYear(), now.getMonth());

  const roster = await prisma.agendaRosterEntry.findMany({
    orderBy: { sortOrder: "asc" },
    include: { member: { select: { id: true, status: true } } },
  });
  const settings = await prisma.groupSettings.findUnique({ where: { id: 1 } });

  let assigneeId: string | null = null;
  if (roster.length > 0 && settings) {
    const startIndex = (settings.lastRosterIndex + 1) % roster.length;
    for (let i = 0; i < roster.length; i++) {
      const idx = (startIndex + i) % roster.length;
      const entry = roster[idx]!;
      if (entry.member.status === "ACTIVE") {
        assigneeId = entry.memberId;
        await prisma.groupSettings.update({
          where: { id: 1 },
          data: { lastRosterIndex: idx },
        });
        break;
      }
    }
  }

  const admin = await prisma.user.findFirst({
    where: { userRoles: { some: { role: { name: "admin" } } } },
    select: { id: true },
  });

  await prisma.meeting.create({
    data: {
      period,
      meetingDate,
      status: "SCHEDULED",
      autoCreated: true,
      agendaAssigneeId: assigneeId,
      createdBy: admin?.id ?? "00000000-0000-0000-0000-000000000000",
    },
  });
}

function getFirstSaturday(year: number, month: number): Date {
  const d = new Date(year, month, 1);
  const dayOfWeek = d.getDay(); // 0=Sun, 6=Sat
  const daysUntilSaturday = (6 - dayOfWeek + 7) % 7;
  d.setDate(1 + daysUntilSaturday);
  return d;
}
