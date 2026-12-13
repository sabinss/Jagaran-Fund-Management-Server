import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { OpeningDataError, buildOpeningPlan, fromPaisa, toPaisa } from "../domain/opening-plan.js";

const sampleFile = new URL("../../../../prisma/seed-data/opening-balances.json", import.meta.url);
const sample = () => JSON.parse(readFileSync(sampleFile, "utf8"));

describe("opening balance sample (Stage 1)", () => {
  it("builds a balanced plan with the expected totals", () => {
    const plan = buildOpeningPlan(sample());
    expect(plan.totals).toEqual({ debit: "24000.00", credit: "24000.00" });
    expect(plan.openingDate).toBe("2026-12-01");
    expect(plan.transaction.idempotencyKey).toBe("KOSH-OPENING-2026-12-01");
  });

  it("produces the nine journal lines including per-member kosh", () => {
    const plan = buildOpeningPlan(sample());
    expect(
      plan.journal.map((j) => ({
        ref: j.ref,
        code: j.accountCode,
        member: j.memberRef,
        loan: j.loanRef,
        debit: j.debit,
        credit: j.credit,
      })),
    ).toEqual([
      { ref: "J001", code: "1001", member: null, loan: null, debit: "20000.00", credit: "0.00" },
      { ref: "J002", code: "1100", member: "M001", loan: "L001", debit: "4000.00", credit: "0.00" },
      { ref: "J003", code: "2001", member: "M001", loan: null, debit: "0.00", credit: "6000.00" },
      { ref: "J004", code: "2001", member: "M002", loan: null, debit: "0.00", credit: "6000.00" },
      { ref: "J005", code: "2001", member: "M003", loan: null, debit: "0.00", credit: "6000.00" },
      { ref: "J006", code: "3002", member: "M001", loan: null, debit: "0.00", credit: "240.00" },
      { ref: "J007", code: "3002", member: "M002", loan: null, debit: "0.00", credit: "240.00" },
      { ref: "J008", code: "3002", member: "M003", loan: null, debit: "0.00", credit: "240.00" },
      { ref: "J009", code: "5001", member: null, loan: null, debit: "0.00", credit: "5280.00" },
    ]);
  });

  it("uses Kosh's account codes, not the sample codes in the spec", () => {
    const plan = buildOpeningPlan(sample());
    const codes = new Set(plan.journal.map((j) => j.accountCode));
    expect([...codes].sort()).toEqual(["1001", "1100", "2001", "3002", "5001"]);
  });

  it("generates member codes from name and member number", () => {
    const plan = buildOpeningPlan(sample());
    expect(plan.members.map((m) => m.memberCode)).toEqual([
      "SAB-SHR-001",
      "BIJ-SHR-002",
      "RAM-THA-003",
    ]);
  });

  it("matches the dashboard figures in the spec", () => {
    const { dashboard } = buildOpeningPlan(sample());
    expect(dashboard).toEqual({
      totalMembers: 3,
      membersWithLoans: 1,
      totalSavings: "18000.00",
      totalKosh: "720.00",
      outstandingLoans: "4000.00",
      cashAvailable: "20000.00",
      groupFund: "5280.00",
      totalAssets: "24000.00",
    });
  });
});

describe("opening balance validation", () => {
  it("rejects an unbalanced position and reports the difference", () => {
    const data = sample();
    data.position.groupFund = 4280;
    expect(() => buildOpeningPlan(data)).toThrow(OpeningDataError);
    try {
      buildOpeningPlan(data);
    } catch (err) {
      expect((err as OpeningDataError).problems[0]).toContain("difference Rs. 1000.00");
    }
  });

  it("rejects a loan whose numbers do not add up", () => {
    const data = sample();
    data.loans[0].outstandingPrincipal = 3000;
    try {
      buildOpeningPlan(data);
      throw new Error("expected failure");
    } catch (err) {
      expect(err).toBeInstanceOf(OpeningDataError);
      expect((err as OpeningDataError).problems.join(" ")).toContain("outstanding is Rs. 3000.00");
    }
  });

  it("rejects a loan that points at an unknown member", () => {
    const data = sample();
    data.loans[0].memberRef = "M999";
    expect(() => buildOpeningPlan(data)).toThrow(/not in the members list/);
  });

  it("rejects duplicate member numbers", () => {
    const data = sample();
    data.members[1].memberNumber = 1;
    expect(() => buildOpeningPlan(data)).toThrow(/Member number 1 is used twice/);
  });

  it("rejects a member who joined after the opening date", () => {
    const data = sample();
    data.members[0].joinDate = "2027-01-01";
    expect(() => buildOpeningPlan(data)).toThrow(/after the opening date/);
  });

  it("rejects fully repaid loans, which should not be migrated", () => {
    const data = sample();
    data.loans[0].repaidBeforeMigration = 10000;
    data.loans[0].outstandingPrincipal = 0;
    expect(() => buildOpeningPlan(data)).toThrow(/must be above zero/);
  });

  it("rejects a malformed date", () => {
    const data = sample();
    data.openingDate = "01/12/2026";
    expect(() => buildOpeningPlan(data)).toThrow(/YYYY-MM-DD/);
  });

  it("rejects negative amounts", () => {
    const data = sample();
    data.members[0].openingSavings = -1;
    expect(() => buildOpeningPlan(data)).toThrow(/cannot be negative/);
  });
});

describe("paisa helpers", () => {
  it("round-trips without floating-point drift", () => {
    expect(toPaisa(0.1 + 0.2)).toBe(30);
    expect(fromPaisa(toPaisa(1234.5))).toBe("1234.50");
    expect(fromPaisa(7)).toBe("0.07");
  });
});
