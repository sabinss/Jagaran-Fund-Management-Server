import { Router } from "express";
import { prisma } from "../../../common/db/prisma.js";
import { validate } from "../../../common/middleware/validate.js";
import { authenticate } from "../../../common/middleware/authenticate.js";
import { authorize } from "../../../common/middleware/authorize.js";
import { PERMISSIONS } from "../../../common/permissions.js";
import { SettingsRepository } from "../infrastructure/settings.repository.js";
import { SettingsService } from "../application/settings.service.js";
import { SettingsController } from "./settings.controller.js";
import { updateGroupSchema } from "./settings.schemas.js";

export function createSettingsRouter(): Router {
  const repository = new SettingsRepository(prisma);
  const service = new SettingsService(repository);
  const controller = new SettingsController(service);

  const router = Router();

  router.use(authenticate);

  router.get(
    "/group",
    authorize(PERMISSIONS.SETTINGS_VIEW),
    controller.getGroup,
  );

  router.patch(
    "/group",
    authorize(PERMISSIONS.SETTINGS_MANAGE),
    validate({ body: updateGroupSchema }),
    controller.updateGroup,
  );

  router.get(
    "/system",
    authorize(PERMISSIONS.SETTINGS_VIEW),
    controller.getSystem,
  );

  router.get(
    "/roles",
    authorize(PERMISSIONS.SETTINGS_VIEW),
    controller.listRoles,
  );

  return router;
}
