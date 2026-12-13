import type { PrismaClient } from "@prisma/client";
import { Decimal } from "@prisma/client/runtime/library";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "../../../common/errors/app-error.js";
import { ACCOUNTS, EXPENSE_ACCOUNTS } from "../domain/accounts.js";
import type {
  CollectionKind,
  CollectionSummary,
  MonthlySheet,
  JournalEntryInput,
} from "../domain/types.js";
import type { AccountingRepository } from "../infrastructure/accounting.repository.js";

export class AccountingService {
  constructor(
    private readonly repo: AccountingRepository,
    private readonly prisma: PrismaClient,
  ) {}

  // ── Deposit ───────────────────────────────────────────────────────
  async recordDeposit(input: {
    memberId: string;
    amount: string;
    transactionDate: string;
    period: string; // "2026-01" format
    createdBy: string;
  }) {
    await this.ensureMemberExists(input.memberId);
    this.validatePositiveAmount(input.amount);

    const idempotencyKey = `DEPOSIT:${input.memberId}:${input.period}`;
    await this.checkIdempotency(idempotencyKey);

    const member = await this.prisma.member.findUnique({
      where: { id: input.memberId },
      select: { fullName: true },
    });

    return this.repo.postTransaction({
      transactionDate: input.transactionDate,
      description: `Monthly deposit — ${member!.fullName} — ${input.period}`,
      referenceType: "deposit",
      referenceId: input.memberId,
      idempotencyKey,
      createdBy: input.createdBy,
      entries: [
        {
          accountCode: ACCOUNTS.CASH_IN_HAND,
          debitAmount: input.amount,
          creditAmount: "0",
        },
        {
          accountCode: ACCOUNTS.MEMBER_DEPOSITS,
          debitAmount: "0",
          creditAmount: input.amount,
          memberId: input.memberId,
        },
      ],
    });
  }

  // ── Contribution ──────────────────────────────────────────────────
  async recordContribution(input: {
    memberId: string;
    amount: string;
    transactionDate: string;
    period: string;
    createdBy: string;
  }) {
    await this.ensureMemberExists(input.memberId);
    this.validatePositiveAmount(input.amount);

    const idempotencyKey = `CONTRIB:${input.memberId}:${input.period}`;
    await this.checkIdempotency(idempotencyKey);

    const member = await this.prisma.member.findUnique({
      where: { id: input.memberId },
      select: { fullName: true },
    });

    return this.repo.postTransaction({
      transactionDate: input.transactionDate,
      description: `Monthly contribution — ${member!.fullName} — ${input.period}`,
      referenceType: "contribution",
      referenceId: input.memberId,
      idempotencyKey,
      createdBy: input.createdBy,
      entries: [
        {
          accountCode: ACCOUNTS.CASH_IN_HAND,
          debitAmount: input.amount,
          creditAmount: "0",
        },
        {
          accountCode: ACCOUNTS.CONTRIBUTION_INCOME,
          memberId: input.memberId,
          debitAmount: "0",
          creditAmount: input.amount,
        },
      ],
    });
  }

  // ── Loan Disbursement ─────────────────────────────────────────────
  async disburseLoan(input: {
    loanId: string;
    transactionDate: string;
    createdBy: string;
  }) {
    const loan = await this.prisma.loan.findUnique({
      where: { id: input.loanId },
      include: { member: { select: { fullName: true } } },
    });
    if (!loan) throw new NotFoundError("Loan not found");
    if (loan.status !== "APPROVED") {
      throw new BadRequestError("Only approved loans can be disbursed");
    }

    const idempotencyKey = `LOAN_DISBURSE:${input.loanId}`;
    await this.checkIdempotency(idempotencyKey);

    const amount = loan.principalAmount.toString();

    const transaction = await this.repo.postTransaction({
      transactionDate: input.transactionDate,
      description: `Loan disbursement — ${loan.member.fullName} — Loan #${loan.id.slice(0, 8)}`,
      referenceType: "loan_disbursement",
      referenceId: input.loanId,
      idempotencyKey,
      createdBy: input.createdBy,
      entries: [
        {
          accountCode: ACCOUNTS.LOAN_RECEIVABLES,
          debitAmount: amount,
          creditAmount: "0",
          memberId: loan.memberId,
          loanId: input.loanId,
        },
        {
          accountCode: ACCOUNTS.CASH_IN_HAND,
          debitAmount: "0",
          creditAmount: amount,
        },
      ],
    });

    await this.prisma.loan.update({
      where: { id: input.loanId },
      data: {
        status: "DISBURSED",
        disbursementDate: new Date(input.transactionDate),
      },
    });

    return transaction;
  }

