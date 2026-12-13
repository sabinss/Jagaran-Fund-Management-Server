import { PrismaClient } from "@prisma/client";
import { scrypt, randomBytes } from "node:crypto";
import { promisify } from "node:util";
import {
  ALL_PERMISSIONS,
  ROLE_PERMISSIONS,
} from "../src/common/permissions.js";
import {
  CHART_OF_ACCOUNTS,
  ACCOUNTS,
} from "../src/modules/accounting/domain/accounts.js";
import { generateMemberCode } from "../src/modules/members/domain/member-code.js";

const prisma = new PrismaClient();
const scryptAsync = promisify(scrypt);

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

interface MemberSeedData {
  memberNumber: number;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  address: string;
  joinDate: string;
}

interface CollectionSeedData {
  memberNumber: number;
  koshContribution: number;
  totalMonthlyDeposit: number;
  fine: number;
  loanAmount: number;
  loanTakenDate: string | null;
  totalInterestPaid: number;
}

const MEMBERS_DATA: MemberSeedData[] = [
  { memberNumber: 1, firstName: "Ram", lastName: "Sharma", email: "ram.sharma@example.com", phone: "9841012345", address: "Kathmandu-14 Baneshwor", joinDate: "2023-01-15" },
  { memberNumber: 2, firstName: "Sita", lastName: "Adhikari", email: "sita.adhikari@example.com", phone: "9842023456", address: "Lalitpur-10 Jawalakhel", joinDate: "2023-01-15" },
  { memberNumber: 3, firstName: "Hari", lastName: "Thapa", email: "hari.thapa@example.com", phone: "9843034567", address: "Bhaktapur-6 Suryabinayak", joinDate: "2023-01-15" },
  { memberNumber: 4, firstName: "Gita", lastName: "Karki", email: "gita.karki@example.com", phone: "9844045678", address: "Kathmandu-32 Koteshwor", joinDate: "2023-01-15" },
  { memberNumber: 5, firstName: "Bishal", lastName: "Gurung", email: "bishal.gurung@example.com", phone: "9845056789", address: "Kathmandu-7 Chabahil", joinDate: "2023-02-01" },
  { memberNumber: 6, firstName: "Anita", lastName: "Rai", email: "anita.rai@example.com", phone: "9846067890", address: "Lalitpur-5 Pulchowk", joinDate: "2023-02-01" },
  { memberNumber: 7, firstName: "Prakash", lastName: "Tamang", email: "prakash.tamang@example.com", phone: "9847078901", address: "Kathmandu-16 Naxal", joinDate: "2023-02-01" },
  { memberNumber: 8, firstName: "Sunita", lastName: "Magar", email: "sunita.magar@example.com", phone: "9848089012", address: "Bhaktapur-9 Lokanthali", joinDate: "2023-03-01" },
  { memberNumber: 9, firstName: "Dipak", lastName: "Shrestha", email: "dipak.shrestha@example.com", phone: "9849090123", address: "Kathmandu-29 Kalanki", joinDate: "2023-03-01" },
  { memberNumber: 10, firstName: "Kamala", lastName: "Basnet", email: "kamala.basnet@example.com", phone: "9850001234", address: "Lalitpur-22 Godawari", joinDate: "2023-03-01" },
];

const COLLECTIONS_DATA: CollectionSeedData[] = [
  { memberNumber: 1, koshContribution: 1000, totalMonthlyDeposit: 2500, fine: 0, loanAmount: 50000, loanTakenDate: "2023-06-15", totalInterestPaid: 4500 },
  { memberNumber: 2, koshContribution: 1000, totalMonthlyDeposit: 2000, fine: 0, loanAmount: 0, loanTakenDate: null, totalInterestPaid: 0 },
  { memberNumber: 3, koshContribution: 1000, totalMonthlyDeposit: 2500, fine: 200, loanAmount: 30000, loanTakenDate: "2023-09-01", totalInterestPaid: 2100 },
  { memberNumber: 4, koshContribution: 1000, totalMonthlyDeposit: 1500, fine: 0, loanAmount: 0, loanTakenDate: null, totalInterestPaid: 0 },
  { memberNumber: 5, koshContribution: 1000, totalMonthlyDeposit: 3000, fine: 0, loanAmount: 75000, loanTakenDate: "2024-01-10", totalInterestPaid: 5250 },
  { memberNumber: 6, koshContribution: 1000, totalMonthlyDeposit: 2000, fine: 100, loanAmount: 0, loanTakenDate: null, totalInterestPaid: 0 },
  { memberNumber: 7, koshContribution: 1000, totalMonthlyDeposit: 2500, fine: 0, loanAmount: 0, loanTakenDate: null, totalInterestPaid: 0 },
  { memberNumber: 8, koshContribution: 1000, totalMonthlyDeposit: 1500, fine: 0, loanAmount: 0, loanTakenDate: null, totalInterestPaid: 0 },
  { memberNumber: 9, koshContribution: 1000, totalMonthlyDeposit: 2000, fine: 300, loanAmount: 40000, loanTakenDate: "2024-03-20", totalInterestPaid: 2000 },
  { memberNumber: 10, koshContribution: 1000, totalMonthlyDeposit: 2000, fine: 0, loanAmount: 0, loanTakenDate: null, totalInterestPaid: 0 },
];

