import { Prisma, type PrismaClient } from "@prisma/client";
import { Decimal } from "@prisma/client/runtime/library";
import { BadRequestError } from "../../../common/errors/app-error.js";
import { ACCOUNTS } from "../domain/accounts.js";
import type {
  BalanceSide,
  CollectionKind,
  CollectionMemberRow,
  CollectionPreparation,
  GeneralLedgerAccount,
  GeneralLedgerEntry,
  GeneralLedgerResponse,
  MemberStatement,
  MemberStatementRow,
  PostTransactionInput,
  StatementCategory,
  TransactionWithEntries,
  AccountBalance,
  MemberLedgerEntry,
} from "../domain/types.js";

/**
 * Statuses that represent posted ledger activity.
 *
 * A reversed transaction keeps its original lines (status = REVERSED) AND has a
 * separate offsetting reversal transaction (status = POSTED, reversalOfId set).
 * Including both ensures original + reversal mathematically cancel to zero while
 * preserving the full immutable audit trail and excluding any unposted/draft rows.
 */
const LEDGER_STATUSES: Array<"POSTED" | "REVERSED"> = ["POSTED", "REVERSED"];

function formatJournalRef(transactionId: string): string {
  return `JE-${transactionId.slice(0, 8).toUpperCase()}`;
}

function normalBalanceSide(accountType: string): BalanceSide {
  return accountType === "ASSET" || accountType === "EXPENSE" ? "Dr" : "Cr";
}

function signedToDisplay(
  signedBalance: Decimal,
  normalSide: BalanceSide,
): { amount: string; side: BalanceSide } {
  if (signedBalance.isNegative()) {
    return {
      amount: signedBalance.abs().toFixed(2),
      side: normalSide === "Dr" ? "Cr" : "Dr",
    };
  }
  return {
    amount: signedBalance.toFixed(2),
    side: normalSide,
  };
}

const TRANSACTION_INCLUDE = {
  entries: {
    include: {
      account: { select: { code: true, name: true, type: true } },
    },
    orderBy: { debitAmount: "desc" as const },
  },
} satisfies Prisma.TransactionInclude;

