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