  // ── Loan Repayment (Principal + Interest) ─────────────────────────
  async recordRepayment(input: {
    loanId: string;
    principalAmount: string;
    interestAmount: string;
    transactionDate: string;
    sequence?: number;
    createdBy: string;
  }) {
    const loan = await this.prisma.loan.findUnique({
      where: { id: input.loanId },
      include: { member: { select: { fullName: true } } },
    });
    if (!loan) throw new NotFoundError("Loan not found");
    if (loan.status !== "DISBURSED") {
      throw new BadRequestError("Can only repay a disbursed loan");
    }

    this.validatePositiveAmount(input.principalAmount);

    const principal = new Decimal(input.principalAmount);
    const interest = new Decimal(input.interestAmount || "0");
    const totalCash = principal.plus(interest);

    const outstanding = await this.repo.getLoanBalance(input.loanId);
    if (principal.greaterThan(outstanding)) {
      throw new BadRequestError(
        `Principal repayment (${principal}) exceeds outstanding balance (${outstanding})`,
      );
    }

    const seq = input.sequence ?? 1;
    const idempotencyKey = `REPAYMENT:${input.loanId}:${input.transactionDate}:${seq}`;
    await this.checkIdempotency(idempotencyKey);

    const entries: JournalEntryInput[] = [
      {
        accountCode: ACCOUNTS.CASH_IN_HAND,
        debitAmount: totalCash.toString(),
        creditAmount: "0",
      },
      {
        accountCode: ACCOUNTS.LOAN_RECEIVABLES,
        debitAmount: "0",
        creditAmount: input.principalAmount,
        memberId: loan.memberId,
        loanId: input.loanId,
      },
    ];

    if (interest.greaterThan(0)) {
      entries.push({
        accountCode: ACCOUNTS.INTEREST_INCOME,
        debitAmount: "0",
        creditAmount: input.interestAmount,
        memberId: loan.memberId,
        loanId: input.loanId,
      });
    }

    const transaction = await this.repo.postTransaction({
      transactionDate: input.transactionDate,
      description: `Loan repayment — ${loan.member.fullName} — Loan #${loan.id.slice(0, 8)}`,
      referenceType: "loan_repayment",
      referenceId: input.loanId,
      idempotencyKey,
      createdBy: input.createdBy,
      entries,
    });

    const remaining = new Decimal(outstanding).minus(principal);
    if (remaining.isZero()) {
      await this.prisma.loan.update({
        where: { id: input.loanId },
        data: { status: "REPAID" },
      });
    }

    return transaction;
  }

  // ── Interest Collection (interest-only payment) ───────────────────
  async collectInterest(input: {
    loanId: string;
    amount: string;
    transactionDate: string;
    createdBy: string;
  }) {
    const loan = await this.prisma.loan.findUnique({
      where: { id: input.loanId },
      include: { member: { select: { fullName: true } } },
    });
    if (!loan) throw new NotFoundError("Loan not found");
    if (loan.status !== "DISBURSED") {
      throw new BadRequestError("Can only collect interest on a disbursed loan");
    }

    this.validatePositiveAmount(input.amount);

    const idempotencyKey = `INTEREST:${input.loanId}:${input.transactionDate}`;
    await this.checkIdempotency(idempotencyKey);

    return this.repo.postTransaction({
      transactionDate: input.transactionDate,
      description: `Interest payment — ${loan.member.fullName} — Loan #${loan.id.slice(0, 8)}`,
      referenceType: "interest_payment",
      referenceId: input.loanId,
      idempotencyKey,
      createdBy: input.createdBy,
      entries: [
        {
          accountCode: ACCOUNTS.CASH_IN_HAND,
          debitAmount: input.amount,
          creditAmount: "0",
        },
        {
          accountCode: ACCOUNTS.INTEREST_INCOME,
          debitAmount: "0",
          creditAmount: input.amount,
          memberId: loan.memberId,
          loanId: input.loanId,
        },
      ],
    });
  }

