/**
 * Check or import the opening-balance file into the database.
 *
 * Dry run by default (nothing is written). Pass --apply to commit.
 *
 *   npm run db:opening                                 # dry run, default file
 *   npm run db:opening -- --apply                      # write to DB
 *   npm run db:opening -- path/to/file.json --apply    # write a custom file
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { CHART_OF_ACCOUNTS } from '../src/modules/accounting/domain/accounts.js';
import {
  buildOpeningPlan,
  OpeningDataError,
  type OpeningPlan,
} from '../src/modules/opening-balances/domain/opening-plan.js';

const DEFAULT_FILE = resolve('prisma/seed-data/opening-balances.json');

function pad(value: string, width: number, right = false): string {
  return right ? value.padStart(width) : value.padEnd(width);
}

function printPlan(plan: OpeningPlan) {
  console.log(`\nDataset: ${plan.dataset}   Opening date: ${plan.openingDate}`);
  console.log(
    `Transaction ${plan.transaction.ref}: ${plan.transaction.description}`,
  );
  console.log(`Idempotency key: ${plan.transaction.idempotencyKey}\n`);

  console.log('Members');
  console.log(
    `  ${pad('Ref', 5)}${pad('No.', 5)}${pad('Code', 14)}${pad('Name', 20)}${pad('Savings', 12, true)}${pad('Kosh', 10, true)}`,
  );
  for (const m of plan.members) {
    console.log(
      `  ${pad(m.ref, 5)}${pad(String(m.memberNumber), 5)}${pad(m.memberCode, 14)}${pad(m.fullName, 20)}${pad(m.openingSavings, 12, true)}${pad(m.openingKosh, 10, true)}`,
    );
  }

  if (plan.loans.length > 0) {
    console.log('\nLoans');
    for (const l of plan.loans) {
      console.log(
        `  ${l.ref} (${l.memberRef}): outstanding ${l.outstandingPrincipal}, ` +
          `original ${l.originalAmount}, repaid ${l.repaidBeforeMigration}, ${l.monthlyInterestRate}% monthly`,
      );
    }
  }

  console.log('\nJournal');
  console.log(
    `  ${pad('Ref', 6)}${pad('Acct', 6)}${pad('Account', 20)}${pad('Member', 8)}${pad('Loan', 6)}${pad('Debit', 12, true)}${pad('Credit', 12, true)}`,
  );
  for (const j of plan.journal) {
    console.log(
      `  ${pad(j.ref, 6)}${pad(j.accountCode, 6)}${pad(j.accountName, 20)}${pad(j.memberRef ?? '-', 8)}${pad(j.loanRef ?? '-', 6)}${pad(j.debit, 12, true)}${pad(j.credit, 12, true)}`,
    );
  }
  console.log(
    `  ${pad('', 46)}${pad('-'.repeat(10), 12, true)}${pad('-'.repeat(10), 12, true)}`,
  );
  console.log(
    `  ${pad('Total', 46)}${pad(plan.totals.debit, 12, true)}${pad(plan.totals.credit, 12, true)}`,
  );

  console.log('\nDashboard after import should show');
  const d = plan.dashboard;
  console.log(`  Total members        ${d.totalMembers}`);
  console.log(`  Members with loans   ${d.membersWithLoans}`);
  console.log(`  Total savings        Rs. ${d.totalSavings}`);
  console.log(`  Total kosh           Rs. ${d.totalKosh}`);
  console.log(`  Outstanding loans    Rs. ${d.outstandingLoans}`);
  console.log(`  Cash available       Rs. ${d.cashAvailable}`);
  console.log(`  Group fund           Rs. ${d.groupFund}`);
  console.log(`  Total assets         Rs. ${d.totalAssets}`);
}

async function applyPlan(plan: OpeningPlan) {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set');
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'Refusing to run opening-balance import with NODE_ENV=production',
    );
  }

  const prisma = new PrismaClient();
  try {
    const existingTx = await prisma.transaction.findUnique({
      where: { idempotencyKey: plan.transaction.idempotencyKey },
      select: { id: true, transactionDate: true },
    });
    if (existingTx) {
      console.log(
        `\nAlready imported: transaction ${existingTx.id} with key ${plan.transaction.idempotencyKey} already exists. Nothing changed.`,
      );
      return;
    }

    const existingMembers = await prisma.member.findMany({
      where: {
        OR: [
          { memberNumber: { in: plan.members.map((m) => m.memberNumber) } },
          { memberCode: { in: plan.members.map((m) => m.memberCode) } },
        ],
      },
      select: { memberNumber: true, memberCode: true, fullName: true },
    });
    if (existingMembers.length > 0) {
      const list = existingMembers
        .map((m) => `#${m.memberNumber} ${m.memberCode ?? ''} (${m.fullName})`)
        .join(', ');
      throw new Error(
        `Conflicting members already exist: ${list}.\nRun "npm run db:flush -- --yes" first for a clean import.`,
      );
    }

    const admin = await prisma.user.findFirst({
      where: {
        deletedAt: null,
        userRoles: { some: { role: { name: 'admin' } } },
      },
      select: { id: true, email: true },
    });
    if (!admin) {
      throw new Error('No active admin user found. Run db:seed first.');
    }

    const result = await prisma.$transaction(async (tx) => {
      const accountIdByCode = new Map<string, string>();
      for (const acc of CHART_OF_ACCOUNTS) {
        const row = await tx.account.upsert({
          where: { code: acc.code },
          update: {},
          create: {
            code: acc.code,
            name: acc.name,
            type: acc.type,
            isSystem: true,
          },
          select: { id: true, code: true },
        });
        accountIdByCode.set(row.code, row.id);
      }

      const memberIdByRef = new Map<string, string>();
      for (const m of plan.members) {
        const created = await tx.member.create({
          data: {
            memberNumber: m.memberNumber,
            memberCode: m.memberCode,
            fullName: m.fullName,
            phone: m.phone,
            address: m.address,
            joinDate: new Date(m.joinDate),
            status: 'ACTIVE',
          },
          select: { id: true },
        });
        memberIdByRef.set(m.ref, created.id);
      }

      const loanIdByRef = new Map<string, string>();
      for (const l of plan.loans) {
        const memberId = memberIdByRef.get(l.memberRef)!;
        const created = await tx.loan.create({
          data: {
            memberId,
            principalAmount: l.outstandingPrincipal,
            interestRate: l.monthlyInterestRate,
            status: 'DISBURSED',
            purpose: l.purpose,
            disbursementDate: l.disbursementDate
              ? new Date(l.disbursementDate)
              : null,
            approvedBy: admin.id,
            approvedAt: new Date(plan.openingDate),
          },
          select: { id: true },
        });
        loanIdByRef.set(l.ref, created.id);
      }

      const transaction = await tx.transaction.create({
        data: {
          transactionDate: new Date(plan.openingDate),
          description: plan.transaction.description,
          referenceType: 'OPENING_BALANCE',
          referenceId: null,
          status: 'POSTED',
          idempotencyKey: plan.transaction.idempotencyKey,
          createdBy: admin.id,
          entries: {
            create: plan.journal.map((j) => {
              const accountId = accountIdByCode.get(j.accountCode);
              if (!accountId)
                throw new Error(`Account ${j.accountCode} not found`);
              return {
                accountId,
                debitAmount: j.debit,
                creditAmount: j.credit,
                memberId: j.memberRef
                  ? (memberIdByRef.get(j.memberRef) ?? null)
                  : null,
                loanId: j.loanRef ? (loanIdByRef.get(j.loanRef) ?? null) : null,
              };
            }),
          },
        },
        select: { id: true },
      });

      await tx.auditLog.create({
        data: {
          entityType: 'transaction',
          entityId: transaction.id,
          action: 'OPENING_BALANCE_IMPORT',
          changes: {
            dataset: plan.dataset,
            openingDate: plan.openingDate,
            idempotencyKey: plan.transaction.idempotencyKey,
            membersCreated: plan.members.length,
            loansCreated: plan.loans.length,
            journalLines: plan.journal.length,
            totalDebit: plan.totals.debit,
          },
          performedBy: admin.id,
        },
      });

      return {
        transactionId: transaction.id,
        membersCreated: memberIdByRef.size,
        loansCreated: loanIdByRef.size,
        journalLines: plan.journal.length,
      };
    });

    console.log(
      `\nImported successfully (by ${admin.email}):\n` +
        `  Members created:   ${result.membersCreated}\n` +
        `  Loans created:     ${result.loansCreated}\n` +
        `  Transaction ID:    ${result.transactionId}\n` +
        `  Journal entries:   ${result.journalLines}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const fileArg = args.find((a) => !a.startsWith('--'));
  const file = fileArg ? resolve(fileArg) : DEFAULT_FILE;

  const raw = JSON.parse(readFileSync(file, 'utf8'));
  let plan: OpeningPlan;
  try {
    plan = buildOpeningPlan(raw);
  } catch (err) {
    if (err instanceof OpeningDataError) {
      console.error(`\n${err.message}\n\nNothing was written.`);
      process.exitCode = 1;
      return;
    }
    throw err;
  }

  printPlan(plan);

  if (!apply) {
    console.log(
      '\nDry run: nothing was written to the database. Pass --apply to import.',
    );
    return;
  }

  await applyPlan(plan);
}

main().catch((err) => {
  console.error(`\nImport failed: ${err instanceof Error ? err.message : err}`);
  process.exitCode = 1;
});
