import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { createApp } from "../../../app.js";
import { prisma } from "../../../common/db/prisma.js";

const app = createApp();
let token: string;
let testMemberId: string;
let testLoanId: string;

beforeAll(async () => {
  const loginRes = await request(app)
    .post("/api/v1/auth/login")
    .send({ email: "admin@kosh.local", password: "admin123" });

  token = loginRes.body.data.accessToken;

  // Create a test member directly via Prisma to avoid member_number conflicts
  // Using "AcctTest_" prefix to avoid collisions with member test cleanup ("Test_")
  const testMember = await prisma.member.create({
    data: {
      memberNumber: 9900,
      fullName: "AcctTest_Gopal Sharma",
      phone: "9800000001",
      joinDate: new Date("2024-01-01"),
    },
  });
  testMemberId = testMember.id;
});

afterAll(async () => {
  // Clean up in dependency order
  await prisma.journalEntry.deleteMany({
    where: { member: { fullName: { startsWith: "AcctTest_" } } },
  });
  await prisma.journalEntry.deleteMany({
    where: { loan: { member: { fullName: { startsWith: "AcctTest_" } } } },
  });
  // Clean transactions that reference test data
  const testTxns = await prisma.transaction.findMany({
    where: { description: { contains: "AcctTest_" } },
    select: { id: true },
  });
  const testTxnIds = testTxns.map((t) => t.id);
  if (testTxnIds.length > 0) {
    await prisma.journalEntry.deleteMany({
      where: { transactionId: { in: testTxnIds } },
    });
    await prisma.auditLog.deleteMany({
      where: { entityId: { in: testTxnIds } },
    });
    await prisma.transaction.deleteMany({
      where: { id: { in: testTxnIds } },
    });
  }
  // Also clean expense transactions
  const expTxns = await prisma.transaction.findMany({
    where: { description: { contains: "Test expense" } },
    select: { id: true },
  });
  const expTxnIds = expTxns.map((t) => t.id);
  if (expTxnIds.length > 0) {
    await prisma.journalEntry.deleteMany({
      where: { transactionId: { in: expTxnIds } },
    });
    await prisma.auditLog.deleteMany({
      where: { entityId: { in: expTxnIds } },
    });
    await prisma.transaction.deleteMany({
      where: { id: { in: expTxnIds } },
    });
  }

  await prisma.loan.deleteMany({
    where: { member: { fullName: { startsWith: "AcctTest_" } } },
  });
  await prisma.member.deleteMany({
    where: { fullName: { startsWith: "AcctTest_" } },
  });
  await prisma.$disconnect();
});

function auth() {
  return { Authorization: `Bearer ${token}` };
}

// ═══════════════════════════════════════════════════════════════════
// 1. DEPOSITS
// ═══════════════════════════════════════════════════════════════════

describe("Deposits", () => {
  it("POST /accounting/deposits — records a member deposit", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/deposits")
      .set(auth())
      .send({
        memberId: testMemberId,
        amount: "500.00",
        transactionDate: "2026-01-15",
        period: "2026-01",
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.description).toContain("Monthly deposit");
    expect(res.body.data.description).toContain("AcctTest_Gopal Sharma");
    expect(res.body.data.entries).toHaveLength(2);

    const debitEntry = res.body.data.entries.find(
      (e: { account: { code: string } }) => e.account.code === "1001",
    );
    const creditEntry = res.body.data.entries.find(
      (e: { account: { code: string } }) => e.account.code === "2001",
    );
    expect(debitEntry.debitAmount).toBe("500");
    expect(creditEntry.creditAmount).toBe("500");
    expect(creditEntry.memberId).toBe(testMemberId);
  });

  it("rejects duplicate deposit for same member+period", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/deposits")
      .set(auth())
      .send({
        memberId: testMemberId,
        amount: "500.00",
        transactionDate: "2026-01-15",
        period: "2026-01",
      });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("DUPLICATE_TRANSACTION");
  });

  it("records deposit for a different period", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/deposits")
      .set(auth())
      .send({
        memberId: testMemberId,
        amount: "500.00",
        transactionDate: "2026-02-15",
        period: "2026-02",
      });

    expect(res.status).toBe(201);
  });
});

