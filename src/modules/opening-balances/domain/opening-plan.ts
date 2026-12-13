import { z } from "zod";
import { ACCOUNTS } from "../../accounting/domain/accounts.js";
import { generateMemberCode } from "../../members/domain/member-code.js";

/**
 * Turns the opening-balance input file into a checked, balanced plan.
 * Pure: no database access. The importer writes the plan; this only validates it.
 *
 * All money is handled in paisa (integers) so rounding can never unbalance the journal.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const money = z.number().nonnegative("Amount cannot be negative");

export const openingDataSchema = z.object({
  dataset: z.enum(["SAMPLE", "REAL"]),
  openingDate: isoDate,
  transaction: z.object({
    ref: z.string().min(1),
    description: z.string().min(1).max(500),
    idempotencyKey: z.string().min(1).max(255),
  }),
  position: z.object({
    cashInHand: money,
    bankAccount: money,
    groupFund: money,
  }),
  members: z
    .array(
      z.object({
        ref: z.string().min(1),
        memberNumber: z.number().int().positive(),
        fullName: z.string().trim().min(1).max(100),
        joinDate: isoDate,
        phone: z.string().max(20).nullable(),
        address: z.string().max(255).nullable(),
        monthlySavings: money,
        openingSavings: money,
        monthlyKosh: money.default(0),
        openingKosh: money.default(0),
      }),
    )
    .min(1, "At least one member is required"),
  loans: z.array(
    z.object({
      ref: z.string().min(1),
      memberRef: z.string().min(1),
      originalAmount: money,
      repaidBeforeMigration: money,
      outstandingPrincipal: money,
      monthlyInterestRate: z.number().nonnegative().max(100),
      disbursementDate: isoDate.nullable(),
      purpose: z.string().max(255),
    }),
  ),
});

export type OpeningData = z.infer<typeof openingDataSchema>;

export class OpeningDataError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Opening balance data has ${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
    this.name = "OpeningDataError";
  }
}

export interface PlannedMember {
  ref: string;
  memberNumber: number;
  memberCode: string;
  fullName: string;
  joinDate: string;
  phone: string | null;
  address: string | null;
  monthlySavings: string;
  openingSavings: string;
  monthlyKosh: string;
  openingKosh: string;
}

export interface PlannedLoan {
  ref: string;
  memberRef: string;
  originalAmount: string;
  repaidBeforeMigration: string;
  outstandingPrincipal: string;
  monthlyInterestRate: string;
  disbursementDate: string | null;
  purpose: string;
}

export interface PlannedJournalLine {
  ref: string;
  accountCode: string;
  accountName: string;
  memberRef: string | null;
  loanRef: string | null;
  debit: string;
  credit: string;
}

export interface OpeningPlan {
  dataset: "SAMPLE" | "REAL";
  openingDate: string;
  transaction: { ref: string; description: string; idempotencyKey: string };
  members: PlannedMember[];
  loans: PlannedLoan[];
  journal: PlannedJournalLine[];
  totals: { debit: string; credit: string };
  dashboard: {
    totalMembers: number;
    membersWithLoans: number;
    totalSavings: string;
    totalKosh: string;
    outstandingLoans: string;
    cashAvailable: string;
    groupFund: string;
    totalAssets: string;
  };
}

/** "1234.5" -> 123450 paisa. Accepts numbers from JSON. */
export function toPaisa(value: number): number {
  return Math.round(value * 100);
}

