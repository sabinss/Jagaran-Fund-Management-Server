import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { Decimal } from "@prisma/client/runtime/library";
import { createApp } from "../../../app.js";
import { prisma } from "../../../common/db/prisma.js";
import { AccountingRepository } from "../infrastructure/accounting.repository.js";
import { ACCOUNTS } from "../domain/accounts.js";

const app = createApp();
let token: string;
let adminId: string;
let memberId: string;
let loanId: string;
let bankInterestTxId: string | null = null;

const auth = () => ({ Authorization: `Bearer ${token}` });

interface GeneralLedgerEntry {
  id: string;
  transactionId: string;
  journalRef: string;
  transactionDate: string;
  description: string;
  debitAmount: string;
  creditAmount: string;
  runningBalance: string;
  balanceSide: "Dr" | "Cr";
  isReversal: boolean;
  status: "POSTED" | "REVERSED";
}

interface GeneralLedgerAccount {
  accountCode: string;
  accountName: string;
  accountType: string;
  normalSide: "Dr" | "Cr";
  openingBalance: string;
  openingSide: "Dr" | "Cr";
  totalDebit: string;
  totalCredit: string;
  closingBalance: string;
  closingSide: "Dr" | "Cr";
  entries: GeneralLedgerEntry[];
}

interface MemberStatement {
  memberId: string;
  summary: {
    savings: string;
    koshPaid: string;
    loansDisbursed: string;
    principalRepaid: string;
    outstandingPrincipal: string;
    interestPaid: string;
    finesCharged: string;
    finesPaid: string;
    outstandingFines: string;
  };
  transactions: Array<{
    date: string;
    description: string;
    transactionType: string;
    category: string;
    amount: string;
    principalBalance: string;
    isReversal: boolean;
    status: "POSTED" | "REVERSED";
  }>;
}

beforeAll(async () => {
  const loginRes = await request(app)
    .post("/api/v1/auth/login")
    .send({ email: "admin@kosh.local", password: "admin123" });
  token = loginRes.body.data.accessToken;

  const admin = await prisma.user.findUniqueOrThrow({
    where: { email: "admin@kosh.local" },
    select: { id: true },
  });
  adminId = admin.id;

  const member = await prisma.member.create({
    data: {
      memberNumber: 9971,
      fullName: "Test Member 9971",
      phone: "9800009971",
      joinDate: new Date("2025-01-01"),
    },
  });
  memberId = member.id;

  const loan = await prisma.loan.create({
    data: {
      memberId,
      principalAmount: 4000,
      interestRate: 12,
      status: "APPROVED",
      purpose: "Synthetic test loan",
    },
  });
  loanId = loan.id;
});

