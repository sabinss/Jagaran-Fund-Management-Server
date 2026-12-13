import { Router } from "express";
import { prisma } from "../../../common/db/prisma.js";
import { validate } from "../../../common/middleware/validate.js";
import { authenticate } from "../../../common/middleware/authenticate.js";
import { authorize, authorizeAny } from "../../../common/middleware/authorize.js";
import { PERMISSIONS } from "../../../common/permissions.js";
import { RosterRepository } from "../infrastructure/roster.repository.js";
import { RosterService } from "../application/roster.service.js";
import { RosterController } from "./roster.controller.js";
import { setRosterSchema } from "./roster.schemas.js";

export function createRosterRouter(): Router {
  const repo = new RosterRepository(prisma);
  const service = new RosterService(repo);
  const controller = new RosterController(service);

  const router = Router();

  router.use(authenticate);

  router.get("/", authorizeAny(PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.MEETINGS_MANAGE), controller.get);

  router.put(
    "/",
    authorizeAny(PERMISSIONS.SETTINGS_MANAGE, PERMISSIONS.MEETINGS_MANAGE),
    validate({ body: setRosterSchema }),
    controller.set,
  );

  return router;
}
