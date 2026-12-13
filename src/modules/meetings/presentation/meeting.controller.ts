import type { RequestHandler } from "express";
import { successResponse } from "../../../common/types/api-response.js";
import { ForbiddenError } from "../../../common/errors/app-error.js";
import { PERMISSIONS } from "../../../common/permissions.js";
import type { MeetingService } from "../application/meeting.service.js";

export class MeetingController {
  constructor(private readonly service: MeetingService) {}

  create: RequestHandler = async (req, res, next) => {
    try {
      const meeting = await this.service.createMeeting(
        req.body.period,
        req.body.meetingDate,
        req.user!.id,
      );
      res.status(201).json(successResponse(meeting));
    } catch (err) {
      next(err);
    }
  };

  get: RequestHandler = async (req, res, next) => {
    try {
      const meeting = await this.service.getMeeting(req.params["id"] as string);
      res.json(successResponse(meeting));
    } catch (err) {
      next(err);
    }
  };

  list: RequestHandler = async (req, res, next) => {
    try {
      const { page, limit, deleted } = req.parsedQuery as {
        page: number;
        limit: number;
        deleted: boolean;
      };
      if (deleted && !req.user!.permissions.includes(PERMISSIONS.MEETINGS_DELETE)) {
        throw new ForbiddenError("Not allowed to view deleted meetings");
      }
      const result = await this.service.listMeetings(page, limit, deleted);
      res.json(successResponse(result));
    } catch (err) {
      next(err);
    }
  };

  remove: RequestHandler = async (req, res, next) => {
    try {
      await this.service.deleteMeeting(
        req.params["id"] as string,
        req.body.reason,
        req.user!.id,
      );
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  };

  // ── Agenda ───────────────────────────────────────────────────────

  addAgendaItem: RequestHandler = async (req, res, next) => {
    try {
      const item = await this.service.addAgendaItem(
        req.params["id"] as string,
        req.body.title,
        req.body.description ?? null,
      );
      res.status(201).json(successResponse(item));
    } catch (err) {
      next(err);
    }
  };

  updateAgendaItem: RequestHandler = async (req, res, next) => {
    try {
      const item = await this.service.updateAgendaItem(
        req.params["id"] as string,
        req.params["itemId"] as string,
        req.body,
      );
      res.json(successResponse(item));
    } catch (err) {
      next(err);
    }
  };

  deleteAgendaItem: RequestHandler = async (req, res, next) => {
    try {
      await this.service.deleteAgendaItem(
        req.params["id"] as string,
        req.params["itemId"] as string,
      );
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  };

  finalizeAgenda: RequestHandler = async (req, res, next) => {
    try {
      const meeting = await this.service.finalizeAgenda(req.params["id"] as string);
      res.json(successResponse(meeting));
    } catch (err) {
      next(err);
    }
  };

  assignAgenda: RequestHandler = async (req, res, next) => {
    try {
      const meeting = await this.service.assignAgenda(
        req.params["id"] as string,
        req.body.memberId,
      );
      res.json(successResponse(meeting));
    } catch (err) {
      next(err);
    }
  };

  // ── Attendance ───────────────────────────────────────────────────

  saveAttendance: RequestHandler = async (req, res, next) => {
    try {
      const attendances = await this.service.saveAttendance(
        req.params["id"] as string,
        req.body.records,
      );
      res.json(successResponse(attendances));
    } catch (err) {
      next(err);
    }
  };

  finalizeAttendance: RequestHandler = async (req, res, next) => {
    try {
      const result = await this.service.finalizeAttendance(req.params["id"] as string);
      res.json(successResponse(result));
    } catch (err) {
      next(err);
    }
  };

  getAttendances: RequestHandler = async (req, res, next) => {
    try {
      const attendances = await this.service.getAttendances(req.params["id"] as string);
      res.json(successResponse(attendances));
    } catch (err) {
      next(err);
    }
  };

  // ── Collections ──────────────────────────────────────────────────

  saveCollections: RequestHandler = async (req, res, next) => {
    try {
      const collections = await this.service.saveCollections(
        req.params["id"] as string,
        req.body.entries,
      );
      res.json(successResponse(collections));
    } catch (err) {
      next(err);
    }
  };

  getCollections: RequestHandler = async (req, res, next) => {
    try {
      const collections = await this.service.getCollections(req.params["id"] as string);
      res.json(successResponse(collections));
    } catch (err) {
      next(err);
    }
  };

  getActiveLoans: RequestHandler = async (req, res, next) => {
    try {
      const loans = await this.service.getActiveLoans(req.params["id"] as string);
      res.json(successResponse(loans));
    } catch (err) {
      next(err);
    }
  };

  submitForReview: RequestHandler = async (req, res, next) => {
    try {
      const meeting = await this.service.submitForReview(req.params["id"] as string);
      res.json(successResponse(meeting));
    } catch (err) {
      next(err);
    }
  };

  // ── Preview & Approval ──────────────────────────────────────────

  getPreview: RequestHandler = async (req, res, next) => {
    try {
      const preview = await this.service.getPreview(req.params["id"] as string);
      res.json(successResponse(preview));
    } catch (err) {
      next(err);
    }
  };

  approve: RequestHandler = async (req, res, next) => {
    try {
      const meeting = await this.service.approveMeeting(
        req.params["id"] as string,
        req.user!.id,
      );
      res.json(successResponse(meeting));
    } catch (err) {
      next(err);
    }
  };

  defer: RequestHandler = async (req, res, next) => {
    try {
      const meeting = await this.service.deferMeeting(req.params["id"] as string);
      res.json(successResponse(meeting));
    } catch (err) {
      next(err);
    }
  };

  // ── Change Requests ──────────────────────────────────────────────

  createChangeRequest: RequestHandler = async (req, res, next) => {
    try {
      const cr = await this.service.createChangeRequest(
        req.params["id"] as string,
        req.body.reason,
        req.user!.id,
      );
      res.status(201).json(successResponse(cr));
    } catch (err) {
      next(err);
    }
  };

  getChangeRequests: RequestHandler = async (req, res, next) => {
    try {
      const requests = await this.service.getChangeRequests(req.params["id"] as string);
      res.json(successResponse(requests));
    } catch (err) {
      next(err);
    }
  };

  approveChangeRequest: RequestHandler = async (req, res, next) => {
    try {
      const meeting = await this.service.approveChangeRequest(
        req.params["id"] as string,
        req.params["crId"] as string,
        req.user!.id,
      );
      res.json(successResponse(meeting));
    } catch (err) {
      next(err);
    }
  };

  rejectChangeRequest: RequestHandler = async (req, res, next) => {
    try {
      const cr = await this.service.rejectChangeRequest(
        req.params["id"] as string,
        req.params["crId"] as string,
        req.user!.id,
        req.body.resolution,
      );
      res.json(successResponse(cr));
    } catch (err) {
      next(err);
    }
  };
}
