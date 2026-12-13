import type { PrismaClient, LoanStatus, LoanType } from "@prisma/client";
import { Decimal } from "@prisma/client/runtime/library";

export interface LoanRecord {
  id: string;
  memberId: string;
  memberNumber: number;
  memberName: string;
  loanType: LoanType;
  principalAmount: string;
  interestRate: string;
  status: LoanStatus;
  purpose: string | null;
  disbursementDate: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
}

export interface LoanWithBalance extends LoanRecord {
  outstandingBalance: string;
  totalInterestPaid: string;
  totalPrincipalPaid: string;
}

export interface LoanListFilters {
  status?: LoanStatus;
  loanType?: LoanType;
  memberId?: string;
  search?: string;
  page: number;
  limit: number;
}

export class LoanRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async list(filters: LoanListFilters) {
    const where: Record<string, unknown> = {};
    if (filters.status) where["status"] = filters.status;
    if (filters.loanType) where["loanType"] = filters.loanType;
    if (filters.memberId) where["memberId"] = filters.memberId;
    if (filters.search) {
      where["member"] = { fullName: { contains: filters.search, mode: "insensitive" } };
    }

    const [loans, total] = await Promise.all([
      this.prisma.loan.findMany({
        where,
        include: { member: { select: { memberNumber: true, fullName: true } } },
        orderBy: { createdAt: "desc" },
        skip: (filters.page - 1) * filters.limit,
        take: filters.limit,
      }),
      this.prisma.loan.count({ where }),
    ]);

    const loanIds = loans.filter((l) => l.status === "DISBURSED").map((l) => l.id);
    const balances = loanIds.length > 0 ? await this.getBalancesForLoans(loanIds) : new Map();
    const payments = loanIds.length > 0 ? await this.getPaymentsForLoans(loanIds) : new Map();

    const data: LoanWithBalance[] = loans.map((loan) => {
      const balance = balances.get(loan.id) ?? loan.principalAmount.toString();
      const paid = payments.get(loan.id) ?? { principal: "0", interest: "0" };
      return {
        id: loan.id,
        memberId: loan.memberId,
        memberNumber: loan.member.memberNumber,
        memberName: loan.member.fullName,
        loanType: loan.loanType,
        principalAmount: loan.principalAmount.toString(),
        interestRate: loan.interestRate.toString(),
        status: loan.status,
        purpose: loan.purpose,
        disbursementDate: loan.disbursementDate?.toISOString().slice(0, 10) ?? null,
        approvedBy: loan.approvedBy,
        approvedAt: loan.approvedAt?.toISOString() ?? null,
        createdAt: loan.createdAt.toISOString(),
        outstandingBalance: loan.status === "REPAID" ? "0" : (loan.status === "DISBURSED" ? balance : "0"),
        totalPrincipalPaid: paid.principal,
        totalInterestPaid: paid.interest,
      };
    });