  // ── Fine ──────────────────────────────────────────────────────────
  async imposeFine(input: {
    memberId: string;
    amount: string;
    reason: string;
    meetingId?: string;
    transactionDate: string;
    createdBy: string;
  }) {
    await this.ensureMemberExists(input.memberId);
    this.validatePositiveAmount(input.amount);

    const refId = input.meetingId ?? input.transactionDate;
    const idempotencyKey = `FINE:${input.memberId}:${refId}`;
    await this.checkIdempotency(idempotencyKey);

    const member = await this.prisma.member.findUnique({
      where: { id: input.memberId },
      select: { fullName: true },
    });

    return this.repo.postTransaction({
      transactionDate: input.transactionDate,
      description: `Fine — ${member!.fullName} — ${input.reason}`,
      referenceType: "fine",
      referenceId: input.memberId,
      idempotencyKey,
      createdBy: input.createdBy,
      entries: [
        {
          accountCode: ACCOUNTS.FINE_RECEIVABLES,
          debitAmount: input.amount,
          creditAmount: "0",
          memberId: input.memberId,
        },
        {
          accountCode: ACCOUNTS.FINE_INCOME,
          debitAmount: "0",
          creditAmount: input.amount,
          memberId: input.memberId,
        },
      ],
    });
  }

  async collectFine(input: {
    memberId: string;
    amount: string;
    transactionDate: string;
    createdBy: string;
  }) {
    await this.ensureMemberExists(input.memberId);
    this.validatePositiveAmount(input.amount);

    const outstanding = await this.repo.getMemberBalance(
      input.memberId,
      ACCOUNTS.FINE_RECEIVABLES,
    );
    if (new Decimal(input.amount).greaterThan(outstanding)) {
      throw new BadRequestError(
        `Collection amount (${input.amount}) exceeds outstanding fines (${outstanding})`,
      );
    }

    const idempotencyKey = `FINE_COLLECT:${input.memberId}:${input.transactionDate}`;
    await this.checkIdempotency(idempotencyKey);

    const member = await this.prisma.member.findUnique({
      where: { id: input.memberId },
      select: { fullName: true },
    });

    return this.repo.postTransaction({
      transactionDate: input.transactionDate,
      description: `Fine collection — ${member!.fullName}`,
      referenceType: "fine_collection",
      referenceId: input.memberId,
      idempotencyKey,
      createdBy: input.createdBy,
      entries: [
        {
          accountCode: ACCOUNTS.CASH_IN_HAND,
          debitAmount: input.amount,
          creditAmount: "0",
        },
        {
          accountCode: ACCOUNTS.FINE_RECEIVABLES,
          debitAmount: "0",
          creditAmount: input.amount,
          memberId: input.memberId,
        },
      ],
    });
  }

  // ── Expense ───────────────────────────────────────────────────────
  async recordExpense(input: {
    category: string;
    amount: string;
    description: string;
    transactionDate: string;
    sequence?: number;
    createdBy: string;
  }) {
    this.validatePositiveAmount(input.amount);

    const accountCode =
      EXPENSE_ACCOUNTS[input.category] ?? ACCOUNTS.MISCELLANEOUS_EXPENSE;

    const seq = input.sequence ?? 1;
    const idempotencyKey = `EXPENSE:${input.transactionDate}:${seq}`;
    await this.checkIdempotency(idempotencyKey);

    return this.repo.postTransaction({
      transactionDate: input.transactionDate,
      description: input.description,
      referenceType: "expense",
      idempotencyKey,
      createdBy: input.createdBy,
      entries: [
        {
          accountCode,
          debitAmount: input.amount,
          creditAmount: "0",
        },
        {
          accountCode: ACCOUNTS.CASH_IN_HAND,
          debitAmount: "0",
          creditAmount: input.amount,
        },
      ],
    });
  }