// ═══════════════════════════════════════════════════════════════════
// 2. CONTRIBUTIONS
// ═══════════════════════════════════════════════════════════════════

describe("Contributions", () => {
  it("POST /accounting/contributions — records a contribution", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/contributions")
      .set(auth())
      .send({
        memberId: testMemberId,
        amount: "20.00",
        transactionDate: "2026-01-15",
        period: "2026-01",
      });

    expect(res.status).toBe(201);
    expect(res.body.data.description).toContain("Monthly contribution");

    const creditEntry = res.body.data.entries.find(
      (e: { account: { code: string } }) => e.account.code === "3002",
    );
    expect(creditEntry.creditAmount).toBe("20");
  });

  it("rejects duplicate contribution for same member+period", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/contributions")
      .set(auth())
      .send({
        memberId: testMemberId,
        amount: "20.00",
        transactionDate: "2026-01-15",
        period: "2026-01",
      });

    expect(res.status).toBe(409);
  });
});

// ═══════════════════════════════════════════════════════════════════
// 3. LOAN DISBURSEMENT
// ═══════════════════════════════════════════════════════════════════

describe("Loan Disbursement", () => {
  beforeAll(async () => {
    // Create and approve a test loan
    const loan = await prisma.loan.create({
      data: {
        memberId: testMemberId,
        principalAmount: 30000,
        interestRate: 10,
        status: "APPROVED",
        purpose: "Test loan",
      },
    });
    testLoanId = loan.id;
  });

  it("POST /accounting/loans/disburse — disburses an approved loan", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/loans/disburse")
      .set(auth())
      .send({
        loanId: testLoanId,
        transactionDate: "2026-01-15",
      });

    expect(res.status).toBe(201);
    expect(res.body.data.description).toContain("Loan disbursement");
    expect(res.body.data.entries).toHaveLength(2);

    // Verify loan status changed to DISBURSED
    const loan = await prisma.loan.findUnique({ where: { id: testLoanId } });
    expect(loan!.status).toBe("DISBURSED");
  });

  it("rejects duplicate disbursement (loan already disbursed)", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/loans/disburse")
      .set(auth())
      .send({
        loanId: testLoanId,
        transactionDate: "2026-01-15",
      });

    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain("approved");
  });

  it("rejects disbursement for non-approved loan", async () => {
    const pendingLoan = await prisma.loan.create({
      data: {
        memberId: testMemberId,
        principalAmount: 5000,
        interestRate: 10,
        status: "PENDING",
      },
    });

    const res = await request(app)
      .post("/api/v1/accounting/loans/disburse")
      .set(auth())
      .send({
        loanId: pendingLoan.id,
        transactionDate: "2026-01-15",
      });

    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain("approved");

    await prisma.loan.delete({ where: { id: pendingLoan.id } });
  });
});

// ═══════════════════════════════════════════════════════════════════
// 4. LOAN REPAYMENT (Principal + Interest)
// ═══════════════════════════════════════════════════════════════════

describe("Loan Repayment", () => {
  it("POST /accounting/loans/repay — records principal + interest", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/loans/repay")
      .set(auth())
      .send({
        loanId: testLoanId,
        principalAmount: "5000.00",
        interestAmount: "250.00",
        transactionDate: "2026-02-15",
        sequence: 1,
      });

    expect(res.status).toBe(201);
    expect(res.body.data.entries).toHaveLength(3);

    const cashEntry = res.body.data.entries.find(
      (e: { account: { code: string } }) => e.account.code === "1001",
    );
    expect(cashEntry.debitAmount).toBe("5250");

    const loanEntry = res.body.data.entries.find(
      (e: { account: { code: string } }) => e.account.code === "1100",
    );
    expect(loanEntry.creditAmount).toBe("5000");

    const interestEntry = res.body.data.entries.find(
      (e: { account: { code: string } }) => e.account.code === "3001",
    );
    expect(interestEntry.creditAmount).toBe("250");
  });

  it("rejects repayment exceeding outstanding balance", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/loans/repay")
      .set(auth())
      .send({
        loanId: testLoanId,
        principalAmount: "50000.00",
        interestAmount: "0",
        transactionDate: "2026-03-15",
        sequence: 1,
      });

    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain("exceeds outstanding balance");
  });
});

