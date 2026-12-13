import { z } from "zod";

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format");
const periodString = z.string().regex(/^\d{4}-\d{2}$/, "Use YYYY-MM format");

export const createMeetingSchema = z.object({
  period: periodString,
  meetingDate: dateString,
});

export const meetingIdSchema = z.object({
  id: z.string().uuid(),
});

export const assignAgendaSchema = z.object({
  memberId: z.string().uuid(),
});

export const addAgendaItemSchema = z.object({
  title: z.string().trim().min(1).max(255),
  description: z.string().trim().max(2000).nullable().optional(),
});

export const updateAgendaItemSchema = z.object({
  title: z.string().trim().min(1).max(255).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  sortOrder: z.number().int().positive().optional(),
});

export const agendaItemIdSchema = z.object({
  id: z.string().uuid(),
  itemId: z.string().uuid(),
});

export const attendanceSchema = z.object({
  records: z.array(
    z.object({
      memberId: z.string().uuid(),
      present: z.boolean(),
    }),
  ).min(1),
});

const collectionEntry = z.object({
  memberId: z.string().uuid(),
  paymentMethod: z.enum(["CASH", "ONLINE"]).default("CASH"),
  deposit: z.number().min(0).optional(),
  kosh: z.number().min(0).optional(),
  fine: z.number().min(0).optional(),
  fineReason: z.string().max(255).optional(),
  interest: z.number().min(0).optional(),
  principal: z.number().min(0).optional(),
  loanId: z.string().uuid().optional(),
  // Free-text note. Empty or missing clears it. Trimmed in the service.
  remarks: z.string().max(500, "Keep remarks under 500 characters").optional(),
});

export const collectionsSchema = z.object({
  entries: z.array(collectionEntry).min(1),
});

export const changeRequestSchema = z.object({
  reason: z.string().trim().min(1).max(500),
});

export const changeRequestIdSchema = z.object({
  id: z.string().uuid(),
  crId: z.string().uuid(),
});

export const rejectChangeRequestSchema = z.object({
  resolution: z.string().trim().max(500).optional(),
});

export const meetingListQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(50).default(10),
  /** "true" lists soft-deleted meetings instead (needs meetings:delete). */
  deleted: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
});

export const deleteMeetingSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(5, "Please give a reason (at least 5 characters)")
    .max(500, "Keep the reason under 500 characters"),
});