/** 123450 paisa -> "1234.50" (the format Prisma Decimal(15,2) accepts). */
export function fromPaisa(paisa: number): string {
  const sign = paisa < 0 ? "-" : "";
  const abs = Math.abs(paisa);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

function formatRs(paisa: number): string {
  return `Rs. ${fromPaisa(paisa)}`;
}

export function buildOpeningPlan(input: unknown): OpeningPlan {
  const parsed = openingDataSchema.safeParse(input);
  if (!parsed.success) {
    throw new OpeningDataError(
      parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    );
  }
  const data = parsed.data;
  const problems: string[] = [];

  // ── Members ───────────────────────────────────────────────────────
  const memberRefs = new Set<string>();
  const memberNumbers = new Set<number>();
  const memberCodes = new Set<string>();
  const members: PlannedMember[] = [];

  for (const m of data.members) {
    if (memberRefs.has(m.ref)) problems.push(`Member ref ${m.ref} is used twice`);
    if (memberNumbers.has(m.memberNumber)) {
      problems.push(`Member number ${m.memberNumber} is used twice`);
    }
    memberRefs.add(m.ref);
    memberNumbers.add(m.memberNumber);

    const memberCode = generateMemberCode(m.fullName, m.memberNumber);
    if (memberCodes.has(memberCode)) problems.push(`Member code ${memberCode} is not unique`);
    memberCodes.add(memberCode);

    if (m.joinDate > data.openingDate) {
      problems.push(`${m.ref} ${m.fullName}: join date ${m.joinDate} is after the opening date`);
    }

    members.push({
      ref: m.ref,
      memberNumber: m.memberNumber,
      memberCode,
      fullName: m.fullName,
      joinDate: m.joinDate,
      phone: m.phone,
      address: m.address,
      monthlySavings: fromPaisa(toPaisa(m.monthlySavings)),
      openingSavings: fromPaisa(toPaisa(m.openingSavings)),
      monthlyKosh: fromPaisa(toPaisa(m.monthlyKosh)),
      openingKosh: fromPaisa(toPaisa(m.openingKosh)),
    });
  }

  // ── Loans ─────────────────────────────────────────────────────────
  const loanRefs = new Set<string>();
  const loans: PlannedLoan[] = [];

  for (const l of data.loans) {
    if (loanRefs.has(l.ref)) problems.push(`Loan ref ${l.ref} is used twice`);
    loanRefs.add(l.ref);

    if (!memberRefs.has(l.memberRef)) {
      problems.push(`Loan ${l.ref} belongs to ${l.memberRef}, which is not in the members list`);
    }

    const original = toPaisa(l.originalAmount);
    const repaid = toPaisa(l.repaidBeforeMigration);
    const outstanding = toPaisa(l.outstandingPrincipal);

    if (original - repaid !== outstanding) {
      problems.push(
        `Loan ${l.ref}: original ${formatRs(original)} minus repaid ${formatRs(repaid)} ` +
          `is ${formatRs(original - repaid)}, but outstanding is ${formatRs(outstanding)}`,
      );
    }
    if (outstanding <= 0) {
      problems.push(`Loan ${l.ref}: outstanding must be above zero. Leave out loans that are fully repaid.`);
    }

    loans.push({
      ref: l.ref,
      memberRef: l.memberRef,
      originalAmount: fromPaisa(original),
      repaidBeforeMigration: fromPaisa(repaid),
      outstandingPrincipal: fromPaisa(outstanding),
      monthlyInterestRate: String(l.monthlyInterestRate),
      disbursementDate: l.disbursementDate,
      purpose: l.purpose,
    });
  }

  // ── Balance check (paisa, so it is exact) ─────────────────────────
  const cash = toPaisa(data.position.cashInHand);
  const bank = toPaisa(data.position.bankAccount);
  const fund = toPaisa(data.position.groupFund);
  const savingsTotal = data.members.reduce((s, m) => s + toPaisa(m.openingSavings), 0);
  const koshTotal = data.members.reduce((s, m) => s + toPaisa(m.openingKosh), 0);
  const loanTotal = loans.reduce((s, l) => s + toPaisa(Number(l.outstandingPrincipal)), 0);

  const assets = cash + bank + loanTotal;
  const liabilitiesAndEquity = savingsTotal + koshTotal + fund;
  if (assets !== liabilitiesAndEquity) {
    problems.push(
      `Does not balance: assets ${formatRs(assets)} vs member savings + kosh + group fund ` +
        `${formatRs(liabilitiesAndEquity)} (difference ${formatRs(assets - liabilitiesAndEquity)})`,
    );
  }

  if (problems.length > 0) throw new OpeningDataError(problems);

  // ── Journal (one transaction, every line tied to a ref for traceability) ──
  const journal: PlannedJournalLine[] = [];
  let n = 0;
  const line = (
    accountCode: string,
    accountName: string,
    amounts: { debit?: number; credit?: number },
    memberRef: string | null,
    loanRef: string | null,
  ) => {
    n += 1;
    journal.push({
      ref: `J${String(n).padStart(3, "0")}`,
      accountCode,
      accountName,
      memberRef,
      loanRef,
      debit: fromPaisa(amounts.debit ?? 0),
      credit: fromPaisa(amounts.credit ?? 0),
    });
  };

  if (cash > 0) line(ACCOUNTS.CASH_IN_HAND, "Cash in Hand", { debit: cash }, null, null);
  if (bank > 0) line(ACCOUNTS.BANK_ACCOUNT, "Bank Account", { debit: bank }, null, null);
  for (const l of loans) {
    line(ACCOUNTS.LOAN_RECEIVABLES, "Loan Receivables", { debit: toPaisa(Number(l.outstandingPrincipal)) }, l.memberRef, l.ref);
  }
  for (const m of data.members) {
    const savings = toPaisa(m.openingSavings);
    if (savings > 0) {
      line(ACCOUNTS.MEMBER_DEPOSITS, "Member Deposits", { credit: savings }, m.ref, null);
    }
  }
  for (const m of data.members) {
    const kosh = toPaisa(m.openingKosh);
    if (kosh > 0) {
      line(ACCOUNTS.CONTRIBUTION_INCOME, "Contribution Income", { credit: kosh }, m.ref, null);
    }
  }
  if (fund > 0) line(ACCOUNTS.GROUP_FUND, "Group Fund", { credit: fund }, null, null);

  const debitTotal = journal.reduce((s, j) => s + toPaisa(Number(j.debit)), 0);
  const creditTotal = journal.reduce((s, j) => s + toPaisa(Number(j.credit)), 0);
  if (debitTotal !== creditTotal) {
    // Unreachable if the balance check above passed. Kept as a tripwire.
    throw new OpeningDataError([`Journal does not balance: debit ${debitTotal} vs credit ${creditTotal}`]);
  }

  const membersWithLoans = new Set(loans.map((l) => l.memberRef)).size;

  return {
    dataset: data.dataset,
    openingDate: data.openingDate,
    transaction: {
      ref: data.transaction.ref,
      description: data.transaction.description,
      idempotencyKey: data.transaction.idempotencyKey,
    },
    members,
    loans,
    journal,
    totals: { debit: fromPaisa(debitTotal), credit: fromPaisa(creditTotal) },
    dashboard: {
      totalMembers: members.length,
      membersWithLoans,
      totalSavings: fromPaisa(savingsTotal),
      totalKosh: fromPaisa(koshTotal),
      outstandingLoans: fromPaisa(loanTotal),
      cashAvailable: fromPaisa(cash + bank),
      groupFund: fromPaisa(fund),
      totalAssets: fromPaisa(assets),
    },
  };
}