export class AccountingRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async getAccountIdByCode(code: string): Promise<string | null> {
    const account = await this.prisma.account.findUnique({
      where: { code },
      select: { id: true },
    });
    return account?.id ?? null;
  }

  async postTransaction(
    input: PostTransactionInput,
    externalTx?: Parameters<Parameters<PrismaClient['$transaction']>[0]>[0],
  ): Promise<TransactionWithEntries> {
    if (input.entries.length < 2) {
      throw new BadRequestError(
        "A double-entry transaction must have at least two journal entries",
      );
    }

    let totalDebit = new Decimal(0);
    let totalCredit = new Decimal(0);
    for (const entry of input.entries) {
      const dr = new Decimal(entry.debitAmount);
      const cr = new Decimal(entry.creditAmount);
      if (dr.isNegative() || cr.isNegative()) {
        throw new BadRequestError("Journal entry amounts must be non-negative");
      }
      if (dr.isZero() && cr.isZero()) {
        throw new BadRequestError(
          "Each journal entry line must have a positive debit or credit amount",
        );
      }
      if (dr.greaterThan(0) && cr.greaterThan(0)) {
        throw new BadRequestError(
          "A single journal entry line cannot have both debit and credit amounts",
        );
      }
      totalDebit = totalDebit.plus(dr);
      totalCredit = totalCredit.plus(cr);
    }

    if (!totalDebit.equals(totalCredit)) {
      throw new BadRequestError(
        `Unbalanced journal entry: total debits (${totalDebit.toFixed(2)}) must equal total credits (${totalCredit.toFixed(2)})`,
      );
    }

    const accountCodeToId = new Map<string, string>();
    const uniqueCodes = [...new Set(input.entries.map((e) => e.accountCode))];

    const client = externalTx ?? this.prisma;
    const accounts = await client.account.findMany({
      where: { code: { in: uniqueCodes } },
      select: { id: true, code: true },
    });

    for (const acc of accounts) {
      accountCodeToId.set(acc.code, acc.id);
    }

    for (const code of uniqueCodes) {
      if (!accountCodeToId.has(code)) {
        throw new Error(`Account code "${code}" not found`);
      }
    }

    const doWork = async (tx: Parameters<Parameters<PrismaClient['$transaction']>[0]>[0]) => {
      const transaction = await tx.transaction.create({
        data: {
          transactionDate: new Date(input.transactionDate),
          description: input.description,
          referenceType: input.referenceType,
          referenceId: input.referenceId,
          idempotencyKey: input.idempotencyKey,
          createdBy: input.createdBy,
          entries: {
            create: input.entries.map((entry) => ({
              accountId: accountCodeToId.get(entry.accountCode)!,
              debitAmount: new Decimal(entry.debitAmount),
              creditAmount: new Decimal(entry.creditAmount),
              memberId: entry.memberId,
              loanId: entry.loanId,
            })),
          },
        },
        include: TRANSACTION_INCLUDE,
      });

      await tx.auditLog.create({
        data: {
          entityType: "transaction",
          entityId: transaction.id,
          action: "POST",
          changes: {
            description: input.description,
            idempotencyKey: input.idempotencyKey,
            entries: input.entries as unknown as Prisma.InputJsonValue,
          } as Prisma.InputJsonObject,
          performedBy: input.createdBy,
        },
      });

      return transaction;
    };

    if (externalTx) {
      return doWork(externalTx);
    }
    return this.prisma.$transaction(doWork);
  }

  async reverseTransaction(
    originalId: string,
    reason: string,
    performedBy: string,
  ): Promise<TransactionWithEntries> {
    return this.prisma.$transaction(async (tx) => {
      const original = await tx.transaction.findUnique({
        where: { id: originalId },
        include: TRANSACTION_INCLUDE,
      });

      if (!original) throw new Error("Transaction not found");
      if (original.status === "REVERSED") {
        throw new Error("Transaction is already reversed");
      }

      const existingReversal = await tx.transaction.findUnique({
        where: { reversalOfId: originalId },
      });
      if (existingReversal) {
        throw new Error("A reversal already exists for this transaction");
      }

      const reversalEntries = original.entries.map((entry) => ({
        accountId: entry.accountId,
        debitAmount: entry.creditAmount,
        creditAmount: entry.debitAmount,
        memberId: entry.memberId,
        loanId: entry.loanId,
      }));

      const reversal = await tx.transaction.create({
        data: {
          transactionDate: new Date(),
          description: `REVERSAL: ${reason} (original: ${original.description})`,
          referenceType: original.referenceType,
          referenceId: original.referenceId,
          reversalOfId: originalId,
          idempotencyKey: `REVERSAL:${originalId}`,
          createdBy: performedBy,
          entries: { create: reversalEntries },
        },
        include: TRANSACTION_INCLUDE,
      });

      await tx.transaction.update({
        where: { id: originalId },
        data: { status: "REVERSED" },
      });

      await tx.auditLog.create({
        data: {
          entityType: "transaction",
          entityId: reversal.id,
          action: "REVERSE",
          changes: {
            originalTransactionId: originalId,
            reason,
          },
          performedBy,
        },
      });

      return reversal;
    });
  }

  async findTransactionById(
    id: string,
  ): Promise<TransactionWithEntries | null> {
    return this.prisma.transaction.findUnique({
      where: { id },
      include: TRANSACTION_INCLUDE,
    });
  }

  async findTransactionByIdempotencyKey(
    key: string,
  ): Promise<TransactionWithEntries | null> {
    return this.prisma.transaction.findUnique({
      where: { idempotencyKey: key },
      include: TRANSACTION_INCLUDE,
    });
  }

  async findTransactions(filters: {
    startDate?: string;
    endDate?: string;
    referenceType?: string;
    status?: string;
    page: number;
    limit: number;
  }): Promise<{
    data: TransactionWithEntries[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> {
    const where: Prisma.TransactionWhereInput = {};

    if (filters.startDate || filters.endDate) {
      where.transactionDate = {};
      if (filters.startDate) where.transactionDate.gte = new Date(filters.startDate);
      if (filters.endDate) where.transactionDate.lte = new Date(filters.endDate);
    }
    if (filters.referenceType) where.referenceType = filters.referenceType;
    if (filters.status) where.status = filters.status as "POSTED" | "REVERSED";

    const [data, total] = await Promise.all([
      this.prisma.transaction.findMany({
        where,
        include: TRANSACTION_INCLUDE,
        orderBy: { createdAt: "desc" },
        skip: (filters.page - 1) * filters.limit,
        take: filters.limit,
      }),
      this.prisma.transaction.count({ where }),
    ]);

    return {
      data,
      total,
      page: filters.page,
      limit: filters.limit,
      totalPages: Math.ceil(total / filters.limit),
    };
  }

  async getAccountBalance(accountCode: string): Promise<string> {
    const account = await this.prisma.account.findUnique({
      where: { code: accountCode },
      select: { id: true, type: true },
    });
    if (!account) throw new Error(`Account ${accountCode} not found`);

    const result = await this.prisma.journalEntry.aggregate({
      where: {
        accountId: account.id,
        transaction: { status: { in: LEDGER_STATUSES } },
      },
      _sum: { debitAmount: true, creditAmount: true },
    });

    const debits = result._sum.debitAmount ?? new Decimal(0);
    const credits = result._sum.creditAmount ?? new Decimal(0);

    // ASSET and EXPENSE have debit normal balance; LIABILITY, INCOME, EQUITY have credit normal
    if (account.type === "ASSET" || account.type === "EXPENSE") {
      return debits.minus(credits).toString();
    }
    return credits.minus(debits).toString();
  }

  async getAllAccountBalances(): Promise<AccountBalance[]> {
    const accounts = await this.prisma.account.findMany({
      orderBy: { code: "asc" },
    });

    const balances: AccountBalance[] = [];

    for (const account of accounts) {
      const result = await this.prisma.journalEntry.aggregate({
        where: {
          accountId: account.id,
          transaction: { status: { in: LEDGER_STATUSES } },
        },
        _sum: { debitAmount: true, creditAmount: true },
      });

      const debits = result._sum.debitAmount ?? new Decimal(0);
      const credits = result._sum.creditAmount ?? new Decimal(0);

      let balance: Decimal;
      if (account.type === "ASSET" || account.type === "EXPENSE") {
        balance = debits.minus(credits);
      } else {
        balance = credits.minus(debits);
      }

      balances.push({
        accountCode: account.code,
        accountName: account.name,
        accountType: account.type,
        balance: balance.toString(),
      });
    }

    return balances;
  }

  /**
   * Net amount each member has paid into a collection stream.
   *
   * - contributions: credits to Contribution Income on `contribution` transactions
   * - fines: credits to Fine Receivables on `fine_collection` transactions
   *   (cash actually collected, not fines merely imposed)
   *
   * Only live payments count: a reversed transaction and its offsetting
   * reversal entry are both left out, so neither inflates nor deflates a total.
   */
  async getCollectionByMember(
    accountCode: string,
    referenceTypes: string[],
  ): Promise<CollectionMemberRow[]> {
    const rows = await this.prisma.$queryRaw<
      Array<{
        memberId: string;
        memberNumber: number;
        fullName: string;
        removed: boolean;
        amount: Decimal;
        payments: bigint;
        lastPaidOn: string | null;
      }>
    >(Prisma.sql`
      SELECT m.id AS "memberId",
             m.member_number AS "memberNumber",
             m.full_name AS "fullName",
             (m.deleted_at IS NOT NULL) AS "removed",
             SUM(je.credit_amount - je.debit_amount) AS "amount",
             COUNT(DISTINCT t.id) AS "payments",
             TO_CHAR(MAX(t.transaction_date), 'YYYY-MM-DD') AS "lastPaidOn"
      FROM journal_entries je
      JOIN transactions t ON t.id = je.transaction_id
      JOIN accounts a ON a.id = je.account_id
      JOIN members m ON m.id = COALESCE(je.member_id, t.reference_id)
      WHERE a.code = ${accountCode}
        AND t.reference_type IN (${Prisma.join(referenceTypes)})
        AND t.status = 'POSTED'
        AND t.reversal_of_id IS NULL
      GROUP BY m.id
      HAVING SUM(je.credit_amount - je.debit_amount) > 0
      ORDER BY m.member_number ASC
    `);

    return rows.map((r) => ({
      memberId: r.memberId,
      memberNumber: Number(r.memberNumber),
      fullName: r.fullName,
      removed: r.removed,
      amount: new Decimal(r.amount).toString(),
      payments: Number(r.payments),
      lastPaidOn: r.lastPaidOn,
    }));
  }

  async getMemberBalance(memberId: string, accountCode: string): Promise<string> {
    const account = await this.prisma.account.findUnique({
      where: { code: accountCode },
      select: { id: true, type: true },
    });
    if (!account) throw new Error(`Account ${accountCode} not found`);

    const result = await this.prisma.journalEntry.aggregate({
      where: {
        accountId: account.id,
        memberId,
        transaction: { status: { in: LEDGER_STATUSES } },
      },
      _sum: { debitAmount: true, creditAmount: true },
    });

    const debits = result._sum.debitAmount ?? new Decimal(0);
    const credits = result._sum.creditAmount ?? new Decimal(0);

    if (account.type === "ASSET" || account.type === "EXPENSE") {
      return debits.minus(credits).toString();
    }
    return credits.minus(debits).toString();
  }

  async getMemberLedger(
    memberId: string,
    accountCode?: string,
  ): Promise<MemberLedgerEntry[]> {
    const where: Prisma.JournalEntryWhereInput = {
      memberId,
      transaction: { status: { in: LEDGER_STATUSES } },
    };

    if (accountCode) {
      const account = await this.prisma.account.findUnique({
        where: { code: accountCode },
        select: { id: true },
      });
      if (account) where.accountId = account.id;
    }

    const entries = await this.prisma.journalEntry.findMany({
      where,
      include: {
        transaction: { select: { id: true, transactionDate: true, description: true } },
        account: { select: { code: true, name: true } },
      },
      orderBy: { transaction: { transactionDate: "asc" } },
    });

    return entries.map((e) => ({
      transactionId: e.transaction.id,
      transactionDate: e.transaction.transactionDate,
      description: e.transaction.description,
      debitAmount: e.debitAmount,
      creditAmount: e.creditAmount,
      accountCode: e.account.code,
      accountName: e.account.name,
    }));
  }

  async getLoanBalance(loanId: string): Promise<string> {
    const account = await this.prisma.account.findUnique({
      where: { code: "1100" },
      select: { id: true },
    });
    if (!account) throw new Error("Loan Receivables account not found");

    const result = await this.prisma.journalEntry.aggregate({
      where: {
        accountId: account.id,
        loanId,
        transaction: { status: { in: LEDGER_STATUSES } },
      },
      _sum: { debitAmount: true, creditAmount: true },
    });

    const debits = result._sum.debitAmount ?? new Decimal(0);
    const credits = result._sum.creditAmount ?? new Decimal(0);

    return debits.minus(credits).toString();
  }

  /**
   * Raw data behind the monthly collection sheet: who can be charged, who has
   * a live loan or unpaid fines, and what has already been posted for the
   * period. The service turns this into per-member rows.
   */
  async getRemarksForPeriod(
    period: string,
  ): Promise<Array<{ memberId: string; remarks: string }>> {
    return this.prisma.collectionRemark.findMany({
      where: { period },
      select: { memberId: true, remarks: true },
    });
  }

  /**
   * Upserts the note, or deletes it when `remarks` is empty. The audit entry
   * records who changed what, but not the note text itself.
   */
  async saveRemark(input: {
    memberId: string;
    period: string;
    remarks: string;
    performedBy: string;
  }): Promise<void> {
    const key = { memberId_period: { memberId: input.memberId, period: input.period } };
    const audit = { period: input.period, memberId: input.memberId };

    await this.prisma.$transaction(async (tx) => {
      if (input.remarks === "") {
        const existing = await tx.collectionRemark.findUnique({ where: { ...key } });
        if (!existing) return;
        await tx.collectionRemark.delete({ where: { id: existing.id } });
        await tx.auditLog.create({
          data: {
            entityType: "collection_remark",
            entityId: existing.id,
            action: "DELETE",
            changes: audit,
            performedBy: input.performedBy,
          },
        });
        return;
      }

      const row = await tx.collectionRemark.upsert({
        where: { ...key },
        create: {
          memberId: input.memberId,
          period: input.period,
          remarks: input.remarks,
          updatedBy: input.performedBy,
        },
        update: { remarks: input.remarks, updatedBy: input.performedBy },
      });
      await tx.auditLog.create({
        data: {
          entityType: "collection_remark",
          entityId: row.id,
          action: "UPSERT",
          changes: audit,
          performedBy: input.performedBy,
        },
      });
    });
  }

  async getCollectionPreparation(period: string): Promise<CollectionPreparation> {
    const [year, month] = period.split("-").map(Number) as [number, number];
    const periodStart = new Date(Date.UTC(year, month - 1, 1));
    const nextPeriodStart = new Date(Date.UTC(year, month, 1));

    const members = await this.prisma.member.findMany({
      where: { status: "ACTIVE", deletedAt: null },
      select: { id: true, memberNumber: true, fullName: true },
      orderBy: { memberNumber: "asc" },
    });

    const loanRows = await this.prisma.$queryRaw<
      Array<{
        loanId: string;
        memberId: string;
        principalAmount: Decimal;
        interestRate: Decimal;
        outstandingBalance: Decimal;
      }>
    >(Prisma.sql`
      SELECT l.id AS "loanId",
             l.member_id AS "memberId",
             l.principal_amount AS "principalAmount",
             l.interest_rate AS "interestRate",
             COALESCE(SUM(je.debit_amount - je.credit_amount), 0) AS "outstandingBalance"
      FROM loans l
      LEFT JOIN journal_entries je ON je.loan_id = l.id
        AND je.account_id = (SELECT id FROM accounts WHERE code = '1100')
        AND EXISTS (SELECT 1 FROM transactions t WHERE t.id = je.transaction_id AND t.status IN ('POSTED', 'REVERSED'))
      WHERE l.status = 'DISBURSED'
      GROUP BY l.id
      HAVING COALESCE(SUM(je.debit_amount - je.credit_amount), 0) > 0
      ORDER BY l.created_at ASC
    `);

    const fineRows = await this.prisma.$queryRaw<
      Array<{ memberId: string; outstandingFines: Decimal }>
    >(Prisma.sql`
      SELECT je.member_id AS "memberId",
             SUM(je.debit_amount - je.credit_amount) AS "outstandingFines"
      FROM journal_entries je
      JOIN accounts a ON a.id = je.account_id
      JOIN transactions t ON t.id = je.transaction_id
      WHERE a.code = '1200'
        AND t.status IN ('POSTED', 'REVERSED')
        AND je.member_id IS NOT NULL
      GROUP BY je.member_id
      HAVING SUM(je.debit_amount - je.credit_amount) > 0
    `);

    // Status is deliberately not filtered: a reversed deposit still holds its
    // idempotency key, so it cannot be recorded again for the same period.
    const periodPayments = await this.prisma.transaction.findMany({
      where: {
        OR: [
          { idempotencyKey: { startsWith: "DEPOSIT:", endsWith: `:${period}` } },
          { idempotencyKey: { startsWith: "CONTRIB:", endsWith: `:${period}` } },
        ],
      },
      select: { referenceId: true, referenceType: true, status: true },
    });

    const loanIds = loanRows.map((r) => r.loanId);
    const interestRows =
      loanIds.length === 0
        ? []
        : await this.prisma.transaction.findMany({
            where: {
              status: "POSTED",
              referenceId: { in: loanIds },
              referenceType: { in: ["interest_payment", "loan_repayment"] },
              transactionDate: { gte: periodStart, lt: nextPeriodStart },
              entries: { some: { account: { code: "3001" } } },
            },
            select: { referenceId: true },
          });

    return {
      members,
      loans: loanRows.map((r) => ({
        loanId: r.loanId,
        memberId: r.memberId,
        principalAmount: new Decimal(r.principalAmount).toString(),
        interestRate: new Decimal(r.interestRate).toString(),
        outstandingBalance: new Decimal(r.outstandingBalance).toString(),
      })),
      fineBalances: fineRows.map((r) => ({
        memberId: r.memberId,
        outstandingFines: new Decimal(r.outstandingFines).toString(),
      })),
      periodPayments: periodPayments
        .filter((t) => t.referenceId)
        .map((t) => ({
          memberId: t.referenceId as string,
          kind: t.referenceType === "deposit" ? ("deposit" as const) : ("contribution" as const),
          status: t.status,
        })),
      loanIdsWithInterest: [
        ...new Set(interestRows.map((t) => t.referenceId as string)),
      ],
    };
  }

  async getSavingsReport(): Promise<{
    members: Array<{
      memberId: string;
      memberNumber: number;
      fullName: string;
      savings: string;
      kosh: string;
    }>;
    totals: { savings: string; kosh: string };
  }> {
    const rows = await this.prisma.$queryRaw<
      Array<{
        memberId: string;
        memberNumber: number;
        fullName: string;
        savings: Decimal;
        kosh: Decimal;
      }>
    >(Prisma.sql`
      SELECT m.id AS "memberId",
             m.member_number AS "memberNumber",
             m.full_name AS "fullName",
             COALESCE(SUM(CASE WHEN a.code = '2001' THEN je.credit_amount - je.debit_amount ELSE 0 END), 0) AS "savings",
             COALESCE(SUM(CASE WHEN a.code = '3002' THEN je.credit_amount - je.debit_amount ELSE 0 END), 0) AS "kosh"
      FROM members m
      LEFT JOIN journal_entries je ON je.member_id = m.id
        AND EXISTS (SELECT 1 FROM transactions t WHERE t.id = je.transaction_id AND t.status IN ('POSTED', 'REVERSED'))
      LEFT JOIN accounts a ON a.id = je.account_id AND a.code IN ('2001', '3002')
      WHERE m.deleted_at IS NULL
      GROUP BY m.id
      ORDER BY m.member_number ASC
    `);

    let totalSavings = new Decimal(0);
    let totalKosh = new Decimal(0);
    const members = rows.map((r) => {
      const s = new Decimal(r.savings);
      const k = new Decimal(r.kosh);
      totalSavings = totalSavings.plus(s);
      totalKosh = totalKosh.plus(k);
      return {
        memberId: r.memberId,
        memberNumber: Number(r.memberNumber),
        fullName: r.fullName,
        savings: s.toFixed(2),
        kosh: k.toFixed(2),
      };
    });

    return {
      members,
      totals: { savings: totalSavings.toFixed(2), kosh: totalKosh.toFixed(2) },
    };
  }

  async getDetailedTrialBalance(filters?: {
    startDate?: string;
    endDate?: string;
  }): Promise<{
    accounts: Array<{
      accountCode: string;
      accountName: string;
      accountType: string;
      totalDebit: string;
      totalCredit: string;
      balance: string;
      balanceSide: BalanceSide;
    }>;
    totals: { totalDebits: string; totalCredits: string; isBalanced: boolean };
  }> {
    const accounts = await this.prisma.account.findMany({ orderBy: { code: "asc" } });

    const txDateFilter: Prisma.DateTimeFilter | undefined =
      filters?.startDate || filters?.endDate
        ? {
            ...(filters?.startDate ? { gte: new Date(filters.startDate) } : {}),
            ...(filters?.endDate ? { lte: new Date(filters.endDate) } : {}),
          }
        : undefined;

    const groups = await this.prisma.journalEntry.groupBy({
      by: ["accountId"],
      where: {
        transaction: {
          status: { in: LEDGER_STATUSES },
          ...(txDateFilter ? { transactionDate: txDateFilter } : {}),
        },
      },
      _sum: { debitAmount: true, creditAmount: true },
    });

    const sumsByAccount = new Map(
      groups.map((g) => [
        g.accountId,
        {
          debit: g._sum.debitAmount ?? new Decimal(0),
          credit: g._sum.creditAmount ?? new Decimal(0),
        },
      ]),
    );

    let grandDebit = new Decimal(0);
    let grandCredit = new Decimal(0);

    const result = accounts
      .map((acc) => {
        const sums = sumsByAccount.get(acc.id);
        const dr = sums?.debit ?? new Decimal(0);
        const cr = sums?.credit ?? new Decimal(0);
        grandDebit = grandDebit.plus(dr);
        grandCredit = grandCredit.plus(cr);

        const normalSide = normalBalanceSide(acc.type);
        const signed = normalSide === "Dr" ? dr.minus(cr) : cr.minus(dr);
        const display = signedToDisplay(signed, normalSide);

        return {
          accountCode: acc.code,
          accountName: acc.name,
          accountType: acc.type,
          totalDebit: dr.toFixed(2),
          totalCredit: cr.toFixed(2),
          balance: display.amount,
          balanceSide: display.side,
        };
      })
      .filter((a) => !(a.totalDebit === "0.00" && a.totalCredit === "0.00"));

    return {
      accounts: result,
      totals: {
        totalDebits: grandDebit.toFixed(2),
        totalCredits: grandCredit.toFixed(2),
        isBalanced: grandDebit.equals(grandCredit),
      },
    };
  }

  async getTrialBalance(): Promise<{
    totalDebits: string;
    totalCredits: string;
    isBalanced: boolean;
  }> {
    const result = await this.prisma.journalEntry.aggregate({
      where: { transaction: { status: { in: LEDGER_STATUSES } } },
      _sum: { debitAmount: true, creditAmount: true },
    });

    const totalDebits = result._sum.debitAmount ?? new Decimal(0);
    const totalCredits = result._sum.creditAmount ?? new Decimal(0);

    return {
      totalDebits: totalDebits.toString(),
      totalCredits: totalCredits.toString(),
      isBalanced: totalDebits.equals(totalCredits),
    };
  }

  /**
   * Journal listing, paginated by TRANSACTION. A member or account filter selects
   * whole transactions that contain a matching line, and every line of those
   * transactions is returned. A transaction is therefore never shown with only
   * some of its lines, and Dr always equals Cr within each transaction.
   */
  async findJournalTransactions(filters: {
    memberId?: string;
    accountCode?: string;
    startDate?: string;
    endDate?: string;
    referenceType?: string;
    status?: "POSTED" | "REVERSED";
    page: number;
    limit: number;
  }) {
    const txWhere: Prisma.TransactionWhereInput = {};
    if (filters.startDate || filters.endDate) {
      txWhere.transactionDate = {};
      if (filters.startDate) txWhere.transactionDate.gte = new Date(filters.startDate);
      if (filters.endDate) txWhere.transactionDate.lte = new Date(filters.endDate);
    }
    if (filters.referenceType) txWhere.referenceType = filters.referenceType;
    if (filters.status) txWhere.status = filters.status;
    if (filters.accountCode) {
      txWhere.entries = { some: { account: { code: filters.accountCode } } };
    }
    if (filters.memberId) {
      // Older contribution rows carry the member only on transaction.referenceId
      // (the line-level memberId was added later), so match both.
      txWhere.AND = [
        {
          OR: [
            { entries: { some: { memberId: filters.memberId } } },
            { referenceId: filters.memberId },
          ],
        },
      ];
    }

    const [txs, total, agg] = await Promise.all([
      this.prisma.transaction.findMany({
        where: txWhere,
        orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }, { id: "asc" }],
        skip: (filters.page - 1) * filters.limit,
        take: filters.limit,
        include: {
          entries: {
            orderBy: [{ debitAmount: "desc" }, { creditAmount: "desc" }],
            include: {
              account: { select: { code: true, name: true, type: true } },
              member: { select: { id: true, memberNumber: true, memberCode: true, fullName: true } },
            },
          },
        },
      }),
      this.prisma.transaction.count({ where: txWhere }),
      // Totals over every line of every matching transaction (not just this page),
      // so the grand totals are also balanced.
      this.prisma.journalEntry.aggregate({
        where: { transaction: txWhere },
        _sum: { debitAmount: true, creditAmount: true },
      }),
    ]);

    return {
      transactions: txs.map((t) => {
        const debit = t.entries.reduce((s, e) => s.plus(e.debitAmount), new Decimal(0));
        const credit = t.entries.reduce((s, e) => s.plus(e.creditAmount), new Decimal(0));
        return {
          id: t.id,
          journalRef: formatJournalRef(t.id),
          transactionDate: t.transactionDate.toISOString().slice(0, 10),
          description: t.description,
          referenceType: t.referenceType,
          status: t.status,
          isReversal: t.reversalOfId !== null,
          totalDebit: debit.toString(),
          totalCredit: credit.toString(),
          isBalanced: debit.equals(credit),
          entries: t.entries.map((e) => ({
            id: e.id,
            accountCode: e.account.code,
            accountName: e.account.name,
            accountType: e.account.type,
            memberId: e.member?.id ?? null,
            memberNumber: e.member?.memberNumber ?? null,
            memberCode: e.member?.memberCode ?? null,
            memberName: e.member?.fullName ?? null,
            loanId: e.loanId,
            debitAmount: e.debitAmount.toString(),
            creditAmount: e.creditAmount.toString(),
          })),
        };
      }),
      totals: {
        totalDebits: new Decimal(agg._sum.debitAmount ?? 0).toString(),
        totalCredits: new Decimal(agg._sum.creditAmount ?? 0).toString(),
      },
      total,
      page: filters.page,
      limit: filters.limit,
      totalPages: Math.max(1, Math.ceil(total / filters.limit)),
    };
  }

  async getLoanLedger(filters: {
    memberId?: string;
    startDate?: string;
    endDate?: string;
  }) {
    const allLoanEntries = await this.prisma.journalEntry.findMany({
      where: {
        account: { code: { in: [ACCOUNTS.LOAN_RECEIVABLES, ACCOUNTS.INTEREST_INCOME] } },
        memberId: { not: null },
        transaction: { status: { in: LEDGER_STATUSES } },
      },
      include: {
        transaction: {
          select: {
            id: true,
            transactionDate: true,
            description: true,
            createdAt: true,
            status: true,
            reversalOfId: true,
          },
        },
        account: { select: { code: true, name: true } },
        member: { select: { id: true, memberNumber: true, memberCode: true, fullName: true } },
      },
      orderBy: [
        { transaction: { transactionDate: "asc" } },
        { transaction: { createdAt: "asc" } },
        { id: "asc" },
      ],
    });

    const borrowerMap = new Map<
      string,
      {
        memberId: string;
        memberNumber: number;
        memberCode: string | null;
        fullName: string;
        disbursed: Decimal;
        repaid: Decimal;
        interestPaid: Decimal;
      }
    >();

    for (const e of allLoanEntries) {
      if (!e.member) continue;
      let b = borrowerMap.get(e.member.id);
      if (!b) {
        b = {
          memberId: e.member.id,
          memberNumber: e.member.memberNumber,
          memberCode: e.member.memberCode,
          fullName: e.member.fullName,
          disbursed: new Decimal(0),
          repaid: new Decimal(0),
          interestPaid: new Decimal(0),
        };
        borrowerMap.set(e.member.id, b);
      }
      const isReversal = e.transaction.reversalOfId !== null;
      if (e.account.code === ACCOUNTS.LOAN_RECEIVABLES) {
        if (isReversal) {
          // A reversal of a disbursement credits 1100 -> reduces disbursed;
          // a reversal of a repayment debits 1100 -> reduces repaid.
          b.disbursed = b.disbursed.minus(e.creditAmount);
          b.repaid = b.repaid.minus(e.debitAmount);
        } else {
          b.disbursed = b.disbursed.plus(e.debitAmount);
          b.repaid = b.repaid.plus(e.creditAmount);
        }
      } else if (e.account.code === ACCOUNTS.INTEREST_INCOME) {
        b.interestPaid = b.interestPaid.plus(e.creditAmount).minus(e.debitAmount);
      }
    }

    const borrowers = [...borrowerMap.values()]
      .sort((a, b) => a.memberNumber - b.memberNumber)
      .map((b) => ({
        memberId: b.memberId,
        memberNumber: b.memberNumber,
        memberCode: b.memberCode,
        fullName: b.fullName,
        disbursed: b.disbursed.toFixed(2),
        repaid: b.repaid.toFixed(2),
        outstanding: b.disbursed.minus(b.repaid).toFixed(2),
        interestPaid: b.interestPaid.toFixed(2),
      }));

    const visibleBorrowers = filters.memberId
      ? borrowers.filter((b) => b.memberId === filters.memberId)
      : borrowers;

    const totals = visibleBorrowers.reduce(
      (acc, b) => ({
        disbursed: acc.disbursed.plus(b.disbursed),
        repaid: acc.repaid.plus(b.repaid),
        outstanding: acc.outstanding.plus(b.outstanding),
        interestPaid: acc.interestPaid.plus(b.interestPaid),
      }),
      {
        disbursed: new Decimal(0),
        repaid: new Decimal(0),
        outstanding: new Decimal(0),
        interestPaid: new Decimal(0),
      },
    );

    const runningByMember = new Map<string, Decimal>();
    const entries: Array<{
      id: string;
      transactionId: string;
      journalRef: string;
      transactionDate: string;
      description: string;
      transactionType: string;
      accountCode: string;
      accountName: string;
      memberId: string;
      memberNumber: number;
      memberCode: string | null;
      memberName: string;
      loanId: string | null;
      amount: string;
      debitAmount: string;
      creditAmount: string;
      runningBalance: string;
      isReversal: boolean;
      status: "POSTED" | "REVERSED";
    }> = [];

    for (const e of allLoanEntries) {
      if (!e.member) continue;
      const prev = runningByMember.get(e.member.id) ?? new Decimal(0);
      // Principal balance changes ONLY on Loan Receivables (1100); interest (3001) leaves it unchanged.
      const next =
        e.account.code === ACCOUNTS.LOAN_RECEIVABLES
          ? prev.plus(e.debitAmount).minus(e.creditAmount)
          : prev;
      runningByMember.set(e.member.id, next);

      const dateStr = e.transaction.transactionDate.toISOString().slice(0, 10);
      if (filters.memberId && e.member.id !== filters.memberId) continue;
      if (filters.startDate && dateStr < filters.startDate) continue;
      if (filters.endDate && dateStr > filters.endDate) continue;

      const isReversal = e.transaction.reversalOfId !== null;
      const amount = e.debitAmount.greaterThan(0) ? e.debitAmount : e.creditAmount;
      let transactionType: string;
      if (e.account.code === ACCOUNTS.INTEREST_INCOME) {
        transactionType = isReversal ? "Interest Reversed" : "Interest Paid";
      } else if (isReversal) {
        transactionType = e.creditAmount.greaterThan(0)
          ? "Disbursement Reversed"
          : "Repayment Reversed";
      } else {
        transactionType = e.debitAmount.greaterThan(0)
          ? "Loan Disbursement"
          : "Principal Repaid";
      }

      entries.push({
        id: e.id,
        transactionId: e.transaction.id,
        journalRef: formatJournalRef(e.transaction.id),
        transactionDate: dateStr,
        description: e.transaction.description,
        transactionType,
        accountCode: e.account.code,
        accountName: e.account.name,
        memberId: e.member.id,
        memberNumber: e.member.memberNumber,
        memberCode: e.member.memberCode,
        memberName: e.member.fullName,
        loanId: e.loanId,
        amount: amount.toFixed(2),
        debitAmount: e.debitAmount.toFixed(2),
        creditAmount: e.creditAmount.toFixed(2),
        runningBalance: next.toFixed(2),
        isReversal,
        status: e.transaction.status,
      });
    }

    return {
      borrowers,
      totals: {
        disbursed: totals.disbursed.toFixed(2),
        repaid: totals.repaid.toFixed(2),
        outstanding: totals.outstanding.toFixed(2),
        interestPaid: totals.interestPaid.toFixed(2),
      },
      entries: entries.reverse(),
    };
  }

  /**
   * Member-facing financial statement computed server-side in Decimal.
   * Separates member statement semantics (deposits, Kosh, loan principal balance,
   * interest paid, fines) from double-entry GL debit/credit columns.
   *
   * Principal balance updates ONLY when Loan Receivables (1100) changes;
   * interest payments (3001) never reduce principal outstanding.
   */
  async getMemberStatement(memberId: string): Promise<MemberStatement> {
    const entries = await this.prisma.journalEntry.findMany({
      where: {
        transaction: { status: { in: LEDGER_STATUSES } },
        OR: [
          { memberId },
          // Fallback for older contribution rows where member was stored on transaction.referenceId.
          {
            memberId: null,
            account: { code: { in: [ACCOUNTS.CONTRIBUTION_INCOME, ACCOUNTS.FINE_INCOME] } },
            transaction: { referenceId: memberId },
          },
        ],
      },
      include: {
        transaction: {
          select: {
            id: true,
            transactionDate: true,
            description: true,
            createdAt: true,
            status: true,
            reversalOfId: true,
          },
        },
        account: { select: { code: true, name: true } },
      },
      orderBy: [
        { transaction: { transactionDate: "asc" } },
        { transaction: { createdAt: "asc" } },
        { id: "asc" },
      ],
    });

    // Group lines by transaction so fine imposition (1200 + 3003) and cash lines (1001/1002)
    // produce one clean member-facing event per economic action.
    const txOrder: string[] = [];
    const byTx = new Map<string, typeof entries>();
    for (const e of entries) {
      let list = byTx.get(e.transaction.id);
      if (!list) {
        list = [];
        byTx.set(e.transaction.id, list);
        txOrder.push(e.transaction.id);
      }
      list.push(e);
    }

    const PRIMARY_ACCOUNTS: ReadonlyArray<readonly [string, StatementCategory]> = [
      [ACCOUNTS.MEMBER_DEPOSITS, "savings"],
      [ACCOUNTS.CONTRIBUTION_INCOME, "kosh"],
      [ACCOUNTS.LOAN_RECEIVABLES, "loans"],
      [ACCOUNTS.INTEREST_INCOME, "loans"],
      [ACCOUNTS.FINE_INCOME, "fines"],
      [ACCOUNTS.FINE_RECEIVABLES, "fines"],
    ];

    let savings = new Decimal(0);
    let koshPaid = new Decimal(0);
    let loansDisbursed = new Decimal(0);
    let principalRepaid = new Decimal(0);
    let interestPaid = new Decimal(0);
    let finesCharged = new Decimal(0);
    let finesPaid = new Decimal(0);
    let principalBalance = new Decimal(0);

    const rows: MemberStatementRow[] = [];

    for (const txId of txOrder) {
      const group = byTx.get(txId)!;
      const tx = group[0]!.transaction;
      const isReversal = tx.reversalOfId !== null;
      const dateStr = tx.transactionDate.toISOString().slice(0, 10);
      const hasFineIncome = group.some((l) => l.account.code === ACCOUNTS.FINE_INCOME);

      for (const [code, category] of PRIMARY_ACCOUNTS) {
        // Fine imposition hits both 1200 (Fine Receivables) and 3003 (Fine Income).
        // Skip 1200 on that transaction so it appears once as "Fine Charged".
        if (code === ACCOUNTS.FINE_RECEIVABLES && hasFineIncome) continue;

        const matches = group.filter((l) => l.account.code === code);
        if (matches.length === 0) continue;

        const dr = matches.reduce((s, l) => s.plus(l.debitAmount), new Decimal(0));
        const cr = matches.reduce((s, l) => s.plus(l.creditAmount), new Decimal(0));
        const netCr = cr.minus(dr); // positive for normal-Cr movements

        let transactionType = "Other Entry";
        let amount = dr.greaterThan(0) ? dr : cr;
        let signedAmount = netCr;

        if (code === ACCOUNTS.MEMBER_DEPOSITS) {
          savings = savings.plus(netCr);
          transactionType = isReversal
            ? netCr.isNegative()
              ? "Deposit Reversed"
              : "Withdrawal Reversed"
            : netCr.greaterThanOrEqualTo(0)
              ? "Savings Deposit"
              : "Savings Withdrawal";
          amount = netCr.abs();
          signedAmount = netCr;
        } else if (code === ACCOUNTS.CONTRIBUTION_INCOME) {
          koshPaid = koshPaid.plus(netCr);
          transactionType = isReversal ? "Kosh Reversed" : "Kosh Contribution";
          amount = netCr.abs();
          signedAmount = netCr;
        } else if (code === ACCOUNTS.LOAN_RECEIVABLES) {
          // Principal balance changes ONLY here.
          principalBalance = principalBalance.plus(dr).minus(cr);
          if (isReversal) {
            loansDisbursed = loansDisbursed.minus(cr);
            principalRepaid = principalRepaid.minus(dr);
            transactionType = cr.greaterThan(0)
              ? "Disbursement Reversed"
              : "Repayment Reversed";
            signedAmount = cr.greaterThan(0) ? cr.negated() : dr.negated();
          } else if (dr.greaterThan(0)) {
            loansDisbursed = loansDisbursed.plus(dr);
            transactionType = "Loan Disbursement";
            signedAmount = dr;
          } else {
            principalRepaid = principalRepaid.plus(cr);
            transactionType = "Principal Repaid";
            signedAmount = cr;
          }
          amount = dr.minus(cr).abs();
        } else if (code === ACCOUNTS.INTEREST_INCOME) {
          // Interest payment MUST NOT change principalBalance.
          interestPaid = interestPaid.plus(netCr);
          transactionType = isReversal ? "Interest Reversed" : "Interest Paid";
          amount = netCr.abs();
          signedAmount = netCr;
        } else if (code === ACCOUNTS.FINE_INCOME) {
          finesCharged = finesCharged.plus(netCr);
          transactionType = isReversal ? "Fine Reversed" : "Fine Charged";
          amount = netCr.abs();
          signedAmount = netCr;
        } else if (code === ACCOUNTS.FINE_RECEIVABLES) {
          finesPaid = finesPaid.plus(netCr);
          transactionType = isReversal ? "Fine Payment Reversed" : "Fine Paid";
          amount = netCr.abs();
          signedAmount = netCr;
        }

        rows.push({
          id: `${txId}:${code}`,
          transactionId: txId,
          journalRef: formatJournalRef(txId),
          date: dateStr,
          description: tx.description,
          transactionType,
          category,
          amount: amount.toFixed(2),
          signedAmount: signedAmount.toFixed(2),
          principalBalance: principalBalance.toFixed(2),
          isReversal,
          status: tx.status,
        });
      }
    }

    const outstandingPrincipal = loansDisbursed.minus(principalRepaid);
    const outstandingFines = finesCharged.minus(finesPaid);

    return {
      memberId,
      summary: {
        savings: savings.toFixed(2),
        koshPaid: koshPaid.toFixed(2),
        loansDisbursed: loansDisbursed.toFixed(2),
        principalRepaid: principalRepaid.toFixed(2),
        outstandingPrincipal: outstandingPrincipal.toFixed(2),
        interestPaid: interestPaid.toFixed(2),
        finesCharged: finesCharged.toFixed(2),
        finesPaid: finesPaid.toFixed(2),
        outstandingFines: outstandingFines.toFixed(2),
      },
      transactions: rows.reverse(),
    };
  }

  /**
   * Account-wise Accounting General Ledger.
   * Each GL account maintains its own independent opening balance, running balance,
   * and closing balance in Decimal. Balances from different GL accounts are NEVER combined.
   */
  async getGeneralLedger(filters: {
    accountCode?: string;
    startDate?: string;
    endDate?: string;
    memberId?: string;
  }): Promise<GeneralLedgerResponse> {
    const accounts = await this.prisma.account.findMany({
      where: filters.accountCode ? { code: filters.accountCode } : undefined,
      orderBy: { code: "asc" },
    });

    if (accounts.length === 0) {
      return { accounts: [] };
    }

    const accountIds = accounts.map((a) => a.id);
    const startDateObj = filters.startDate ? new Date(filters.startDate) : null;
    const endDateObj = filters.endDate ? new Date(filters.endDate) : null;

    // 1. Opening balances: sum of all posted/reversed entries strictly before startDate
    const openingByAccount = new Map<string, { debit: Decimal; credit: Decimal }>();
    if (startDateObj) {
      const openingGroups = await this.prisma.journalEntry.groupBy({
        by: ["accountId"],
        where: {
          accountId: { in: accountIds },
          ...(filters.memberId ? { memberId: filters.memberId } : {}),
          transaction: {
            status: { in: LEDGER_STATUSES },
            transactionDate: { lt: startDateObj },
          },
        },
        _sum: { debitAmount: true, creditAmount: true },
      });
      for (const g of openingGroups) {
        openingByAccount.set(g.accountId, {
          debit: g._sum.debitAmount ?? new Decimal(0),
          credit: g._sum.creditAmount ?? new Decimal(0),
        });
      }
    }

    // 2. Period entries in chronological order
    const txDateFilter: Prisma.DateTimeFilter | undefined =
      startDateObj || endDateObj
        ? {
            ...(startDateObj ? { gte: startDateObj } : {}),
            ...(endDateObj ? { lte: endDateObj } : {}),
          }
        : undefined;

    const rawEntries = await this.prisma.journalEntry.findMany({
      where: {
        accountId: { in: accountIds },
        ...(filters.memberId ? { memberId: filters.memberId } : {}),
        transaction: {
          status: { in: LEDGER_STATUSES },
          ...(txDateFilter ? { transactionDate: txDateFilter } : {}),
        },
      },
      include: {
        transaction: {
          select: {
            id: true,
            transactionDate: true,
            description: true,
            referenceType: true,
            status: true,
            reversalOfId: true,
            createdAt: true,
          },
        },
        member: {
          select: { id: true, memberNumber: true, memberCode: true, fullName: true },
        },
      },
      orderBy: [
        { transaction: { transactionDate: "asc" } },
        { transaction: { createdAt: "asc" } },
        { id: "asc" },
      ],
    });

    const entriesByAccount = new Map<string, typeof rawEntries>();
    for (const e of rawEntries) {
      let list = entriesByAccount.get(e.accountId);
      if (!list) {
        list = [];
        entriesByAccount.set(e.accountId, list);
      }
      list.push(e);
    }

    const resultAccounts: GeneralLedgerAccount[] = [];

    for (const acc of accounts) {
      const normalSide = normalBalanceSide(acc.type);
      const openSums = openingByAccount.get(acc.id);
      const openDebit = openSums?.debit ?? new Decimal(0);
      const openCredit = openSums?.credit ?? new Decimal(0);

      let runningSigned =
        normalSide === "Dr"
          ? openDebit.minus(openCredit)
          : openCredit.minus(openDebit);

      const openingDisplay = signedToDisplay(runningSigned, normalSide);

      let periodDebit = new Decimal(0);
      let periodCredit = new Decimal(0);
      const accEntries = entriesByAccount.get(acc.id) ?? [];
      const ledgerEntries: GeneralLedgerEntry[] = [];

      for (const e of accEntries) {
        periodDebit = periodDebit.plus(e.debitAmount);
        periodCredit = periodCredit.plus(e.creditAmount);

        runningSigned =
          normalSide === "Dr"
            ? runningSigned.plus(e.debitAmount).minus(e.creditAmount)
            : runningSigned.plus(e.creditAmount).minus(e.debitAmount);

        const display = signedToDisplay(runningSigned, normalSide);

        ledgerEntries.push({
          id: e.id,
          transactionId: e.transaction.id,
          journalRef: formatJournalRef(e.transaction.id),
          transactionDate: e.transaction.transactionDate.toISOString().slice(0, 10),
          description: e.transaction.description,
          referenceType: e.transaction.referenceType,
          status: e.transaction.status,
          isReversal: e.transaction.reversalOfId !== null,
          memberId: e.member?.id ?? null,
          memberNumber: e.member?.memberNumber ?? null,
          memberCode: e.member?.memberCode ?? null,
          memberName: e.member?.fullName ?? null,
          loanId: e.loanId,
          debitAmount: e.debitAmount.toFixed(2),
          creditAmount: e.creditAmount.toFixed(2),
          runningBalance: display.amount,
          balanceSide: display.side,
        });
      }

      const closingDisplay = signedToDisplay(runningSigned, normalSide);

      // When showing all accounts, only omit accounts with zero opening AND zero activity
      // unless a specific accountCode was requested.
      if (
        !filters.accountCode &&
        ledgerEntries.length === 0 &&
        runningSigned.isZero()
      ) {
        continue;
      }

      resultAccounts.push({
        accountCode: acc.code,
        accountName: acc.name,
        accountType: acc.type,
        normalSide,
        openingBalance: openingDisplay.amount,
        openingSide: openingDisplay.side,
        totalDebit: periodDebit.toFixed(2),
        totalCredit: periodCredit.toFixed(2),
        closingBalance: closingDisplay.amount,
        closingSide: closingDisplay.side,
        entries: ledgerEntries,
      });
    }

    return { accounts: resultAccounts };
  }
}
