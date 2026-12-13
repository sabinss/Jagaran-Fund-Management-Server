import { describe, expect, it } from "vitest";
import { ACCOUNTS } from "../../accounting/domain/accounts.js";
import { receivingAccountFor } from "../application/meeting.service.js";
import { collectionsSchema } from "../presentation/meeting.schemas.js";

describe("receivingAccountFor", () => {
  it("sends cash payments to Cash in Hand", () => {
    expect(receivingAccountFor("CASH")).toBe(ACCOUNTS.CASH_IN_HAND);
  });

  it("sends online payments to the Bank Account", () => {
    expect(receivingAccountFor("ONLINE")).toBe(ACCOUNTS.BANK_ACCOUNT);
  });
});

describe("collectionsSchema paymentMethod", () => {
  const memberId = "00000000-0000-4000-8000-000000000001";

  it("defaults to CASH when omitted", () => {
    const parsed = collectionsSchema.parse({ entries: [{ memberId, deposit: 500, kosh: 20 }] });
    expect(parsed.entries[0]!.paymentMethod).toBe("CASH");
  });

  it("accepts ONLINE", () => {
    const parsed = collectionsSchema.parse({
      entries: [{ memberId, paymentMethod: "ONLINE", deposit: 500, kosh: 20 }],
    });
    expect(parsed.entries[0]!.paymentMethod).toBe("ONLINE");
  });

  it("rejects unknown methods", () => {
    const result = collectionsSchema.safeParse({
      entries: [{ memberId, paymentMethod: "CHEQUE", deposit: 500, kosh: 20 }],
    });
    expect(result.success).toBe(false);
  });
});