function generateMonths(startDate: string, count: number): Date[] {
  const dates: Date[] = [];
  const start = new Date(startDate);
  for (let i = 0; i < count; i++) {
    const d = new Date(start);
    d.setMonth(d.getMonth() + i);
    dates.push(d);
  }
  return dates;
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

  // 7. Seed members from CSV data
  const adminUser = await prisma.user.findUnique({ where: { email: adminEmail } });
  const adminUserId = adminUser!.id;

  const accountsByCode: Record<string, string> = {};
  for (const acc of CHART_OF_ACCOUNTS) {
    const dbAcc = await prisma.account.findUnique({ where: { code: acc.code } });
    if (dbAcc) accountsByCode[acc.code] = dbAcc.id;
  }

  const memberIdByNumber: Record<number, string> = {};

  for (const m of MEMBERS_DATA) {
    const existing = await prisma.member.findUnique({
      where: { memberNumber: m.memberNumber },
    });
    if (existing) {
      memberIdByNumber[m.memberNumber] = existing.id;
      continue;
    }

    const member = await prisma.member.create({
      data: {
        memberNumber: m.memberNumber,
        memberCode: generateMemberCode(
          `${m.firstName} ${m.lastName}`,
          m.memberNumber,
        ),
        fullName: `${m.firstName} ${m.lastName}`,
        phone: m.phone,
        address: m.address,
        joinDate: new Date(m.joinDate),
        status: "ACTIVE",
      },
    });
    memberIdByNumber[m.memberNumber] = member.id;
  }
  console.log(`  ${MEMBERS_DATA.length} members seeded`);

  // 8. Seed financial data (collections, loans, fines, interest)
  let txCount = 0;

  for (const c of COLLECTIONS_DATA) {
    const memberId = memberIdByNumber[c.memberNumber]!;
    const memberData = MEMBERS_DATA.find((m) => m.memberNumber === c.memberNumber)!;

    // Monthly savings deposits — spread total across months from join date
    // Rs 100/month is the fixed savings, calculate number of months
    const monthlyAmount = 100;
    const monthCount = Math.round(c.totalMonthlyDeposit / monthlyAmount);
    const depositMonths = generateMonths(memberData.joinDate, monthCount);

    for (const depositDate of depositMonths) {
      const idemKey = `seed-deposit-${c.memberNumber}-${depositDate.toISOString().slice(0, 7)}`;
      const exists = await prisma.transaction.findUnique({ where: { idempotencyKey: idemKey } });
      if (exists) continue;

      await prisma.transaction.create({
        data: {
          transactionDate: depositDate,
          description: `Monthly savings deposit — ${memberData.firstName} ${memberData.lastName}`,
          referenceType: "member_deposit",
          status: "POSTED",
          idempotencyKey: idemKey,
          createdBy: adminUserId,
          entries: {
            create: [
              {
                accountId: accountsByCode[ACCOUNTS.CASH_IN_HAND]!,
                debitAmount: monthlyAmount,
                creditAmount: 0,
                memberId,
              },
              {
                accountId: accountsByCode[ACCOUNTS.MEMBER_DEPOSITS]!,
                debitAmount: 0,
                creditAmount: monthlyAmount,
                memberId,
              },
            ],
          },
        },
      });
      txCount++;
    }

    // Kosh contribution (one-time, on join date)
    const koshKey = `seed-kosh-${c.memberNumber}`;
    const koshExists = await prisma.transaction.findUnique({ where: { idempotencyKey: koshKey } });
    if (!koshExists) {
      await prisma.transaction.create({
        data: {
          transactionDate: new Date(memberData.joinDate),
          description: `Kosh contribution — ${memberData.firstName} ${memberData.lastName}`,
          referenceType: "kosh_contribution",
          status: "POSTED",
          idempotencyKey: koshKey,
          createdBy: adminUserId,
          entries: {
            create: [
              {
                accountId: accountsByCode[ACCOUNTS.CASH_IN_HAND]!,
                debitAmount: c.koshContribution,
                creditAmount: 0,
                memberId,
              },
              {
                accountId: accountsByCode[ACCOUNTS.CONTRIBUTION_INCOME]!,
                debitAmount: 0,
                creditAmount: c.koshContribution,
                memberId,
              },
            ],
          },
        },
      });
      txCount++;
    }

    // Fine (if any)
    if (c.fine > 0) {
      const fineKey = `seed-fine-${c.memberNumber}`;
      const fineExists = await prisma.transaction.findUnique({ where: { idempotencyKey: fineKey } });
      if (!fineExists) {
        await prisma.transaction.create({
          data: {
            transactionDate: new Date(memberData.joinDate),
            description: `Fine charged — ${memberData.firstName} ${memberData.lastName}`,
            referenceType: "fine",
            status: "POSTED",
            idempotencyKey: fineKey,
            createdBy: adminUserId,
            entries: {
              create: [
                {
                  accountId: accountsByCode[ACCOUNTS.CASH_IN_HAND]!,
                  debitAmount: c.fine,
                  creditAmount: 0,
                  memberId,
                },
                {
                  accountId: accountsByCode[ACCOUNTS.FINE_INCOME]!,
                  debitAmount: 0,
                  creditAmount: c.fine,
                  memberId,
                },
              ],
            },
          },
        });
        txCount++;
      }
    }

    // Loan (if any)
    if (c.loanAmount > 0 && c.loanTakenDate) {
      const loanDisbursementDate = new Date(c.loanTakenDate);

      // Create loan record
      let loan = await prisma.loan.findFirst({
        where: { memberId, principalAmount: c.loanAmount, status: "DISBURSED" },
      });

      if (!loan) {
        loan = await prisma.loan.create({
          data: {
            memberId,
            principalAmount: c.loanAmount,
            interestRate: 12,
            status: "DISBURSED",
            purpose: "Personal use",
            disbursementDate: loanDisbursementDate,
            approvedBy: adminUserId,
            approvedAt: loanDisbursementDate,
          },
        });
      }

      // Loan disbursement transaction
      const loanKey = `seed-loan-disburse-${c.memberNumber}`;
      const loanTxExists = await prisma.transaction.findUnique({ where: { idempotencyKey: loanKey } });
      if (!loanTxExists) {
        await prisma.transaction.create({
          data: {
            transactionDate: loanDisbursementDate,
            description: `Loan disbursement — ${memberData.firstName} ${memberData.lastName}`,
            referenceType: "loan_disbursement",
            referenceId: loan.id,
            status: "POSTED",
            idempotencyKey: loanKey,
            createdBy: adminUserId,
            entries: {
              create: [
                {
                  accountId: accountsByCode[ACCOUNTS.LOAN_RECEIVABLES]!,
                  debitAmount: c.loanAmount,
                  creditAmount: 0,
                  memberId,
                  loanId: loan.id,
                },
                {
                  accountId: accountsByCode[ACCOUNTS.CASH_IN_HAND]!,
                  debitAmount: 0,
                  creditAmount: c.loanAmount,
                  memberId,
                  loanId: loan.id,
                },
              ],
            },
          },
        });
        txCount++;
      }

      // Interest payments — spread across months after loan date
      if (c.totalInterestPaid > 0) {
        const monthsOfInterest = Math.max(1, Math.round(c.totalInterestPaid / (c.loanAmount * 0.01)));
        const monthlyInterest = Math.round((c.totalInterestPaid / monthsOfInterest) * 100) / 100;
        const interestMonths = generateMonths(c.loanTakenDate, monthsOfInterest);

        for (let i = 0; i < interestMonths.length; i++) {
          const intDate = interestMonths[i]!;
          // Shift to next month (interest paid in arrears)
          intDate.setMonth(intDate.getMonth() + 1);

          const isLast = i === interestMonths.length - 1;
          const amount = isLast
            ? Math.round((c.totalInterestPaid - monthlyInterest * i) * 100) / 100
            : monthlyInterest;

          const intKey = `seed-interest-${c.memberNumber}-${intDate.toISOString().slice(0, 7)}`;
          const intExists = await prisma.transaction.findUnique({ where: { idempotencyKey: intKey } });
          if (intExists) continue;

          await prisma.transaction.create({
            data: {
              transactionDate: intDate,
              description: `Loan interest payment — ${memberData.firstName} ${memberData.lastName}`,
              referenceType: "interest_payment",
              referenceId: loan.id,
              status: "POSTED",
              idempotencyKey: intKey,
              createdBy: adminUserId,
              entries: {
                create: [
                  {
                    accountId: accountsByCode[ACCOUNTS.CASH_IN_HAND]!,
                    debitAmount: amount,
                    creditAmount: 0,
                    memberId,
                    loanId: loan.id,
                  },
                  {
                    accountId: accountsByCode[ACCOUNTS.INTEREST_INCOME]!,
                    debitAmount: 0,
                    creditAmount: amount,
                    memberId,
                    loanId: loan.id,
                  },
                ],
              },
            },
          });
          txCount++;
        }
      }
    }
  }

  console.log(`  ${txCount} transactions seeded`);

  // 9. Seed group settings
  await prisma.groupSettings.upsert({
    where: { id: 1 },
    update: { defaultFineAmount: 50 },
    create: {
      name: "Jagaran Samuha",
      address: "Kathmandu, Nepal",
      registrationNumber: "JS-2023-001",
      foundedOn: new Date("2023-01-15"),
      defaultFineAmount: 50,
    },
  });
  console.log("  Group settings seeded");

  console.log("Seeding complete.");
}

main()
  .catch((e) => {
    console.error("Seed failed:", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