  // ── Monthly Collection Batch ───────────────────────────────────────
  async recordMonthlyCollection(input: {
    period: string;
    transactionDate: string;
    entries: Array<{
      memberId: string;
      deposit?: string;
      kosh?: string;
      fine?: { amount: string; reason: string };
      interestPayment?: { loanId: string; amount: string };
      loanRepayment?: {
        loanId: string;
        principalAmount: string;
        interestAmount: string;
      };
    }>;
    createdBy: string;
  }) {
    const results: Array<{
      memberId: string;
      memberName: string;
      transactions: string[];
    }> = [];
    const errors: Array<{
      memberId: string;
      type: string;
      message: string;
    }> = [];

    for (const entry of input.entries) {
      const member = await this.prisma.member.findFirst({
        where: { id: entry.memberId, deletedAt: null },
        select: { id: true, fullName: true },
      });
      if (!member) {
        errors.push({
          memberId: entry.memberId,
          type: "member",
          message: "Member not found",
        });
        continue;
      }

      const memberResult = {
        memberId: member.id,
        memberName: member.fullName,
        transactions: [] as string[],
      };

      if (entry.deposit) {
        try {
          const txn = await this.recordDeposit({
            memberId: entry.memberId,
            amount: entry.deposit,
            transactionDate: input.transactionDate,
            period: input.period,
            createdBy: input.createdBy,
          });
          memberResult.transactions.push(txn.id);
        } catch (err) {
          errors.push({
            memberId: entry.memberId,
            type: "deposit",
            message: err instanceof Error ? err.message : "Failed",
          });
        }
      }

      if (entry.kosh) {
        try {
          const txn = await this.recordContribution({
            memberId: entry.memberId,
            amount: entry.kosh,
            transactionDate: input.transactionDate,
            period: input.period,
            createdBy: input.createdBy,
          });
          memberResult.transactions.push(txn.id);
        } catch (err) {
          errors.push({
            memberId: entry.memberId,
            type: "contribution",
            message: err instanceof Error ? err.message : "Failed",
          });
        }
      }

      if (entry.fine) {
        try {
          const txn = await this.imposeFine({
            memberId: entry.memberId,
            amount: entry.fine.amount,
            reason: entry.fine.reason,
            transactionDate: input.transactionDate,
            createdBy: input.createdBy,
          });
          memberResult.transactions.push(txn.id);

          const collectTxn = await this.collectFine({
            memberId: entry.memberId,
            amount: entry.fine.amount,
            transactionDate: input.transactionDate,
            createdBy: input.createdBy,
          });
          memberResult.transactions.push(collectTxn.id);
        } catch (err) {
          errors.push({
            memberId: entry.memberId,
            type: "fine",
            message: err instanceof Error ? err.message : "Failed",
          });
        }
      }

      if (entry.interestPayment) {
        try {
          const txn = await this.collectInterest({
            loanId: entry.interestPayment.loanId,
            amount: entry.interestPayment.amount,
            transactionDate: input.transactionDate,
            createdBy: input.createdBy,
          });
          memberResult.transactions.push(txn.id);
        } catch (err) {
          errors.push({
            memberId: entry.memberId,
            type: "interest",
            message: err instanceof Error ? err.message : "Failed",
          });
        }
      }

      if (entry.loanRepayment) {
        try {
          const txn = await this.recordRepayment({
            loanId: entry.loanRepayment.loanId,
            principalAmount: entry.loanRepayment.principalAmount,
            interestAmount: entry.loanRepayment.interestAmount,
            transactionDate: input.transactionDate,
            createdBy: input.createdBy,
          });
          memberResult.transactions.push(txn.id);
        } catch (err) {
          errors.push({
            memberId: entry.memberId,
            type: "loan_repayment",
            message: err instanceof Error ? err.message : "Failed",
          });
        }
      }

      results.push(memberResult);
    }

    return {
      period: input.period,
      transactionDate: input.transactionDate,
      membersProcessed: results.length,
      totalTransactions: results.reduce(
        (sum, r) => sum + r.transactions.length,
        0,
      ),
      members: results,
      errors,
    };
  }

