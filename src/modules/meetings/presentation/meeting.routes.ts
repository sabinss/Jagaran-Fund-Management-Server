import { Router, type RequestHandler } from "express";
import { prisma } from "../../../common/db/prisma.js";
import { validate } from "../../../common/middleware/validate.js";
import { authenticate } from "../../../common/middleware/authenticate.js";
import { authorize } from "../../../common/middleware/authorize.js";
import { PERMISSIONS } from "../../../common/permissions.js";
import { ForbiddenError } from "../../../common/errors/app-error.js";
import { AccountingRepository } from "../../accounting/infrastructure/accounting.repository.js";
import { MeetingRepository } from "../infrastructure/meeting.repository.js";
import { MeetingService } from "../application/meeting.service.js";
import { MeetingController } from "./meeting.controller.js";
import {
  createMeetingSchema,
  deleteMeetingSchema,
  meetingIdSchema,
  assignAgendaSchema,
  addAgendaItemSchema,
  updateAgendaItemSchema,
  agendaItemIdSchema,
  attendanceSchema,
  collectionsSchema,
  changeRequestSchema,
  changeRequestIdSchema,
  rejectChangeRequestSchema,
  meetingListQuerySchema,
} from "./meeting.schemas.js";

export function createMeetingRouter(): Router {
  const meetingRepo = new MeetingRepository(prisma);
  const accountingRepo = new AccountingRepository(prisma);
  const service = new MeetingService(meetingRepo, accountingRepo, prisma);
  const controller = new MeetingController(service);

  const authorizeAgendaWriter: RequestHandler = async (req, _res, next) => {
    if (req.user?.permissions.includes(PERMISSIONS.MEETINGS_CREATE)) {
      return next();
    }
    try {
      const meetingId = req.params["id"] as string;
      const meeting = await prisma.meeting.findUnique({
        where: { id: meetingId },
        select: { agendaAssigneeId: true },
      });
      if (!meeting?.agendaAssigneeId) return next(new ForbiddenError("Not authorized to write agenda"));

      const member = await prisma.member.findFirst({
        where: { userId: req.user!.id },
        select: { id: true },
      });
      if (member && member.id === meeting.agendaAssigneeId) return next();

      next(new ForbiddenError("Not authorized to write agenda"));
    } catch (err) {
      next(err);
    }
  };

  const router = Router();

  router.use(authenticate);

  // ── CRUD ─────────────────────────────────────────────────────────
  router.post(
    "/",
    authorize(PERMISSIONS.MEETINGS_CREATE),
    validate({ body: createMeetingSchema }),
    controller.create,
  );

  router.get(
    "/",
    authorize(PERMISSIONS.MEETINGS_VIEW),
    validate({ query: meetingListQuerySchema }),
    controller.list,
  );

  router.get(
    "/:id",
    authorize(PERMISSIONS.MEETINGS_VIEW),
    validate({ params: meetingIdSchema }),
    controller.get,
  );

  router.delete(
    "/:id",
    authorize(PERMISSIONS.MEETINGS_DELETE),
    validate({ params: meetingIdSchema, body: deleteMeetingSchema }),
    controller.remove,
  );

  // ── Agenda ───────────────────────────────────────────────────────
  router.patch(
    "/:id/assign-agenda",
    authorize(PERMISSIONS.MEETINGS_MANAGE),
    validate({ params: meetingIdSchema, body: assignAgendaSchema }),
    controller.assignAgenda,
  );

  router.post(
    "/:id/agenda",
    authorizeAgendaWriter,
    validate({ params: meetingIdSchema, body: addAgendaItemSchema }),
    controller.addAgendaItem,
  );

  router.patch(
    "/:id/agenda/:itemId",
    authorizeAgendaWriter,
    validate({ params: agendaItemIdSchema, body: updateAgendaItemSchema }),
    controller.updateAgendaItem,
  );

  router.delete(
    "/:id/agenda/:itemId",
    authorizeAgendaWriter,
    validate({ params: agendaItemIdSchema }),
    controller.deleteAgendaItem,
  );

  router.post(
    "/:id/finalize-agenda",
    authorize(PERMISSIONS.MEETINGS_CREATE),
    validate({ params: meetingIdSchema }),
    controller.finalizeAgenda,
  );

  // ── Attendance ───────────────────────────────────────────────────
  router.get(
    "/:id/attendance",
    authorize(PERMISSIONS.MEETINGS_VIEW),
    validate({ params: meetingIdSchema }),
    controller.getAttendances,
  );

  router.put(
    "/:id/attendance",
    authorize(PERMISSIONS.MEETINGS_MANAGE),
    validate({ params: meetingIdSchema, body: attendanceSchema }),
    controller.saveAttendance,
  );

  router.post(
    "/:id/finalize-attendance",
    authorize(PERMISSIONS.MEETINGS_MANAGE),
    validate({ params: meetingIdSchema }),
    controller.finalizeAttendance,
  );

  // ── Collections ──────────────────────────────────────────────────
  router.get(
    "/:id/active-loans",
    authorize(PERMISSIONS.COLLECTIONS_VIEW),
    validate({ params: meetingIdSchema }),
    controller.getActiveLoans,
  );

  router.get(
    "/:id/collections",
    authorize(PERMISSIONS.COLLECTIONS_VIEW),
    validate({ params: meetingIdSchema }),
    controller.getCollections,
  );

  router.put(
    "/:id/collections",
    authorize(PERMISSIONS.COLLECTIONS_RECORD),
    validate({ params: meetingIdSchema, body: collectionsSchema }),
    controller.saveCollections,
  );

  router.post(
    "/:id/submit-review",
    authorize(PERMISSIONS.COLLECTIONS_RECORD),
    validate({ params: meetingIdSchema }),
    controller.submitForReview,
  );

  // ── Preview & Approval ──────────────────────────────────────────
  router.get(
    "/:id/preview",
    authorize(PERMISSIONS.MEETINGS_VIEW),
    validate({ params: meetingIdSchema }),
    controller.getPreview,
  );

  router.post(
    "/:id/approve",
    authorize(PERMISSIONS.COLLECTIONS_APPROVE),
    validate({ params: meetingIdSchema }),
    controller.approve,
  );

  router.post(
    "/:id/defer",
    authorize(PERMISSIONS.COLLECTIONS_APPROVE),
    validate({ params: meetingIdSchema }),
    controller.defer,
  );

  // ── Change Requests ──────────────────────────────────────────────
  router.post(
    "/:id/change-requests",
    authorize(PERMISSIONS.COLLECTIONS_RECORD),
    validate({ params: meetingIdSchema, body: changeRequestSchema }),
    controller.createChangeRequest,
  );

  router.get(
    "/:id/change-requests",
    authorize(PERMISSIONS.MEETINGS_VIEW),
    validate({ params: meetingIdSchema }),
    controller.getChangeRequests,
  );

  router.post(
    "/:id/change-requests/:crId/approve",
    authorize(PERMISSIONS.MEETINGS_MANAGE),
    validate({ params: changeRequestIdSchema }),
    controller.approveChangeRequest,
  );

  router.post(
    "/:id/change-requests/:crId/reject",
    authorize(PERMISSIONS.MEETINGS_MANAGE),
    validate({ params: changeRequestIdSchema, body: rejectChangeRequestSchema }),
    controller.rejectChangeRequest,
  );

  return router;
}
