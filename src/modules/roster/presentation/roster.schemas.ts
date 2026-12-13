import { z } from "zod";

export const setRosterSchema = z.object({
  memberIds: z.array(z.string().uuid()).max(50),
});