// ═══════════════════════════════════════════════════════════════════
// 5. INTEREST COLLECTION (interest-only)
// ═══════════════════════════════════════════════════════════════════

describe("Interest Collection", () => {
  it("POST /accounting/loans/interest — records interest-only payment", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/loans/interest")
      .set(auth())
      .send({
        loanId: testLoanId,
        amount: "208.33",
        transactionDate: "2026-03-15",
      });

    expect(res.status).toBe(201);
    expect(res.body.data.entries).toHaveLength(2);
    expect(res.body.data.description).toContain("Interest payment");
  });
});

// ═══════════════════════════════════════════════════════════════════
// 6. FINES
// ═══════════════════════════════════════════════════════════════════

describe("Fines", () => {
  it("POST /accounting/fines — imposes a fine", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/fines")
      .set(auth())
      .send({
        memberId: testMemberId,
        amount: "50.00",
        reason: "Absent without excuse",
        transactionDate: "2026-01-15",
      });

    expect(res.status).toBe(201);
    expect(res.body.data.description).toContain("Fine");

    const fineReceivable = res.body.data.entries.find(
      (e: { account: { code: string } }) => e.account.code === "1200",
    );
    expect(fineReceivable.debitAmount).toBe("50");
    expect(fineReceivable.memberId).toBe(testMemberId);
  });

  it("POST /accounting/fines/collect — collects a fine", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/fines/collect")
      .set(auth())
      .send({
        memberId: testMemberId,
        amount: "50.00",
        transactionDate: "2026-02-15",
      });

    expect(res.status).toBe(201);

    const cashEntry = res.body.data.entries.find(
      (e: { account: { code: string } }) => e.account.code === "1001",
    );
    expect(cashEntry.debitAmount).toBe("50");
  });

  it("rejects collection exceeding outstanding fines", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/fines/collect")
      .set(auth())
      .send({
        memberId: testMemberId,
        amount: "100.00",
        transactionDate: "2026-03-15",
      });

    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain("exceeds outstanding fines");
  });
});

// ═══════════════════════════════════════════════════════════════════
// 7. EXPENSES
// ═══════════════════════════════════════════════════════════════════

describe("Expenses", () => {
  it("POST /accounting/expenses — records an expense", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/expenses")
      .set(auth())
      .send({
        category: "stationery",
        amount: "200.00",
        description: "Test expense — stationery purchase",
        transactionDate: "2026-01-15",
        sequence: 1,
      });

    expect(res.status).toBe(201);
    expect(res.body.data.entries).toHaveLength(2);

    const expenseEntry = res.body.data.entries.find(
      (e: { account: { code: string } }) => e.account.code === "4001",
    );
    expect(expenseEntry.debitAmount).toBe("200");
  });

  it("records meeting expense category", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/expenses")
      .set(auth())
      .send({
        category: "meeting",
        amount: "500.00",
        description: "Test expense — meeting snacks",
        transactionDate: "2026-01-15",
        sequence: 2,
      });

    expect(res.status).toBe(201);

    const expenseEntry = res.body.data.entries.find(
      (e: { account: { code: string } }) => e.account.code === "4002",
    );
    expect(expenseEntry.debitAmount).toBe("500");
  });
});

// ═══════════════════════════════════════════════════════════════════
// 8. REVERSAL
// ═══════════════════════════════════════════════════════════════════

