import type { PrismaClient, Prisma } from "@prisma/client";
import { Decimal } from "@prisma/client/runtime/library";
import type {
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
  ): Promise<TransactionWithEntries> {
    const accountCodeToId = new Map<string, string>();
    const uniqueCodes = [...new Set(input.entries.map((e) => e.accountCode))];

    const accounts = await this.prisma.account.findMany({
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

    return this.prisma.$transaction(async (tx) => {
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
    });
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
