import { z } from "zod";

export const createMemberSchema = z.object({
  memberNumber: z.number().int().positive().optional(),
  fullName: z.string().min(2).max(100),
  phone: z.string().max(20).optional(),
  address: z.string().max(255).optional(),
  joinDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format"),
  userId: z.string().uuid().optional(),
});

export const updateMemberSchema = z.object({
  fullName: z.string().min(2).max(100).optional(),
  phone: z.string().max(20).nullable().optional(),
  address: z.string().max(255).nullable().optional(),
  joinDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format")
    .optional(),
  status: z.enum(["PENDING", "ACTIVE", "INACTIVE", "SUSPENDED"]).optional(),
  userId: z.string().uuid().nullable().optional(),
});

export const memberQuerySchema = z.object({
  search: z.string().optional(),
  status: z.enum(["PENDING", "ACTIVE", "INACTIVE", "SUSPENDED"]).optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
});

export const memberIdSchema = z.object({
  id: z.string().uuid(),
});

const importRowSchema = z.object({
  memberNumber: z.coerce.number().int().positive(),
  fullName: z.string().min(1),
  phone: z.string().optional(),
  address: z.string().optional(),
  joinDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(["PENDING", "ACTIVE", "INACTIVE", "SUSPENDED"]).optional(),
});

export const importMembersSchema = z.object({
  members: z.array(importRowSchema).min(1).max(500),
});

export const addRelationshipSchema = z.object({
  relatedMemberId: z.string().uuid(),
  relationship: z.enum(["spouse", "parent", "child", "sibling"]),
});

export const relationshipIdSchema = z.object({
  id: z.string().uuid(),
  relationshipId: z.string().uuid(),
});

export const updateMemberStatusSchema = z.object({
  status: z.enum(["ACTIVE", "INACTIVE"]),
});

export const inviteMemberSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
});
