import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { createApp } from "../../../app.js";
import { prisma } from "../../../common/db/prisma.js";
import { hashPassword } from "../../auth/infrastructure/password.js";

/**
 * Monthly collection: the sheet the treasurer fills in, and the batch that
 * posts it. Uses far-future periods and "MonthlyTest_" members so it can't
 * collide with real data.
 */
const app = createApp();
const PERIOD = "2031-03";
const NEXT_PERIOD = "2031-04";
const DATE = "2031-03-10";
const PASSWORD = "Test_password_001";
const EMAIL_SUFFIX = "@monthly-collection.test";

let adminToken: string;
let treasurerToken: string;
let memberToken: string;
let borrowerId: string; // has a 50,000 loan at 10%
let plainId: string;
let reversedId: string;
let loanId: string;

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function login(email: string, password: string) {
  const res = await request(app).post("/api/v1/auth/login").send({ email, password });
  return res.body.data.accessToken as string;
}

async function getSheet(token: string, period = PERIOD) {
  return request(app)
    .get(`/api/v1/accounting/collections/monthly/sheet?period=${period}`)
    .set(auth(token));
}

async function postBatch(
  entries: unknown[],
  opts: { period?: string; date?: string } = {},
) {
  return request(app)
    .post("/api/v1/accounting/collections/monthly")
    .set(auth(treasurerToken))
    .send({
      period: opts.period ?? PERIOD,
      transactionDate: opts.date ?? DATE,
      entries,
    });
}

async function sheetRow(id: string, period = PERIOD) {
  const res = await getSheet(treasurerToken, period);
  expect(res.status).toBe(200);
  const row = (res.body.data.members as Array<{ id: string }>).find((m) => m.id === id);
  expect(row, "member should be on the sheet").toBeDefined();
  return row as {
    id: string;
    deposit: string | null;
    contribution: string | null;
    outstandingFines: string;
    loans: Array<{
      id: string;
      outstandingBalance: string;
      interestRate: string;
      expectedInterest: string;
      interestRecordedThisPeriod: boolean;
    }>;
  };
}

beforeAll(async () => {
  const passwordHash = await hashPassword(PASSWORD);
  const makeUser = (name: string, roleName: string) =>
    prisma.user.create({
      data: {
        name,
        email: `${name.toLowerCase().replaceAll(" ", ".")}${EMAIL_SUFFIX}`,
        status: "ACTIVE",
        passwordHash,
        userRoles: { create: { role: { connect: { name: roleName } } } },
      },
    });
  const treasurer = await makeUser("Test Treasurer 001", "treasurer");
  const member = await makeUser("Test Member 001", "member");

  adminToken = await login("admin@kosh.local", "admin123");
  treasurerToken = await login(treasurer.email, PASSWORD);
  memberToken = await login(member.email, PASSWORD);

  const mk = (memberNumber: number, name: string) =>
    prisma.member.create({
      data: {
        memberNumber,
        fullName: `MonthlyTest_${name}`,
        joinDate: new Date("2030-01-01"),
      },
    });
  borrowerId = (await mk(9911, "Borrower 001")).id;
  plainId = (await mk(9912, "Plain 002")).id;
  reversedId = (await mk(9913, "Reversed 003")).id;

  const loan = await prisma.loan.create({
    data: {
      memberId: borrowerId,
      principalAmount: 50000,
      interestRate: 10,
      status: "APPROVED",
      purpose: "Test loan",
    },
  });
  loanId = loan.id;

  // Disburse on a date well before the test period.
  const disburse = await request(app)
    .post("/api/v1/accounting/loans/disburse")
    .set(auth(adminToken))
    .send({ loanId, transactionDate: "2031-01-05" });
  expect(disburse.status).toBe(201);
});

