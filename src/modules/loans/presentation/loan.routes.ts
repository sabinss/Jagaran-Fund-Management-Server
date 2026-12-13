import { Router } from "express";
import { prisma } from "../../../common/db/prisma.js";
import { validate } from "../../../common/middleware/validate.js";
import { authenticate } from "../../../common/middleware/authenticate.js";
import { authorize } from "../../../common/middleware/authorize.js";
import { PERMISSIONS } from "../../../common/permissions.js";
import { LoanRepository } from "../infrastructure/loan.repository.js";
import { LoanService } from "../application/loan.service.js";
import { LoanController } from "./loan.controller.js";
import {
  loanQuerySchema,
  loanIdSchema,
  createLoanSchema,
} from "./loan.schemas.js";

export function createLoanRouter(): Router {
  const repository = new LoanRepository(prisma);
  const service = new LoanService(repository, prisma);
  const controller = new LoanController(service);

  const router = Router();

  router.use(authenticate);

  router.get(
    "/",
    authorize(PERMISSIONS.LOANS_VIEW),
    validate({ query: loanQuerySchema }),
    controller.list,
  );

  router.get(
    "/summary",
    authorize(PERMISSIONS.LOANS_VIEW),
    controller.summary,
  );

  router.get(
    "/:id",
    authorize(PERMISSIONS.LOANS_VIEW),
    validate({ params: loanIdSchema }),
    controller.getById,
  );

  router.post(
    "/",
    authorize(PERMISSIONS.LOANS_REQUEST),
    validate({ body: createLoanSchema }),
    controller.create,
  );

  router.patch(
    "/:id/approve",
    authorize(PERMISSIONS.LOANS_APPROVE),
    validate({ params: loanIdSchema }),
    controller.approve,
  );

  router.patch(
    "/:id/reject",
    authorize(PERMISSIONS.LOANS_APPROVE),
    validate({ params: loanIdSchema }),
    controller.reject,
  );

  return router;
}
