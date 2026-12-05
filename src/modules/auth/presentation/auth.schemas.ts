import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1, "Password is required"),
});

export const createUserSchema = z.object({
  name: z.string().min(2).max(50),
  email: z.string().email(),
  roles: z.array(z.string()).min(1, "At least one role is required"),
});

export const activateSchema = z.object({
  token: z.string().min(1, "Activation token is required"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128),
});

export const updateUserRolesSchema = z.object({
  roles: z.array(z.string()).min(1, "At least one role is required"),
});

export const updateUserStatusSchema = z.object({
  status: z.enum(["ACTIVE", "INACTIVE"]),
});

export const userIdSchema = z.object({
  id: z.string().uuid(),
});
