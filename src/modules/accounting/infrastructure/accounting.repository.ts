import { Prisma, type PrismaClient } from "@prisma/client";
import { Decimal } from "@prisma/client/runtime/library";
import type {
  CollectionKind,
  CollectionMemberRow,
  CollectionPreparation,
  PostTransactionInput,
  TransactionWithEntries,
  AccountBalance,
  MemberLedgerEntry,
} from "../domain/types.js";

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
        transaction: { status: "POSTED" },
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
          transaction: { status: "POSTED" },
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
    referenceType: string,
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
      JOIN members m ON m.id = t.reference_id
      WHERE a.code = ${accountCode}
        AND t.reference_type = ${referenceType}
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
        transaction: { status: "POSTED" },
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
      transaction: { status: "POSTED" },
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
        transaction: { status: "POSTED" },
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
        AND EXISTS (SELECT 1 FROM transactions t WHERE t.id = je.transaction_id AND t.status = 'POSTED')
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
        AND t.status = 'POSTED'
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

  async getTrialBalance(): Promise<{
    totalDebits: string;
    totalCredits: string;
    isBalanced: boolean;
  }> {
    const result = await this.prisma.journalEntry.aggregate({
      where: { transaction: { status: "POSTED" } },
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
}
