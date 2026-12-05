import type { RequestHandler } from "express";
import { successResponse } from "../../../common/types/api-response.js";
import type { SettingsService } from "../application/settings.service.js";

export class SettingsController {
  constructor(private readonly service: SettingsService) {}

  getGroup: RequestHandler = async (_req, res, next) => {
    try {
      res.json(successResponse(await this.service.getGroup()));
    } catch (err) {
      next(err);
    }
  };

  updateGroup: RequestHandler = async (req, res, next) => {
    try {
      const profile = await this.service.updateGroup(req.body, req.user!.id);
      res.json(successResponse(profile));
    } catch (err) {
      next(err);
    }
  };

  getSystem: RequestHandler = (_req, res) => {
    res.json(successResponse(this.service.getSystemStatus()));
  };

  listRoles: RequestHandler = async (_req, res, next) => {
    try {
      res.json(successResponse(await this.service.listRoles()));
    } catch (err) {
      next(err);
    }
  };
}
