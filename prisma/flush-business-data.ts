/**
 * Wipe business data so the group can start again.
 *
 * Deleted: members (and family links, roster, collection remarks), meetings
 * (agenda, attendance, collections, change requests), loans, transactions,
 * journal entries, and audit logs.
 *
 * Kept: users, roles, permissions, role assignments, sessions, the chart of
 * accounts, and group settings. The agenda roster pointer is reset to 0
 * because the roster itself is gone.
 *
 * Without --yes this only prints row counts. It refuses to run when
 * NODE_ENV is production.
 *
 *   npm run db:flush
 *   npm run db:flush -- --yes
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const KEPT = [
  "users",
  "roles",
  "user_roles",
  "permissions",
  "role_permissions",
  "sessions",
  "accounts",
  "group_settings",
] as const;

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** Row counts for every table the flush must never touch. */
async function protectedCounts(db: Tx | typeof prisma) {
  const [users, roles, permissions, userRoles, rolePermissions, sessions, accounts] =
    await Promise.all([
      db.user.count(),
      db.role.count(),
      db.permission.count(),
      db.userRole.count(),
      db.rolePermission.count(),
      db.session.count(),
      db.account.count(),
    ]);
  return { users, roles, permissions, userRoles, rolePermissions, sessions, accounts };
}

async function counts() {
  const [
    members,
    relationships,
    remarks,
    roster,
    meetings,
    loans,
    transactions,
    journalEntries,
    auditLogs,
    users,
    roles,
    permissions,
    accounts,
  ] = await Promise.all([
    prisma.member.count(),
    prisma.memberRelationship.count(),
    prisma.collectionRemark.count(),
    prisma.agendaRosterEntry.count(),
    prisma.meeting.count(),
    prisma.loan.count(),
    prisma.transaction.count(),
    prisma.journalEntry.count(),
    prisma.auditLog.count(),
    prisma.user.count(),
    prisma.role.count(),
    prisma.permission.count(),
    prisma.account.count(),
  ]);
  return {
    members,
    relationships,
    remarks,
    roster,
    meetings,
    loans,
    transactions,
    journalEntries,
    auditLogs,
    users,
    roles,
    permissions,
    accounts,
  };
}

function printCounts(label: string, rows: Awaited<ReturnType<typeof counts>>) {
  console.log(`\n${label}`);
  console.log(`  members              ${rows.members}`);
  console.log(`  family links         ${rows.relationships}`);
  console.log(`  collection remarks   ${rows.remarks}`);
  console.log(`  agenda roster        ${rows.roster}`);
  console.log(`  meetings             ${rows.meetings}`);
  console.log(`  loans                ${rows.loans}`);
  console.log(`  transactions         ${rows.transactions}`);
  console.log(`  journal entries      ${rows.journalEntries}`);
  console.log(`  audit logs           ${rows.auditLogs}`);
  console.log(`  kept users           ${rows.users}`);
  console.log(`  kept roles           ${rows.roles}`);
  console.log(`  kept permissions     ${rows.permissions}`);
  console.log(`  kept accounts        ${rows.accounts}`);
}

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is not set. Run this from the server directory.");
    process.exit(1);
  }
  if (process.env.NODE_ENV === "production") {
    console.error("Refusing to flush while NODE_ENV is production.");
    process.exit(1);
  }

  const before = await counts();
  printCounts("Current rows", before);

  const protectedBefore = await protectedCounts(prisma);
  console.log("\nProtected tables (must not change)");
  console.log(`  ${JSON.stringify(protectedBefore)}`);

  if (!process.argv.includes("--yes")) {
    console.log("\nNothing was deleted. Re-run with --yes to flush.");
    console.log("Kept tables: " + KEPT.join(", "));
    return;
  }

  const deleted = await prisma.$transaction(
    async (tx) => {
      const protectedBefore = await protectedCounts(tx);

      const journalEntries = await tx.journalEntry.deleteMany();
      // Reversals point at the transaction they undo, so the self-reference
      // has to be cleared before the transactions can be deleted together.
      await tx.transaction.updateMany({
        where: { reversalOfId: { not: null } },
        data: { reversalOfId: null },
      });
      const transactions = await tx.transaction.deleteMany();
      // Cascades agenda items, attendance, collections, and change requests.
      const meetings = await tx.meeting.deleteMany();
      const loans = await tx.loan.deleteMany();
      // Cascades family links, collection remarks, and roster entries.
      const members = await tx.member.deleteMany();
      const auditLogs = await tx.auditLog.deleteMany();
      await tx.groupSettings.updateMany({ data: { lastRosterIndex: 0 } });

      // Any drift in the protected tables aborts the whole transaction.
      const protectedAfter = await protectedCounts(tx);
      if (JSON.stringify(protectedBefore) !== JSON.stringify(protectedAfter)) {
        throw new Error(
          `Protected tables changed during flush; rolled back. Before: ${JSON.stringify(protectedBefore)} After: ${JSON.stringify(protectedAfter)}`,
        );
      }

      return {
        journalEntries: journalEntries.count,
        transactions: transactions.count,
        meetings: meetings.count,
        loans: loans.count,
        members: members.count,
        auditLogs: auditLogs.count,
      };
    },
    { timeout: 60_000 },
  );

  console.log("\nDeleted");
  console.log(`  members              ${deleted.members}`);
  console.log(`  meetings             ${deleted.meetings}`);
  console.log(`  loans                ${deleted.loans}`);
  console.log(`  transactions         ${deleted.transactions}`);
  console.log(`  journal entries      ${deleted.journalEntries}`);
  console.log(`  audit logs           ${deleted.auditLogs}`);

  printCounts("Remaining", await counts());
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
