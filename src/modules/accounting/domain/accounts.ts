import type { AccountType } from "@prisma/client";

export interface AccountDefinition {
  code: string;
  name: string;
  type: AccountType;
}

export const ACCOUNTS = {
  CASH_IN_HAND: "1001",
  BANK_ACCOUNT: "1002",
  LOAN_RECEIVABLES: "1100",
  FINE_RECEIVABLES: "1200",
  MEMBER_DEPOSITS: "2001",
  INTEREST_INCOME: "3001",
  CONTRIBUTION_INCOME: "3002",
  FINE_INCOME: "3003",
  FORM_CHARGE_INCOME: "3004",
  LOAN_RENEWAL_INCOME: "3005",
  BANK_INTEREST_INCOME: "3006",
  STATIONERY_EXPENSE: "4001",
  MEETING_EXPENSE: "4002",
  MISCELLANEOUS_EXPENSE: "4099",
  GROUP_FUND: "5001",
} as const;

export type AccountCode = (typeof ACCOUNTS)[keyof typeof ACCOUNTS];

export const CHART_OF_ACCOUNTS: AccountDefinition[] = [
  { code: ACCOUNTS.CASH_IN_HAND, name: "Cash in Hand", type: "ASSET" },
  { code: ACCOUNTS.BANK_ACCOUNT, name: "Bank Account", type: "ASSET" },
  { code: ACCOUNTS.LOAN_RECEIVABLES, name: "Loan Receivables", type: "ASSET" },
  { code: ACCOUNTS.FINE_RECEIVABLES, name: "Fine Receivables", type: "ASSET" },
  { code: ACCOUNTS.MEMBER_DEPOSITS, name: "Member Deposits", type: "LIABILITY" },
  { code: ACCOUNTS.INTEREST_INCOME, name: "Interest Income", type: "INCOME" },
  { code: ACCOUNTS.CONTRIBUTION_INCOME, name: "Contribution Income", type: "INCOME" },
  { code: ACCOUNTS.FINE_INCOME, name: "Fine Income", type: "INCOME" },
  { code: ACCOUNTS.FORM_CHARGE_INCOME, name: "Form Charge Income", type: "INCOME" },
  { code: ACCOUNTS.LOAN_RENEWAL_INCOME, name: "Loan Renewal Income", type: "INCOME" },
  { code: ACCOUNTS.BANK_INTEREST_INCOME, name: "Bank Interest Income", type: "INCOME" },
  { code: ACCOUNTS.STATIONERY_EXPENSE, name: "Stationery Expense", type: "EXPENSE" },
  { code: ACCOUNTS.MEETING_EXPENSE, name: "Meeting Expense", type: "EXPENSE" },
  { code: ACCOUNTS.MISCELLANEOUS_EXPENSE, name: "Miscellaneous Expense", type: "EXPENSE" },
  { code: ACCOUNTS.GROUP_FUND, name: "Group Fund", type: "EQUITY" },
];

export const EXPENSE_ACCOUNTS: Record<string, AccountCode> = {
  stationery: ACCOUNTS.STATIONERY_EXPENSE,
  meeting: ACCOUNTS.MEETING_EXPENSE,
  miscellaneous: ACCOUNTS.MISCELLANEOUS_EXPENSE,
};
