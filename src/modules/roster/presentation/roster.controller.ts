import type { RequestHandler } from "express";
import { successResponse } from "../../../common/types/api-response.js";
import type { RosterService } from "../application/roster.service.js";

export class RosterController {
  constructor(private readonly service: RosterService) {}

  get: RequestHandler = async (_req, res, next) => {
    try {
      const roster = await this.service.getRoster();
      res.json(successResponse(roster));
    } catch (err) {
      next(err);
    }
  };

  set: RequestHandler = async (req, res, next) => {
    try {
      const roster = await this.service.setRoster(req.body.memberIds);
      res.json(successResponse(roster));
    } catch (err) {
      next(err);
    }
  };
}
