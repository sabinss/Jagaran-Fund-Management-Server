import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { createApp } from "../../../app.js";
import { prisma } from "../../../common/db/prisma.js";

const app = createApp();
let token: string;
let memberId: string;

const auth = () => ({ Authorization: `Bearer ${token}` });

interface JournalLine {
  accountCode: string;
  memberId: string | null;
  debitAmount: string;
  creditAmount: string;
}
interface JournalTx {
  id: string;
  totalDebit: string;
  totalCredit: string;
  isBalanced: boolean;
  entries: JournalLine[];
}
interface JournalResponse {
  transactions: JournalTx[];
  totals: { totalDebits: string; totalCredits: string };
  total: number;
  totalPages: number;
}

async function journal(query: string): Promise<JournalResponse> {
  const res = await request(app)
    .get(`/api/v1/accounting/journal-entries?${query}`)
    .set(auth());
  expect(res.status).toBe(200);
  return res.body.data as JournalResponse;
}

beforeAll(async () => {
  const loginRes = await request(app)
    .post("/api/v1/auth/login")
    .send({ email: "admin@kosh.local", password: "admin123" });
  token = loginRes.body.data.accessToken;

  const member = await prisma.member.create({
    data: {
      memberNumber: 9960,
      fullName: "JrnlTest_Hari Thapa",
      phone: "9800000060",
      joinDate: new Date("2024-01-01"),
    },
  });
  memberId = member.id;

  const res = await request(app)
    .post("/api/v1/accounting/contributions")
    .set(auth())
    .send({
      memberId,
      amount: "20.00",
      transactionDate: "2026-04-15",
      period: "2026-04",
    });
  expect(res.status).toBe(201);
});

afterAll(async () => {
  const txs = await prisma.transaction.findMany({
    where: { entries: { some: { memberId } } },
    select: { id: true },
  });
  const ids = txs.map((t) => t.id);
  if (ids.length > 0) {
    await prisma.journalEntry.deleteMany({ where: { transactionId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
    await prisma.transaction.deleteMany({ where: { id: { in: ids } } });
  }
  await prisma.member.deleteMany({ where: { fullName: { startsWith: "JrnlTest_" } } });
  await prisma.$disconnect();
});

describe("Journal entries are listed by whole transaction", () => {
  it("every returned transaction balances (Dr = Cr)", async () => {
    const data = await journal("limit=100");
    expect(data.transactions.length).toBeGreaterThan(0);
    for (const tx of data.transactions) {
      expect(tx.isBalanced).toBe(true);
      expect(tx.totalDebit).toBe(tx.totalCredit);
    }
  });

  it("member filter returns the full transaction, not just the member's line", async () => {
    const data = await journal(`memberId=${memberId}`);
    expect(data.transactions.length).toBeGreaterThan(0);
    for (const tx of data.transactions) {
      // A contribution has a cash debit (no member) and a Kosh credit (member).
      // The cash line must still be present even though the filter is by member.
      expect(tx.entries.some((e) => e.accountCode === "1001")).toBe(true);
      expect(tx.entries.some((e) => e.memberId === memberId)).toBe(true);
      expect(tx.isBalanced).toBe(true);
    }
  });

  it("account filter returns the full transaction, not just the matching line", async () => {
    const data = await journal(`memberId=${memberId}&accountCode=3002`);
    expect(data.transactions.length).toBeGreaterThan(0);
    for (const tx of data.transactions) {
      expect(tx.entries.some((e) => e.accountCode === "1001")).toBe(true);
      expect(tx.entries.some((e) => e.accountCode === "3002")).toBe(true);
    }
  });

  it("totals cover whole transactions, so grand Dr equals grand Cr", async () => {
    const data = await journal(`memberId=${memberId}`);
    expect(data.totals.totalDebits).toBe(data.totals.totalCredits);
  });

  it("pagination is by transaction: page size 1 returns one complete transaction", async () => {
    const data = await journal("limit=1&page=1");
    expect(data.transactions).toHaveLength(1);
    const [first] = data.transactions;
    expect(first?.isBalanced).toBe(true);
    expect(first?.entries.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(data.totalPages).toBe(data.total);
  });
});