  /**
   * One row per active member with everything the treasurer needs to fill in
   * a month: what is already posted, loans with the interest due, unpaid fines.
   */
  async getMonthlySheet(period: string): Promise<MonthlySheet> {
    const prep = await this.repo.getCollectionPreparation(period);
    const interestDone = new Set(prep.loanIdsWithInterest);
    const remarkByMember = new Map(
      (await this.repo.getRemarksForPeriod(period)).map((r) => [r.memberId, r.remarks]),
    );

    const members = prep.members.map((member) => {
      const posted = (kind: "deposit" | "contribution") =>
        prep.periodPayments.find((p) => p.memberId === member.id && p.kind === kind)
          ?.status ?? null;

      const fines = prep.fineBalances.find((f) => f.memberId === member.id);

      return {
        id: member.id,
        memberNumber: member.memberNumber,
        fullName: member.fullName,
        deposit: posted("deposit"),
        contribution: posted("contribution"),
        outstandingFines: fines?.outstandingFines ?? "0",
        remarks: remarkByMember.get(member.id) ?? "",
        loans: prep.loans
          .filter((l) => l.memberId === member.id)
          .map((l) => ({
            id: l.loanId,
            principalAmount: l.principalAmount,
            interestRate: l.interestRate,
            outstandingBalance: l.outstandingBalance,
            expectedInterest: this.monthlyInterest(l.outstandingBalance, l.interestRate),
            interestRecordedThisPeriod: interestDone.has(l.loanId),
          })),
      };
    });

    return { period, members };
  }

  /** Save (or clear, with an empty string) the treasurer's note for one member and month. */
  async saveMonthlyRemark(input: {
    memberId: string;
    period: string;
    remarks: string;
    performedBy: string;
  }) {
    const member = await this.prisma.member.findFirst({
      where: { id: input.memberId, deletedAt: null },
      select: { id: true },
    });
    if (!member) throw new NotFoundError("Member not found");

    const remarks = input.remarks.trim();
    await this.repo.saveRemark({ ...input, remarks });
    return { memberId: input.memberId, period: input.period, remarks };
  }

  /** Reducing-balance interest for one month: outstanding × (annual % ÷ 100 ÷ 12). */
  private monthlyInterest(outstanding: string, annualRatePercent: string): string {
    return new Decimal(outstanding)
      .times(annualRatePercent)
      .dividedBy(1200)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      .toFixed(2);
  }

  // ── Bank Interest ──────────────────────────────────────────────────
  async recordBankInterest(input: {
    amount: string;
    transactionDate: string;
    description?: string;
    reference?: string;
    sequence?: number;
    createdBy: string;
  }) {
    this.validatePositiveAmount(input.amount);

    const seq = input.sequence ?? 1;
    const idempotencyKey = `BANK_INTEREST:${input.transactionDate}:${seq}`;
    await this.checkIdempotency(idempotencyKey);

    const desc = input.description || "Bank interest credited";
    const refNote = input.reference ? ` (Ref: ${input.reference})` : "";

    return this.repo.postTransaction({
      transactionDate: input.transactionDate,
      description: `${desc}${refNote}`,
      referenceType: "bank_interest",
      idempotencyKey,
      createdBy: input.createdBy,
      entries: [
        {
          accountCode: ACCOUNTS.BANK_ACCOUNT,
          debitAmount: input.amount,
          creditAmount: "0",
        },
        {
          accountCode: ACCOUNTS.BANK_INTEREST_INCOME,
          debitAmount: "0",
          creditAmount: input.amount,
        },
      ],
    });
  }

  // ── Reversal ──────────────────────────────────────────────────────
  async reverseTransaction(input: {
    transactionId: string;
    reason: string;
    performedBy: string;
  }) {
    const original = await this.repo.findTransactionById(input.transactionId);
    if (!original) throw new NotFoundError("Transaction not found");
    if (original.status === "REVERSED") {
      throw new BadRequestError("Transaction is already reversed");
    }

    return this.repo.reverseTransaction(
      input.transactionId,
      input.reason,
      input.performedBy,
    );
  }