describe("Transaction Reversal", () => {
  let txnToReverse: string;

  beforeAll(async () => {
    // Record an extra contribution to reverse
    const res = await request(app)
      .post("/api/v1/accounting/contributions")
      .set(auth())
      .send({
        memberId: testMemberId,
        amount: "20.00",
        transactionDate: "2026-02-15",
        period: "2026-02",
      });
    txnToReverse = res.body.data.id;
  });

  it("POST /transactions/:id/reverse — reverses a transaction", async () => {
    const res = await request(app)
      .post(`/api/v1/accounting/transactions/${txnToReverse}/reverse`)
      .set(auth())
      .send({ reason: "Duplicate entry" });

    expect(res.status).toBe(201);
    expect(res.body.data.description).toContain("REVERSAL");
    expect(res.body.data.reversalOfId).toBe(txnToReverse);

    // Original entries had Debit Cash 20, Credit ContribIncome 20
    // Reversal should flip: Debit ContribIncome 20, Credit Cash 20
    const reversalEntries = res.body.data.entries;
    expect(reversalEntries).toHaveLength(2);
  });

  it("rejects reversing an already-reversed transaction", async () => {
    const res = await request(app)
      .post(`/api/v1/accounting/transactions/${txnToReverse}/reverse`)
      .set(auth())
      .send({ reason: "Try again" });

    expect(res.status).toBe(400);
  });
});

// ═══════════════════════════════════════════════════════════════════
// 9. BALANCE QUERIES
// ═══════════════════════════════════════════════════════════════════

describe("Balance Queries", () => {
  it("GET /accounting/members/:id/deposits — returns deposit balance", async () => {
    const res = await request(app)
      .get(`/api/v1/accounting/members/${testMemberId}/deposits`)
      .set(auth());

    expect(res.status).toBe(200);
    expect(res.body.data.memberId).toBe(testMemberId);
    // 500 (Jan) + 500 (Feb) = 1000
    expect(res.body.data.depositBalance).toBe("1000");
  });

  it("GET /accounting/members/:id/ledger — returns all entries", async () => {
    const res = await request(app)
      .get(`/api/v1/accounting/members/${testMemberId}/ledger`)
      .set(auth());

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBeGreaterThan(0);
    expect(res.body.data[0]).toHaveProperty("transactionDate");
    expect(res.body.data[0]).toHaveProperty("accountCode");
  });

  it("GET /accounting/loans/:id/balance — returns outstanding loan balance", async () => {
    const res = await request(app)
      .get(`/api/v1/accounting/loans/${testLoanId}/balance`)
      .set(auth());

    expect(res.status).toBe(200);
    // 30000 disbursed - 5000 repaid = 25000
    expect(res.body.data.outstandingBalance).toBe("25000");
  });

  it("GET /accounting/balances — returns all account balances", async () => {
    const res = await request(app)
      .get("/api/v1/accounting/balances")
      .set(auth());

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBe(14);

    const cashAccount = res.body.data.find(
      (a: { accountCode: string }) => a.accountCode === "1001",
    );
    expect(cashAccount).toBeDefined();
    expect(cashAccount.accountType).toBe("ASSET");
  });

  it("GET /accounting/trial-balance — debits equal credits", async () => {
    const res = await request(app)
      .get("/api/v1/accounting/trial-balance")
      .set(auth());

    expect(res.status).toBe(200);
    expect(res.body.data.isBalanced).toBe(true);
    expect(res.body.data.totalDebits).toBe(res.body.data.totalCredits);
  });
});

// ═══════════════════════════════════════════════════════════════════
// 10. TRANSACTION LISTING
// ═══════════════════════════════════════════════════════════════════

describe("Transaction Listing", () => {
  it("GET /accounting/transactions — lists all with pagination", async () => {
    const res = await request(app)
      .get("/api/v1/accounting/transactions?page=1&limit=5")
      .set(auth());

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.meta.page).toBe(1);
    expect(res.body.meta.limit).toBe(5);
  });

  it("GET /accounting/transactions?referenceType= — filters by type", async () => {
    const res = await request(app)
      .get("/api/v1/accounting/transactions?referenceType=deposit")
      .set(auth());

    expect(res.status).toBe(200);
    for (const txn of res.body.data) {
      expect(txn.referenceType).toBe("deposit");
    }
  });

  it("GET /accounting/transactions/:id — gets single transaction", async () => {
    // First get a list to pick an ID
    const listRes = await request(app)
      .get("/api/v1/accounting/transactions?page=1&limit=1")
      .set(auth());

    const txnId = listRes.body.data[0].id;

    const res = await request(app)
      .get(`/api/v1/accounting/transactions/${txnId}`)
      .set(auth());

    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(txnId);
    expect(res.body.data.entries.length).toBeGreaterThan(0);
  });
});