afterAll(async () => {
  const txns = await prisma.transaction.findMany({
    where: { description: { contains: "MonthlyTest_" } },
    select: { id: true },
  });
  const ids = txns.map((t) => t.id);
  if (ids.length > 0) {
    await prisma.journalEntry.deleteMany({ where: { transactionId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
    // Reversals point at their original; delete them first.
    await prisma.transaction.deleteMany({
      where: { id: { in: ids }, reversalOfId: { not: null } },
    });
    await prisma.transaction.deleteMany({ where: { id: { in: ids } } });
  }
  // Remark audit rows have no foreign key, so they are removed explicitly.
  // Deleting the members cascades to the remarks themselves.
  const remarkRows = await prisma.collectionRemark.findMany({
    where: { member: { fullName: { startsWith: "MonthlyTest_" } } },
    select: { id: true },
  });
  await prisma.auditLog.deleteMany({
    where: { entityType: "collection_remark", entityId: { in: remarkRows.map((r) => r.id) } },
  });
  await prisma.loan.deleteMany({
    where: { member: { fullName: { startsWith: "MonthlyTest_" } } },
  });
  await prisma.member.deleteMany({ where: { fullName: { startsWith: "MonthlyTest_" } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: EMAIL_SUFFIX } } });
  await prisma.$disconnect();
});

describe("Monthly sheet: access and input", () => {
  it("rejects unauthenticated requests", async () => {
    const res = await request(app).get(
      `/api/v1/accounting/collections/monthly/sheet?period=${PERIOD}`,
    );
    expect(res.status).toBe(401);
  });

  it("forbids a member (no collections:record)", async () => {
    const res = await getSheet(memberToken);
    expect(res.status).toBe(403);
  });

  it("lets the treasurer load the sheet", async () => {
    const res = await getSheet(treasurerToken);
    expect(res.status).toBe(200);
    expect(res.body.data.period).toBe(PERIOD);
  });

  it("rejects a missing or malformed period", async () => {
    const missing = await request(app)
      .get("/api/v1/accounting/collections/monthly/sheet")
      .set(auth(treasurerToken));
    expect(missing.status).toBe(400);

    const bad = await getSheet(treasurerToken, "2031-3");
    expect(bad.status).toBe(400);
  });
});

describe("Monthly sheet: contents", () => {
  it("lists active members with nothing posted yet", async () => {
    const row = await sheetRow(plainId);
    expect(row.deposit).toBeNull();
    expect(row.contribution).toBeNull();
    expect(row.outstandingFines).toBe("0");
    expect(row.loans).toEqual([]);
  });

  it("shows a borrower's loan with the interest due (balance × rate ÷ 12)", async () => {
    const row = await sheetRow(borrowerId);
    expect(row.loans).toHaveLength(1);
    const loan = row.loans[0]!;
    expect(loan.id).toBe(loanId);
    expect(loan.outstandingBalance).toBe("50000");
    expect(loan.interestRate).toBe("10");
    expect(loan.expectedInterest).toBe("416.67");
    expect(loan.interestRecordedThisPeriod).toBe(false);
  });

  it("leaves out members who are not active", async () => {
    await prisma.member.update({ where: { id: reversedId }, data: { status: "INACTIVE" } });
    const res = await getSheet(treasurerToken);
    const ids = (res.body.data.members as Array<{ id: string }>).map((m) => m.id);
    expect(ids).not.toContain(reversedId);
    await prisma.member.update({ where: { id: reversedId }, data: { status: "ACTIVE" } });
  });
});

describe("Monthly batch", () => {
  it("posts deposits, contributions, a fine and a loan repayment", async () => {
    const res = await postBatch([
      {
        memberId: borrowerId,
        deposit: "500.00",
        kosh: "20.00",
        loanRepayment: { loanId, principalAmount: "5000.00", interestAmount: "416.67" },
      },
      {
        memberId: plainId,
        deposit: "500.00",
        kosh: "20.00",
        fine: { amount: "50.00", reason: "Absent without notice" },
      },
    ]);

    expect(res.status).toBe(201);
    expect(res.body.data.errors).toEqual([]);
    // borrower: deposit + kosh + repayment; plain: deposit + kosh + fine + fine collection
    expect(res.body.data.totalTransactions).toBe(7);
  });

  it("reflects what was posted on the sheet", async () => {
    const borrower = await sheetRow(borrowerId);
    expect(borrower.deposit).toBe("POSTED");
    expect(borrower.contribution).toBe("POSTED");
    expect(borrower.loans[0]!.outstandingBalance).toBe("45000");
    expect(borrower.loans[0]!.expectedInterest).toBe("375.00");
    expect(borrower.loans[0]!.interestRecordedThisPeriod).toBe(true);

    const plain = await sheetRow(plainId);
    expect(plain.deposit).toBe("POSTED");
    // A fine posted and collected in the same batch leaves nothing owing.
    expect(plain.outstandingFines).toBe("0");
  });

  it("does not show this period's payments in another period", async () => {
    const borrower = await sheetRow(borrowerId, NEXT_PERIOD);
    expect(borrower.deposit).toBeNull();
    expect(borrower.contribution).toBeNull();
    expect(borrower.loans[0]!.interestRecordedThisPeriod).toBe(false);
    expect(borrower.loans[0]!.outstandingBalance).toBe("45000");
  });

  it("reports duplicates per member and still posts the rest", async () => {
    const res = await postBatch([
      { memberId: borrowerId, deposit: "500.00" }, // already posted for this period
      { memberId: reversedId, deposit: "500.00" }, // new
    ]);

    expect(res.status).toBe(201);
    const errors = res.body.data.errors as Array<{ memberId: string; type: string; message: string }>;
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ memberId: borrowerId, type: "deposit" });
    expect(errors[0]!.message).toMatch(/already exists/i);

    const posted = (res.body.data.members as Array<{ memberId: string; transactions: string[] }>).find(
      (m) => m.memberId === reversedId,
    );
    expect(posted?.transactions).toHaveLength(1);
  });

  it("refuses a principal payment larger than the balance, without posting it", async () => {
    const res = await postBatch(
      [{ memberId: borrowerId, loanRepayment: { loanId, principalAmount: "99999.00", interestAmount: "0" } }],
      { date: "2031-03-20" },
    );
    expect(res.status).toBe(201);
    const errors = res.body.data.errors as Array<{ type: string; message: string }>;
    expect(errors[0]).toMatchObject({ type: "loan_repayment" });
    expect(errors[0]!.message).toMatch(/exceeds outstanding/i);

    const borrower = await sheetRow(borrowerId);
    expect(borrower.loans[0]!.outstandingBalance).toBe("45000");
  });

  it("records an interest-only payment without touching the principal", async () => {
    const res = await postBatch(
      [{ memberId: borrowerId, interestPayment: { loanId, amount: "375.00" } }],
      { date: "2031-03-25" },
    );
    expect(res.status).toBe(201);
    expect(res.body.data.errors).toEqual([]);
    expect(res.body.data.totalTransactions).toBe(1);

    const borrower = await sheetRow(borrowerId);
    expect(borrower.loans[0]!.outstandingBalance).toBe("45000");
  });

  it("marks a reversed deposit as reversed, and it cannot be recorded again", async () => {
    const list = await request(app)
      .get(`/api/v1/accounting/transactions?referenceType=deposit&startDate=${DATE}&endDate=${DATE}&limit=100`)
      .set(auth(adminToken));
    const txn = (list.body.data as Array<{ id: string; referenceId: string }>).find(
      (t) => t.referenceId === reversedId,
    );
    expect(txn).toBeDefined();

    const reverse = await request(app)
      .post(`/api/v1/accounting/transactions/${txn!.id}/reverse`)
      .set(auth(adminToken))
      .send({ reason: "Test reversal" });
    expect(reverse.status).toBe(201);

    const row = await sheetRow(reversedId);
    expect(row.deposit).toBe("REVERSED");

    const again = await postBatch([{ memberId: reversedId, deposit: "500.00" }]);
    expect(again.body.data.errors).toHaveLength(1);
    expect(again.body.data.errors[0].message).toMatch(/already exists/i);
  });

  it("rejects an empty batch", async () => {
    const res = await postBatch([]);
    expect(res.status).toBe(400);
  });

  it("forbids a member from posting a batch", async () => {
    const res = await request(app)
      .post("/api/v1/accounting/collections/monthly")
      .set(auth(memberToken))
      .send({ period: PERIOD, transactionDate: DATE, entries: [{ memberId: plainId, deposit: "500.00" }] });
    expect(res.status).toBe(403);
  });
});

