import { z } from "zod";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v === "" ? null : v));

export const updateGroupSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    address: optionalText(255),
    registrationNumber: optionalText(60),
    foundedOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format")
      .nullable()
      .optional(),
    defaultFineAmount: z.number().min(0).max(99999).optional(),
    defaultDepositAmount: z.number().min(0).max(99999).optional(),
    defaultKoshAmount: z.number().min(0).max(99999).optional(),
    defaultInterestRate: z.number().min(0).max(100).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "Nothing to update",
  });