// ═══════════════════════════════════════════════════════════════════
// 11. VALIDATION
// ═══════════════════════════════════════════════════════════════════

describe("Input Validation", () => {
  it("rejects non-UUID memberId", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/deposits")
      .set(auth())
      .send({
        memberId: "not-a-uuid",
        amount: "500.00",
        transactionDate: "2026-01-15",
        period: "2026-01",
      });

    expect(res.status).toBe(400);
  });

  it("rejects negative amount", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/deposits")
      .set(auth())
      .send({
        memberId: testMemberId,
        amount: "-100",
        transactionDate: "2026-01-15",
        period: "2026-05",
      });

    expect(res.status).toBe(400);
  });

  it("rejects invalid date format", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/deposits")
      .set(auth())
      .send({
        memberId: testMemberId,
        amount: "500.00",
        transactionDate: "01-15-2026",
        period: "2026-05",
      });

    expect(res.status).toBe(400);
  });

  it("rejects request without auth", async () => {
    const res = await request(app)
      .get("/api/v1/accounting/balances");

    expect(res.status).toBe(401);
  });
});

// ═══════════════════════════════════════════════════════════════════
// 12. ACCOUNTING EQUATION CONSISTENCY
// ═══════════════════════════════════════════════════════════════════

describe("Accounting Equation Consistency", () => {
  it("ASSETS = LIABILITIES + EQUITY + (INCOME - EXPENSES)", async () => {
    const res = await request(app)
      .get("/api/v1/accounting/balances")
      .set(auth());

    const balances = res.body.data as Array<{
      accountCode: string;
      accountType: string;
      balance: string;
    }>;

    let assets = 0;
    let liabilities = 0;
    let income = 0;
    let expenses = 0;
    let equity = 0;

    for (const b of balances) {
      const bal = parseFloat(b.balance);
      switch (b.accountType) {
        case "ASSET":
          assets += bal;
          break;
        case "LIABILITY":
          liabilities += bal;
          break;
        case "INCOME":
          income += bal;
          break;
        case "EXPENSE":
          expenses += bal;
          break;
        case "EQUITY":
          equity += bal;
          break;
      }
    }

    // ASSETS = LIABILITIES + EQUITY + (INCOME - EXPENSES)
    const leftSide = assets;
    const rightSide = liabilities + equity + (income - expenses);

    expect(Math.abs(leftSide - rightSide)).toBeLessThan(0.01);
  });
});

// ═══════════════════════════════════════════════════════════════════
// 13. COLLECTION SUMMARIES (dashboard: who has paid)
// ═══════════════════════════════════════════════════════════════════

