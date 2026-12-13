import cron from "node-cron";
import { prisma } from "../common/db/prisma.js";
import { autoCreateMeeting } from "./auto-create-meeting.js";
import { logger } from "../config/logger.js";

export function startScheduler() {
  // Run at 00:05 on the 1st of every month
  cron.schedule("5 0 1 * *", async () => {
    try {
      await autoCreateMeeting(prisma);
      logger.info("Auto-created monthly meeting");
    } catch (err) {
      logger.error("Failed to auto-create meeting", { error: err });
    }
  });

  logger.info("Meeting scheduler started");
}
