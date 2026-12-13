import { z } from "zod";

export const loanQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["PENDING", "APPROVED", "DISBURSED", "REPAID", "DEFAULTED"]).optional(),
  loanType: z.enum(["NORMAL", "EMERGENCY"]).optional(),
  memberId: z.string().uuid().optional(),
  search: z.string().max(100).optional(),
});

export const loanIdSchema = z.object({
  id: z.string().uuid(),
});

export const createLoanSchema = z
  .object({
    memberId: z.string().uuid(),
    loanType: z.enum(["NORMAL", "EMERGENCY"]).default("NORMAL"),
    principalAmount: z.number().positive().max(9999999),
    interestRate: z.number().min(0).max(100),
    purpose: z.string().trim().max(255).optional(),
  })
  .refine(
    (data) => data.loanType !== "EMERGENCY" || Boolean(data.purpose && data.purpose.length > 0),
    {
      message: "Purpose is required for emergency loans",
      path: ["purpose"],
    },
  );