describe("Collection summaries", () => {
  interface Row {
    memberId: string;
    memberNumber: number;
    fullName: string;
    removed: boolean;
    amount: string;
    payments: number;
    lastPaidOn: string | null;
  }
  interface Summary {
    kind: string;
    total: string;
    memberCount: number;
    members: Row[];
  }

  let payerId: string; // pays contributions in two months, one is reversed
  let fineId: string; // fine imposed and partly collected
  let unpaidFineId: string; // fine imposed, nothing collected
  let removedId: string; // pays then is soft-deleted

  async function post(path: string, body: Record<string, unknown>) {
    const res = await request(app)
      .post(`/api/v1/accounting${path}`)
      .set(auth())
      .send(body);
    expect(res.status).toBe(201);
    return res.body.data as { id: string };
  }

  async function summary(kind: string): Promise<Summary> {
    const res = await request(app)
      .get(`/api/v1/accounting/collections/${kind}`)
      .set(auth());
    expect(res.status).toBe(200);
    return res.body.data as Summary;
  }

  beforeAll(async () => {
    const make = (memberNumber: number, name: string) =>
      prisma.member
        .create({
          data: {
            memberNumber,
            fullName: `AcctTest_${name}`,
            joinDate: new Date("2024-01-01"),
          },
        })
        .then((m) => m.id);

    payerId = await make(9901, "Summary Payer");
    fineId = await make(9902, "Summary Fined");
    unpaidFineId = await make(9903, "Summary Unpaid");
    removedId = await make(9904, "Summary Removed");

    await post("/contributions", {
      memberId: payerId,
      amount: "300.00",
      transactionDate: "2026-02-10",
      period: "2026-02",
    });
    const reversed = await post("/contributions", {
      memberId: payerId,
      amount: "999.00",
      transactionDate: "2026-03-10",
      period: "2026-03",
    });
    await post(`/transactions/${reversed.id}/reverse`, { reason: "Entered twice" });

    await post("/contributions", {
      memberId: removedId,
      amount: "50.00",
      transactionDate: "2026-02-11",
      period: "2026-02",
    });
    await prisma.member.update({
      where: { id: removedId },
      data: { deletedAt: new Date() },
    });

    await post("/fines", {
      memberId: fineId,
      amount: "100.00",
      reason: "Late to meeting",
      transactionDate: "2026-02-12",
    });
    await post("/fines", {
      memberId: unpaidFineId,
      amount: "80.00",
      reason: "Late to meeting",
      transactionDate: "2026-02-12",
    });
    await post("/fines/collect", {
      memberId: fineId,
      amount: "40.00",
      transactionDate: "2026-02-20",
    });
  });

  it("lists contributors with net amount, payment count and last payment date", async () => {
    const data = await summary("contributions");
    const row = data.members.find((m) => m.memberId === payerId);

    expect(data.kind).toBe("contributions");
    expect(row).toBeDefined();
    // The reversed 999.00 contribution must not count, nor offset the 300.00.
    expect(Number(row!.amount)).toBe(300);
    expect(row!.payments).toBe(1);
    expect(row!.lastPaidOn).toBe("2026-02-10");
    expect(row!.memberNumber).toBe(9901);
    expect(row!.removed).toBe(false);
  });

  it("keeps soft-deleted members' payments but flags them", async () => {
    const data = await summary("contributions");
    const row = data.members.find((m) => m.memberId === removedId);
    expect(row).toBeDefined();
    expect(row!.removed).toBe(true);
    expect(Number(row!.amount)).toBe(50);
  });

  it("total equals the sum of the listed members and memberCount matches", async () => {
    const data = await summary("contributions");
    const sum = data.members.reduce((acc, m) => acc + Number(m.amount), 0);
    expect(Number(data.total)).toBeCloseTo(sum, 2);
    expect(data.memberCount).toBe(data.members.length);
  });

  it("orders members by member number", async () => {
    const data = await summary("contributions");
    const numbers = data.members.map((m) => m.memberNumber);
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
  });

  it("fines: counts cash collected, not fines imposed", async () => {
    const data = await summary("fines");
    const collected = data.members.find((m) => m.memberId === fineId);

    expect(data.kind).toBe("fines");
    expect(collected).toBeDefined();
    expect(Number(collected!.amount)).toBe(40);
    expect(collected!.payments).toBe(1);
    expect(collected!.lastPaidOn).toBe("2026-02-20");
  });

  it("fines: a member who was fined but has not paid is not listed", async () => {
    const data = await summary("fines");
    expect(data.members.find((m) => m.memberId === unpaidFineId)).toBeUndefined();
  });

  it("contributors are not mixed into the fines list", async () => {
    const data = await summary("fines");
    expect(data.members.find((m) => m.memberId === payerId)).toBeUndefined();
  });

  it("rejects an unknown collection kind", async () => {
    const res = await request(app)
      .get("/api/v1/accounting/collections/loans")
      .set(auth());
    expect(res.status).toBe(400);
  });

  it("requires authentication", async () => {
    const res = await request(app).get(
      "/api/v1/accounting/collections/contributions",
    );
    expect(res.status).toBe(401);
  });
});