  // ── Queries ───────────────────────────────────────────────────────
  async getTransaction(id: string) {
    const txn = await this.repo.findTransactionById(id);
    if (!txn) throw new NotFoundError("Transaction not found");
    return txn;
  }

  async listTransactions(filters: {
    startDate?: string;
    endDate?: string;
    referenceType?: string;
    status?: string;
    page: number;
    limit: number;
  }) {
    return this.repo.findTransactions(filters);
  }

  async getAccountBalances() {
    return this.repo.getAllAccountBalances();
  }

  async getCollectionSummary(kind: CollectionKind): Promise<CollectionSummary> {
    const source =
      kind === "contributions"
        ? {
            accountCode: ACCOUNTS.CONTRIBUTION_INCOME,
            referenceTypes: ["contribution", "meeting_kosh", "OPENING_BALANCE"],
          }
        : {
            accountCode: ACCOUNTS.FINE_RECEIVABLES,
            referenceTypes: ["fine_collection", "meeting_fine_collect"],
          };

    const members = await this.repo.getCollectionByMember(
      source.accountCode,
      source.referenceTypes,
    );
    const total = members.reduce(
      (sum, m) => sum.plus(m.amount),
      new Decimal(0),
    );

    return {
      kind,
      total: total.toString(),
      memberCount: members.length,
      members,
    };
  }

  async getMemberDeposits(memberId: string) {
    await this.ensureMemberExists(memberId);
    return this.repo.getMemberBalance(memberId, ACCOUNTS.MEMBER_DEPOSITS);
  }

  async getMemberLedger(memberId: string, accountCode?: string) {
    await this.ensureMemberExists(memberId);
    return this.repo.getMemberLedger(memberId, accountCode);
  }

  async getLoanBalance(loanId: string) {
    const loan = await this.prisma.loan.findUnique({ where: { id: loanId } });
    if (!loan) throw new NotFoundError("Loan not found");
    return this.repo.getLoanBalance(loanId);
  }

  async getTrialBalance() {
    return this.repo.getTrialBalance();
  }

  async getSavingsReport() {
    return this.repo.getSavingsReport();
  }

  async getDetailedTrialBalance(filters?: { startDate?: string; endDate?: string }) {
    return this.repo.getDetailedTrialBalance(filters);
  }

  async listJournalEntries(filters: {
    memberId?: string;
    accountCode?: string;
    startDate?: string;
    endDate?: string;
    referenceType?: string;
    status?: "POSTED" | "REVERSED";
    page: number;
    limit: number;
  }) {
    return this.repo.findJournalTransactions(filters);
  }

  async getLoanLedger(filters: {
    memberId?: string;
    startDate?: string;
    endDate?: string;
  }) {
    return this.repo.getLoanLedger(filters);
  }

  async getMemberStatement(memberId: string) {
    await this.ensureMemberExists(memberId);
    return this.repo.getMemberStatement(memberId);
  }

  async getGeneralLedger(filters: {
    accountCode?: string;
    startDate?: string;
    endDate?: string;
    memberId?: string;
  }) {
    return this.repo.getGeneralLedger(filters);
  }

  // ── Helpers ───────────────────────────────────────────────────────
  private async ensureMemberExists(memberId: string) {
    const member = await this.prisma.member.findFirst({
      where: { id: memberId, deletedAt: null },
      select: { id: true },
    });
    if (!member) throw new NotFoundError("Member not found");
  }

  private validatePositiveAmount(amount: string) {
    const decimal = new Decimal(amount);
    if (decimal.lessThanOrEqualTo(0)) {
      throw new BadRequestError("Amount must be positive");
    }
  }

  private async checkIdempotency(key: string) {
    const existing = await this.repo.findTransactionByIdempotencyKey(key);
    if (existing) {
      throw new ConflictError(
        `Transaction already exists for this operation (key: ${key})`,
        "DUPLICATE_TRANSACTION",
      );
    }
  }
}