    return { data, page: filters.page, limit: filters.limit, total, totalPages: Math.ceil(total / filters.limit) };
  }

  async getById(id: string): Promise<LoanWithBalance | null> {
    const loan = await this.prisma.loan.findUnique({
      where: { id },
      include: { member: { select: { memberNumber: true, fullName: true } } },
    });
    if (!loan) return null;

    let outstandingBalance = "0";
    let totalPrincipalPaid = "0";
    let totalInterestPaid = "0";

    if (loan.status === "DISBURSED") {
      const balances = await this.getBalancesForLoans([loan.id]);
      outstandingBalance = balances.get(loan.id) ?? loan.principalAmount.toString();
      const payments = await this.getPaymentsForLoans([loan.id]);
      const paid = payments.get(loan.id) ?? { principal: "0", interest: "0" };
      totalPrincipalPaid = paid.principal;
      totalInterestPaid = paid.interest;
    } else if (loan.status === "REPAID") {
      const payments = await this.getPaymentsForLoans([loan.id]);
      const paid = payments.get(loan.id) ?? { principal: "0", interest: "0" };
      totalPrincipalPaid = paid.principal;
      totalInterestPaid = paid.interest;
    }

    return {
      id: loan.id,
      memberId: loan.memberId,
      memberNumber: loan.member.memberNumber,
      memberName: loan.member.fullName,
      loanType: loan.loanType,
      principalAmount: loan.principalAmount.toString(),
      interestRate: loan.interestRate.toString(),
      status: loan.status,
      purpose: loan.purpose,
      disbursementDate: loan.disbursementDate?.toISOString().slice(0, 10) ?? null,
      approvedBy: loan.approvedBy,
      approvedAt: loan.approvedAt?.toISOString() ?? null,
      createdAt: loan.createdAt.toISOString(),
      outstandingBalance,
      totalPrincipalPaid,
      totalInterestPaid,
    };
  }

  async create(input: {
    memberId: string;
    loanType: LoanType;
    principalAmount: string;
    interestRate: string;
    purpose?: string;
  }) {
    return this.prisma.loan.create({
      data: {
        memberId: input.memberId,
        loanType: input.loanType,
        principalAmount: input.principalAmount,
        interestRate: input.interestRate,
        purpose: input.purpose ?? null,
        status: "PENDING",
      },
      include: { member: { select: { memberNumber: true, fullName: true } } },
    });
  }

  async getSummary() {
    const account = await this.prisma.account.findUnique({
      where: { code: "1100" },
      select: { id: true },
    });

    const [counts, interestAccount] = await Promise.all([
      this.prisma.loan.groupBy({
        by: ["status"],
        _count: true,
        _sum: { principalAmount: true },
      }),
      this.prisma.account.findUnique({
        where: { code: "3001" },
        select: { id: true },
      }),
    ]);

    let totalOutstanding = "0";
    let totalInterestEarned = "0";

    if (account) {
      const loanAgg = await this.prisma.journalEntry.aggregate({
        where: { accountId: account.id, transaction: { status: "POSTED" } },
        _sum: { debitAmount: true, creditAmount: true },
      });
      const debits = loanAgg._sum.debitAmount ?? new Decimal(0);
      const credits = loanAgg._sum.creditAmount ?? new Decimal(0);
      totalOutstanding = debits.minus(credits).toString();
    }

    if (interestAccount) {
      const intAgg = await this.prisma.journalEntry.aggregate({
        where: { accountId: interestAccount.id, transaction: { status: "POSTED" } },
        _sum: { creditAmount: true },
      });
      totalInterestEarned = (intAgg._sum.creditAmount ?? new Decimal(0)).toString();
    }

    let totalDisbursed = "0";
    let activeCount = 0;
    let pendingCount = 0;

    for (const row of counts) {
      if (row.status === "DISBURSED") {
        totalDisbursed = (row._sum.principalAmount ?? new Decimal(0)).toString();
        activeCount = row._count;
      }
      if (row.status === "PENDING") pendingCount = row._count;
    }

    return { totalOutstanding, totalDisbursed, totalInterestEarned, activeCount, pendingCount };
  }

  private async getBalancesForLoans(loanIds: string[]): Promise<Map<string, string>> {
    const account = await this.prisma.account.findUnique({
      where: { code: "1100" },
      select: { id: true },
    });
    if (!account) return new Map();

    const rows = await this.prisma.journalEntry.groupBy({
      by: ["loanId"],
      where: {
        accountId: account.id,
        loanId: { in: loanIds },
        transaction: { status: "POSTED" },
      },
      _sum: { debitAmount: true, creditAmount: true },
    });

    const map = new Map<string, string>();
    for (const row of rows) {
      if (!row.loanId) continue;
      const debits = row._sum.debitAmount ?? new Decimal(0);
      const credits = row._sum.creditAmount ?? new Decimal(0);
      map.set(row.loanId, debits.minus(credits).toString());
    }
    return map;
  }

  private async getPaymentsForLoans(loanIds: string[]): Promise<Map<string, { principal: string; interest: string }>> {
    const [loanAccount, interestAccount] = await Promise.all([
      this.prisma.account.findUnique({ where: { code: "1100" }, select: { id: true } }),
      this.prisma.account.findUnique({ where: { code: "3001" }, select: { id: true } }),
    ]);

    const map = new Map<string, { principal: string; interest: string }>();
    if (!loanAccount) return map;

    const principalRows = await this.prisma.journalEntry.groupBy({
      by: ["loanId"],
      where: {
        accountId: loanAccount.id,
        loanId: { in: loanIds },
        creditAmount: { gt: 0 },
        transaction: { status: "POSTED" },
      },
      _sum: { creditAmount: true },
    });

    for (const row of principalRows) {
      if (!row.loanId) continue;
      map.set(row.loanId, {
        principal: (row._sum.creditAmount ?? new Decimal(0)).toString(),
        interest: "0",
      });
    }

    if (interestAccount) {
      const interestRows = await this.prisma.journalEntry.groupBy({
        by: ["loanId"],
        where: {
          accountId: interestAccount.id,
          loanId: { in: loanIds },
          creditAmount: { gt: 0 },
          transaction: { status: "POSTED" },
        },
        _sum: { creditAmount: true },
      });

      for (const row of interestRows) {
        if (!row.loanId) continue;
        const existing = map.get(row.loanId) ?? { principal: "0", interest: "0" };
        existing.interest = (row._sum.creditAmount ?? new Decimal(0)).toString();
        map.set(row.loanId, existing);
      }
    }

    return map;
  }
}
