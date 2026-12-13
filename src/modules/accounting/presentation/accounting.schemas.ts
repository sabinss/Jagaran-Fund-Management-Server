import { z } from "zod";

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format");
const periodString = z.string().regex(/^\d{4}-\d{2}$/, "Use YYYY-MM format");
const positiveAmount = z.string().regex(/^\d+(\.\d{1,2})?$/, "Use a valid amount like 500.00");

export const depositSchema = z.object({
  memberId: z.string().uuid(),
  amount: positiveAmount,
  transactionDate: dateString,
  period: periodString,
});

export const contributionSchema = z.object({
  memberId: z.string().uuid(),
  amount: positiveAmount,
  transactionDate: dateString,
  period: periodString,
});

export const disburseLoanSchema = z.object({
  loanId: z.string().uuid(),
  transactionDate: dateString,
});

export const repaymentSchema = z.object({
  loanId: z.string().uuid(),
  principalAmount: positiveAmount,
  interestAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).default("0"),
  transactionDate: dateString,
  sequence: z.number().int().positive().optional(),
});

export const interestSchema = z.object({
  loanId: z.string().uuid(),
  amount: positiveAmount,
  transactionDate: dateString,
});

export const fineSchema = z.object({
  memberId: z.string().uuid(),
  amount: positiveAmount,
  reason: z.string().min(1).max(255),
  meetingId: z.string().uuid().optional(),
  transactionDate: dateString,
});

export const collectFineSchema = z.object({
  memberId: z.string().uuid(),
  amount: positiveAmount,
  transactionDate: dateString,
});

export const expenseSchema = z.object({
  category: z.enum(["stationery", "meeting", "miscellaneous"]),
  amount: positiveAmount,
  description: z.string().min(1).max(500),
  transactionDate: dateString,
  sequence: z.number().int().positive().optional(),
});

export const reversalSchema = z.object({
  reason: z.string().min(1).max(500),
});

export const transactionIdSchema = z.object({
  id: z.string().uuid(),
});

export const transactionQuerySchema = z.object({
  startDate: dateString.optional(),
  endDate: dateString.optional(),
  referenceType: z.string().optional(),
  status: z.enum(["POSTED", "REVERSED"]).optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
});

export const memberIdSchema = z.object({
  memberId: z.string().uuid(),
});

export const loanIdSchema = z.object({
  loanId: z.string().uuid(),
});

export const memberLedgerQuerySchema = z.object({
  accountCode: z.string().optional(),
});

export const collectionKindSchema = z.object({
  kind: z.enum(["contributions", "fines"]),
});

const memberCollectionEntry = z.object({
  memberId: z.string().uuid(),
  deposit: positiveAmount.optional(),
  kosh: positiveAmount.optional(),
  fine: z.object({
    amount: positiveAmount,
    reason: z.string().min(1).max(255),
  }).optional(),
  interestPayment: z.object({
    loanId: z.string().uuid(),
    amount: positiveAmount,
  }).optional(),
  loanRepayment: z.object({
    loanId: z.string().uuid(),
    principalAmount: positiveAmount,
    interestAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).default("0"),
  }).optional(),
});

export const monthlyCollectionSchema = z.object({
  period: periodString,
  transactionDate: dateString,
  entries: z.array(memberCollectionEntry).min(1).max(50),
});

export const monthlySheetQuerySchema = z.object({
  period: periodString,
});

export const monthlyRemarkSchema = z.object({
  memberId: z.string().uuid(),
  period: periodString,
  // Empty string clears the remark. Trimming happens in the service.
  remarks: z.string().max(500, "Keep remarks under 500 characters"),
});

export const journalEntriesQuerySchema = z.object({
  memberId: z.string().uuid().optional(),
  accountCode: z.string().max(10).optional(),
  startDate: dateString.optional(),
  endDate: dateString.optional(),
  referenceType: z.string().max(50).optional(),
  status: z.enum(["POSTED", "REVERSED"]).optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(25),
});

export const loanLedgerQuerySchema = z.object({
  memberId: z.string().uuid().optional(),
  startDate: dateString.optional(),
  endDate: dateString.optional(),
});

export const bankInterestSchema = z.object({
  amount: positiveAmount,
  transactionDate: dateString,
  description: z.string().max(500).optional(),
  reference: z.string().max(100).optional(),
  sequence: z.number().int().positive().optional(),
});

export const detailedTrialBalanceQuerySchema = z.object({
  startDate: dateString.optional(),
  endDate: dateString.optional(),
});

export const generalLedgerQuerySchema = z.object({
  accountCode: z.string().max(10).optional(),
  startDate: dateString.optional(),
  endDate: dateString.optional(),
  memberId: z.string().uuid().optional(),
});