afterAll(async () => {
  const txs = await prisma.transaction.findMany({
    where: {
      OR: [
        { entries: { some: { memberId } } },
        { entries: { some: { loanId } } },
        { referenceId: memberId },
        { referenceId: loanId },
      ],
    },
    select: { id: true },
  });
  const ids = txs.map((t) => t.id);
  if (bankInterestTxId && !ids.includes(bankInterestTxId)) {
    ids.push(bankInterestTxId);
  }
  if (ids.length > 0) {
    await prisma.journalEntry.deleteMany({ where: { transactionId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
    await prisma.transaction.deleteMany({ where: { id: { in: ids } } });
  }
  await prisma.loan.deleteMany({ where: { id: loanId } });
  await prisma.member.deleteMany({ where: { id: memberId } });
  await prisma.$disconnect();
});

describe("Double-entry accounting & ledger integrity", () => {
  it("rejects unbalanced journal entries at the repository layer", async () => {
    const repo = new AccountingRepository(prisma);
    await expect(
      repo.postTransaction({
        transactionDate: "2026-12-01",
        description: "Unbalanced test",
        idempotencyKey: `TEST-UNBALANCED-${memberId}`,
        createdBy: adminId,
        entries: [
          { accountCode: ACCOUNTS.CASH_IN_HAND, debitAmount: "100.00", creditAmount: "0" },
          { accountCode: ACCOUNTS.MEMBER_DEPOSITS, debitAmount: "0", creditAmount: "90.00", memberId },
        ],
      }),
    ).rejects.toThrow(/Unbalanced journal entry/);
  });

  it("executes the Rs. 4,000 loan / Rs. 400 interest / Rs. 1,000 principal scenario with exact GL & Member Statement balances", async () => {
    // Capture Cash (1001) balance BEFORE our 3 test transactions so we can verify
    // the exact net cash movement (-2,600.00) even with existing seed/opening balances.
    const cashBeforeRes = await request(app)
      .get("/api/v1/accounting/general-ledger?accountCode=1001")
      .set(auth());
    expect(cashBeforeRes.status).toBe(200);
    const cashAccBefore = cashBeforeRes.body.data.accounts[0] as GeneralLedgerAccount;
    const cashSignedBefore =
      cashAccBefore.closingSide === "Dr"
        ? new Decimal(cashAccBefore.closingBalance)
        : new Decimal(cashAccBefore.closingBalance).negated();

    // 1. Loan Disbursement: Rs. 4,000 on 2027-01-01
    //    DR Loan Receivables (1100) 4,000 / CR Cash in Hand (1001) 4,000
    const disburseRes = await request(app)
      .post("/api/v1/accounting/loans/disburse")
      .set(auth())
      .send({ loanId, transactionDate: "2027-01-01" });
    expect(disburseRes.status).toBe(201);
    const disburseEntries = disburseRes.body.data.entries as Array<{
      account: { code: string };
      debitAmount: string;
      creditAmount: string;
    }>;
    expect(disburseEntries).toHaveLength(2);
    expect(
      disburseEntries.find((e) => e.account.code === "1100")?.debitAmount,
    ).toBe("4000");
    expect(
      disburseEntries.find((e) => e.account.code === "1001")?.creditAmount,
    ).toBe("4000");

    // 2. Interest Payment: Rs. 400 on 2027-01-09
    //    DR Cash in Hand (1001) 400 / CR Interest Income (3001) 400
    const interestRes = await request(app)
      .post("/api/v1/accounting/loans/interest")
      .set(auth())
      .send({ loanId, amount: "400.00", transactionDate: "2027-01-09" });
    expect(interestRes.status).toBe(201);
    const interestEntries = interestRes.body.data.entries as Array<{
      account: { code: string };
      debitAmount: string;
      creditAmount: string;
      memberId: string | null;
      loanId: string | null;
    }>;
    const intIncomeLine = interestEntries.find((e) => e.account.code === "3001");
    expect(intIncomeLine?.creditAmount).toBe("400");
    expect(intIncomeLine?.memberId).toBe(memberId);
    expect(intIncomeLine?.loanId).toBe(loanId);

    // 3. Principal Repayment: Rs. 1,000 on 2027-01-09
    //    DR Cash in Hand (1001) 1,000 / CR Loan Receivables (1100) 1,000
    const repayRes = await request(app)
      .post("/api/v1/accounting/loans/repay")
      .set(auth())
      .send({
        loanId,
        principalAmount: "1000.00",
        interestAmount: "0",
        transactionDate: "2027-01-09",
        sequence: 1,
      });
    expect(repayRes.status).toBe(201);

    // Verify Member Financial Statement
    const stmtRes = await request(app)
      .get(`/api/v1/accounting/members/${memberId}/statement`)
      .set(auth());
    expect(stmtRes.status).toBe(200);
    const stmt = stmtRes.body.data as MemberStatement;

    expect(stmt.summary.loansDisbursed).toBe("4000.00");
    expect(stmt.summary.principalRepaid).toBe("1000.00");
    expect(stmt.summary.outstandingPrincipal).toBe("3000.00");
    expect(stmt.summary.interestPaid).toBe("400.00");

    // Chronological principal balance check (API returns newest first)
    const chrono = [...stmt.transactions].reverse();
    expect(chrono).toHaveLength(3);
    expect(chrono[0]?.transactionType).toBe("Loan Disbursement");
    expect(chrono[0]?.amount).toBe("4000.00");
    expect(chrono[0]?.principalBalance).toBe("4000.00");

    // Interest payment MUST NOT reduce principal balance
    expect(chrono[1]?.transactionType).toBe("Interest Paid");
    expect(chrono[1]?.amount).toBe("400.00");
    expect(chrono[1]?.principalBalance).toBe("4000.00");

    // Principal repayment reduces principal from 4,000 to 3,000
    expect(chrono[2]?.transactionType).toBe("Principal Repaid");
    expect(chrono[2]?.amount).toBe("1000.00");
    expect(chrono[2]?.principalBalance).toBe("3000.00");

    // Verify Account-wise General Ledger (each account independent!)
    // 1100 Loan Receivables (member sub-ledger)
    const glLoanRes = await request(app)
      .get(`/api/v1/accounting/general-ledger?accountCode=1100&memberId=${memberId}`)
      .set(auth());
    expect(glLoanRes.status).toBe(200);
    const glLoan = glLoanRes.body.data.accounts[0] as GeneralLedgerAccount;
    expect(glLoan.accountCode).toBe("1100");
    expect(glLoan.closingBalance).toBe("3000.00");
    expect(glLoan.closingSide).toBe("Dr");
    expect(glLoan.entries).toHaveLength(2);
    expect(glLoan.entries[0]?.runningBalance).toBe("4000.00");
    expect(glLoan.entries[0]?.balanceSide).toBe("Dr");
    expect(glLoan.entries[1]?.runningBalance).toBe("3000.00");
    expect(glLoan.entries[1]?.balanceSide).toBe("Dr");

    // 3001 Interest Income (member sub-ledger)
    const glIntRes = await request(app)
      .get(`/api/v1/accounting/general-ledger?accountCode=3001&memberId=${memberId}`)
      .set(auth());
    expect(glIntRes.status).toBe(200);
    const glInt = glIntRes.body.data.accounts[0] as GeneralLedgerAccount;
    expect(glInt.accountCode).toBe("3001");
    expect(glInt.closingBalance).toBe("400.00");
    expect(glInt.closingSide).toBe("Cr");
    expect(glInt.entries).toHaveLength(1);
    expect(glInt.entries[0]?.runningBalance).toBe("400.00");
    expect(glInt.entries[0]?.balanceSide).toBe("Cr");

    // 1001 Cash in Hand net movement across the 3 transactions = -4,000 + 400 + 1,000 = -2,600 (2,600 Cr movement)
    const cashAfterRes = await request(app)
      .get("/api/v1/accounting/general-ledger?accountCode=1001")
      .set(auth());
    expect(cashAfterRes.status).toBe(200);
    const cashAccAfter = cashAfterRes.body.data.accounts[0] as GeneralLedgerAccount;
    const cashSignedAfter =
      cashAccAfter.closingSide === "Dr"
        ? new Decimal(cashAccAfter.closingBalance)
        : new Decimal(cashAccAfter.closingBalance).negated();

    expect(cashSignedAfter.minus(cashSignedBefore).toFixed(2)).toBe("-2600.00");

    // Verify opening balance brought forward when filtering by startDate=2027-01-05
    const glLoanMidRes = await request(app)
      .get(
        `/api/v1/accounting/general-ledger?accountCode=1100&memberId=${memberId}&startDate=2027-01-05`,
      )
      .set(auth());
    expect(glLoanMidRes.status).toBe(200);
    const glLoanMid = glLoanMidRes.body.data.accounts[0] as GeneralLedgerAccount;
    expect(glLoanMid.openingBalance).toBe("4000.00");
    expect(glLoanMid.openingSide).toBe("Dr");
    expect(glLoanMid.entries).toHaveLength(1);
    expect(glLoanMid.closingBalance).toBe("3000.00");
    expect(glLoanMid.closingSide).toBe("Dr");
  });

  it("handles reversed transactions cleanly so original + reversal net to 0.00", async () => {
    // Post a deposit of Rs. 500, then reverse it
    const depRes = await request(app)
      .post("/api/v1/accounting/deposits")
      .set(auth())
      .send({
        memberId,
        amount: "500.00",
        transactionDate: "2026-12-01",
        period: "2026-12",
      });
    expect(depRes.status).toBe(201);
    const depositTxId = depRes.body.data.id as string;

    const revRes = await request(app)
      .post(`/api/v1/accounting/transactions/${depositTxId}/reverse`)
      .set(auth())
      .send({ reason: "Entered by mistake" });
    expect(revRes.status).toBe(201);

    // Member deposit balance must be 0 (NOT -500!)
    const balRes = await request(app)
      .get(`/api/v1/accounting/members/${memberId}/deposits`)
      .set(auth());
    expect(balRes.status).toBe(200);
    expect(new Decimal(balRes.body.data.depositBalance).toFixed(2)).toBe("0.00");

    // Member statement savings total must be 0.00 while preserving both audit rows
    const stmtRes = await request(app)
      .get(`/api/v1/accounting/members/${memberId}/statement`)
      .set(auth());
    expect(stmtRes.status).toBe(200);
    const stmt = stmtRes.body.data as MemberStatement;
    expect(stmt.summary.savings).toBe("0.00");

    // General Ledger for 2001 Member Deposits (member sub-ledger) must close at 0.00 Cr
    const glDepRes = await request(app)
      .get(`/api/v1/accounting/general-ledger?accountCode=2001&memberId=${memberId}`)
      .set(auth());
    expect(glDepRes.status).toBe(200);
    const glDep = glDepRes.body.data.accounts[0] as GeneralLedgerAccount;
    expect(glDep.closingBalance).toBe("0.00");
    expect(glDep.entries).toHaveLength(2);
    expect(glDep.entries[0]?.runningBalance).toBe("500.00");
    expect(glDep.entries[1]?.runningBalance).toBe("0.00");
    expect(glDep.entries[1]?.isReversal).toBe(true);
  });

  it("records bank interest as DR 1002 Bank Account / CR 3001 Interest Income without touching member statements", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/bank-interest")
      .set(auth())
      .send({
        transactionDate: "2027-03-31",
        amount: "1500.00",
        description: "Q1 2027 Bank Interest — Synthetic Test",
      });
    expect(res.status).toBe(201);
    bankInterestTxId = res.body.data.id as string;

    const entries = res.body.data.entries as Array<{
      account: { code: string };
      debitAmount: string;
      creditAmount: string;
      memberId: string | null;
      loanId: string | null;
    }>;
    expect(entries).toHaveLength(2);
    const bankLine = entries.find((e) => e.account.code === "1002");
    const incomeLine = entries.find((e) => e.account.code === "3001");
    expect(bankLine?.debitAmount).toBe("1500");
    expect(bankLine?.memberId).toBeNull();
    expect(incomeLine?.creditAmount).toBe("1500");
    expect(incomeLine?.memberId).toBeNull();
    expect(incomeLine?.loanId).toBeNull();

    // Appears in 1002 Bank Account General Ledger
    const glBankRes = await request(app)
      .get("/api/v1/accounting/general-ledger?accountCode=1002&startDate=2027-03-01&endDate=2027-03-31")
      .set(auth());
    expect(glBankRes.status).toBe(200);
    const glBank = glBankRes.body.data.accounts[0] as GeneralLedgerAccount;
    expect(glBank.entries.some((e) => e.transactionId === bankInterestTxId)).toBe(true);
    expect(glBank.totalDebit).toBe("1500.00");
  });

  it("keeps Trial Balance balanced across all posted and reversed entries", async () => {
    const trialRes = await request(app)
      .get("/api/v1/accounting/trial-balance")
      .set(auth());
    expect(trialRes.status).toBe(200);
    expect(trialRes.body.data.isBalanced).toBe(true);
    expect(trialRes.body.data.totalDebits).toBe(trialRes.body.data.totalCredits);
  });
});