describe("Monthly remarks", () => {
  // Remarks use NEXT_PERIOD so they can't interfere with the batch tests above.
  const NOTE_PATH = "/api/v1/accounting/collections/monthly/remarks";

  async function saveRemark(body: Record<string, unknown>, token = treasurerToken) {
    return request(app).put(NOTE_PATH).set(auth(token)).send(body);
  }

  async function remarkOnSheet(id: string, period = NEXT_PERIOD): Promise<string> {
    const res = await getSheet(treasurerToken, period);
    const row = (res.body.data.members as Array<{ id: string; remarks: string }>).find(
      (m) => m.id === id,
    );
    expect(row, "member should be on the sheet").toBeDefined();
    return row!.remarks;
  }

  it("saves a note (trimmed) that shows on the sheet", async () => {
    const res = await saveRemark({
      memberId: plainId,
      period: NEXT_PERIOD,
      remarks: "  Will pay next week  ",
    });
    expect(res.status).toBe(200);
    expect(res.body.data.remarks).toBe("Will pay next week");
    expect(await remarkOnSheet(plainId)).toBe("Will pay next week");
  });

  it("keeps notes separate per month", async () => {
    expect(await remarkOnSheet(plainId, PERIOD)).toBe("");
  });

  it("overwrites an existing note", async () => {
    await saveRemark({ memberId: plainId, period: NEXT_PERIOD, remarks: "Paid in cash" });
    expect(await remarkOnSheet(plainId)).toBe("Paid in cash");
  });

  it("clears the note when saved empty, and records the delete", async () => {
    await saveRemark({ memberId: plainId, period: NEXT_PERIOD, remarks: "To be cleared" });
    const before = await prisma.collectionRemark.findFirst({
      where: { memberId: plainId, period: NEXT_PERIOD },
    });
    expect(before).not.toBeNull();

    const res = await saveRemark({ memberId: plainId, period: NEXT_PERIOD, remarks: "   " });
    expect(res.status).toBe(200);
    expect(await remarkOnSheet(plainId)).toBe("");

    const after = await prisma.collectionRemark.findFirst({
      where: { memberId: plainId, period: NEXT_PERIOD },
    });
    expect(after).toBeNull();

    const deleteLog = await prisma.auditLog.findFirst({
      where: { entityType: "collection_remark", entityId: before!.id, action: "DELETE" },
    });
    expect(deleteLog).not.toBeNull();
  });

  it("rejects a note longer than 500 characters", async () => {
    const res = await saveRemark({
      memberId: plainId,
      period: NEXT_PERIOD,
      remarks: "x".repeat(501),
    });
    expect(res.status).toBe(400);
  });

  it("rejects an unknown member", async () => {
    const res = await saveRemark({
      memberId: "00000000-0000-4000-8000-000000000000",
      period: NEXT_PERIOD,
      remarks: "Nobody here",
    });
    expect(res.status).toBe(404);
  });

  it("rejects a malformed period or member id", async () => {
    const badPeriod = await saveRemark({ memberId: plainId, period: "2031-4", remarks: "x" });
    expect(badPeriod.status).toBe(400);
    const badId = await saveRemark({ memberId: "not-a-uuid", period: NEXT_PERIOD, remarks: "x" });
    expect(badId.status).toBe(400);
  });

  it("forbids a member from saving notes", async () => {
    const res = await saveRemark(
      { memberId: plainId, period: NEXT_PERIOD, remarks: "Sneaky" },
      memberToken,
    );
    expect(res.status).toBe(403);
  });

  it("audits each change without storing the note text in the log", async () => {
    await saveRemark({ memberId: plainId, period: NEXT_PERIOD, remarks: "Private detail" });
    const row = await prisma.collectionRemark.findFirst({
      where: { memberId: plainId, period: NEXT_PERIOD },
    });
    expect(row).not.toBeNull();

    const logs = await prisma.auditLog.findMany({
      where: { entityType: "collection_remark", entityId: row!.id },
    });
    expect(logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(logs)).not.toContain("Private detail");
  });
});

