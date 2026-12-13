import type { PrismaClient, LoanType } from "@prisma/client";
import {
  BadRequestError,
  NotFoundError,
} from "../../../common/errors/app-error.js";
import type { LoanRepository, LoanListFilters } from "../infrastructure/loan.repository.js";

export class LoanService {
  constructor(
    private readonly repo: LoanRepository,
    private readonly prisma: PrismaClient,
  ) {}

  async list(filters: LoanListFilters) {
    return this.repo.list(filters);
  }

  async getById(id: string) {
    const loan = await this.repo.getById(id);
    if (!loan) throw new NotFoundError("Loan not found");
    return loan;
  }

  async create(input: {
    memberId: string;
    loanType?: LoanType;
    principalAmount: number;
    interestRate: number;
    purpose?: string;
  }) {
    const member = await this.prisma.member.findFirst({
      where: { id: input.memberId, deletedAt: null },
      select: { id: true, fullName: true, memberNumber: true },
    });
    if (!member) throw new NotFoundError("Member not found");

    const existing = await this.prisma.loan.count({
      where: {
        memberId: input.memberId,
        status: { in: ["PENDING", "APPROVED", "DISBURSED"] },
      },
    });
    if (existing > 0) {
      throw new BadRequestError("Member already has an active or pending loan");
    }

    const loan = await this.repo.create({
      memberId: input.memberId,
      loanType: input.loanType ?? "NORMAL",
      principalAmount: input.principalAmount.toString(),
      interestRate: input.interestRate.toString(),
      purpose: input.purpose,
    });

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
      disbursementDate: null,
      approvedBy: null,
      approvedAt: null,
      createdAt: loan.createdAt.toISOString(),
      outstandingBalance: "0",
      totalPrincipalPaid: "0",
      totalInterestPaid: "0",
    };
  }

  async approve(id: string, approvedBy: string) {
    const loan = await this.prisma.loan.findUnique({ where: { id } });
    if (!loan) throw new NotFoundError("Loan not found");
    if (loan.status !== "PENDING") {
      throw new BadRequestError(`Cannot approve a loan in ${loan.status} status`);
    }

    await this.prisma.loan.update({
      where: { id },
      data: { status: "APPROVED", approvedBy, approvedAt: new Date() },
    });

    await this.prisma.auditLog.create({
      data: {
        entityType: "loan",
        entityId: id,
        action: "APPROVE",
        changes: { status: { from: "PENDING", to: "APPROVED" } },
        performedBy: approvedBy,
      },
    });

    return this.getById(id);
  }

  async reject(id: string, rejectedBy: string) {
    const loan = await this.prisma.loan.findUnique({ where: { id } });
    if (!loan) throw new NotFoundError("Loan not found");
    if (loan.status !== "PENDING") {
      throw new BadRequestError(`Cannot reject a loan in ${loan.status} status`);
    }

    await this.prisma.loan.update({
      where: { id },
      data: { status: "DEFAULTED" },
    });

    await this.prisma.auditLog.create({
      data: {
        entityType: "loan",
        entityId: id,
        action: "REJECT",
        changes: { status: { from: "PENDING", to: "DEFAULTED" } },
        performedBy: rejectedBy,
      },
    });

    return this.getById(id);
  }

  async getSummary() {
    return this.repo.getSummary();
  }
}
