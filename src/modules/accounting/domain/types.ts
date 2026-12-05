import type { Decimal } from "@prisma/client/runtime/library";

export interface JournalEntryInput {
  accountCode: string;
  debitAmount: string;
  creditAmount: string;
  memberId?: string;
  loanId?: string;
}

export interface PostTransactionInput {
  transactionDate: string;
  description: string;
  referenceType?: string;
  referenceId?: string;
  idempotencyKey: string;
  createdBy: string;
  entries: JournalEntryInput[];
}

export interface TransactionWithEntries {
  id: string;
  transactionDate: Date;
  description: string;
  referenceType: string | null;
  referenceId: string | null;
  status: string;
  reversalOfId: string | null;
  idempotencyKey: string;
  createdBy: string;
  createdAt: Date;
  entries: Array<{
    id: string;
    accountId: string;
    debitAmount: Decimal;
    creditAmount: Decimal;
    memberId: string | null;
    loanId: string | null;
    account: { code: string; name: string; type: string };
  }>;
}

export interface AccountBalance {
  accountCode: string;
  accountName: string;
  accountType: string;
  balance: string;
}

export interface MemberLedgerEntry {
  transactionId: string;
  transactionDate: Date;
  description: string;
  debitAmount: Decimal;
  creditAmount: Decimal;
  accountCode: string;
  accountName: string;
}

/** Which money-in stream the dashboard is asking about. */
export type CollectionKind = "contributions" | "fines";

export interface CollectionMemberRow {
  memberId: string;
  memberNumber: number;
  fullName: string;
  /** True when the member has been soft-deleted but still has payments on the ledger. */
  removed: boolean;
  /** Net amount paid, as a decimal string. */
  amount: string;
  /** Number of live (non-reversed) payments. */
  payments: number;
  /** YYYY-MM-DD of the most recent live payment. */
  lastPaidOn: string | null;
}

export interface CollectionSummary {
  kind: CollectionKind;
  /** Sum of every member's amount, as a decimal string. */
  total: string;
  memberCount: number;
  members: CollectionMemberRow[];
}

/** Raw repository output for the monthly collection sheet. */
export interface CollectionPreparation {
  members: Array<{ id: string; memberNumber: number; fullName: string }>;
  loans: Array<{
    loanId: string;
    memberId: string;
    principalAmount: string;
    /** Annual rate in percent, e.g. "10" for 10%. */
    interestRate: string;
    outstandingBalance: string;
  }>;
  fineBalances: Array<{ memberId: string; outstandingFines: string }>;
  periodPayments: Array<{
    memberId: string;
    kind: "deposit" | "contribution";
    status: "POSTED" | "REVERSED";
  }>;
  loanIdsWithInterest: string[];
}

export type PeriodPaymentStatus = "POSTED" | "REVERSED";

export interface MonthlySheetLoan {
  id: string;
  principalAmount: string;
  /** Annual rate in percent. */
  interestRate: string;
  /** Principal still owed. */
  outstandingBalance: string;
  /** outstanding × rate ÷ 12, rounded to 2 places. */
  expectedInterest: string;
  /** True when interest for this loan is already on the ledger for the period. */
  interestRecordedThisPeriod: boolean;
}

export interface MonthlySheetMember {
  id: string;
  memberNumber: number;
  fullName: string;
  /** Null when nothing has been posted for the period. */
  deposit: PeriodPaymentStatus | null;
  contribution: PeriodPaymentStatus | null;
  outstandingFines: string;
  loans: MonthlySheetLoan[];
}

export interface MonthlySheet {
  period: string;
  members: MonthlySheetMember[];
}
