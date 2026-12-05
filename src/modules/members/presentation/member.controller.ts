import type { RequestHandler } from "express";
import { successResponse } from "../../../common/types/api-response.js";
import { PERMISSIONS } from "../../../common/permissions.js";
import type { MemberService } from "../application/member.service.js";

export class MemberController {
  constructor(private readonly memberService: MemberService) {}

  list: RequestHandler = async (req, res, next) => {
    try {
      const result = await this.memberService.list(req.parsedQuery as never);
      res.json(
        successResponse(result.data, {
          page: result.page,
          limit: result.limit,
          total: result.total,
          totalPages: result.totalPages,
        }),
      );
    } catch (err) {
      next(err);
    }
  };

  getById: RequestHandler = async (req, res, next) => {
    try {
      const id = req.params["id"] as string;
      const member = await this.memberService.getById(id);
      res.json(successResponse(member));
    } catch (err) {
      next(err);
    }
  };

  create: RequestHandler = async (req, res, next) => {
    try {
      const member = await this.memberService.create(req.body);
      res.status(201).json(successResponse(member));
    } catch (err) {
      next(err);
    }
  };

  update: RequestHandler = async (req, res, next) => {
    try {
      const id = req.params["id"] as string;
      const canChangeStatus = req.user!.permissions.includes(
        PERMISSIONS.MEMBERS_DEACTIVATE,
      );
      const member = await this.memberService.update(id, req.body, {
        canChangeStatus,
      });
      res.json(successResponse(member));
    } catch (err) {
      next(err);
    }
  };

  updateStatus: RequestHandler = async (req, res, next) => {
    try {
      const id = req.params["id"] as string;
      const member = await this.memberService.updateStatus(
        id,
        req.body.status,
        req.user!.id,
      );
      res.json(successResponse(member));
    } catch (err) {
      next(err);
    }
  };

  remove: RequestHandler = async (req, res, next) => {
    try {
      const id = req.params["id"] as string;
      await this.memberService.delete(id, req.user!.id);
      res.json(successResponse({ message: "Member deleted" }));
    } catch (err) {
      next(err);
    }
  };

  importMembers: RequestHandler = async (req, res, next) => {
    try {
      const result = await this.memberService.importMembers(req.body.members);
      res.status(201).json(successResponse(result));
    } catch (err) {
      next(err);
    }
  };

  addRelationship: RequestHandler = async (req, res, next) => {
    try {
      const memberId = req.params["id"] as string;
      const { relatedMemberId, relationship } = req.body;
      const member = await this.memberService.addRelationship(
        memberId,
        relatedMemberId,
        relationship,
      );
      res.status(201).json(successResponse(member));
    } catch (err) {
      next(err);
    }
  };

  removeRelationship: RequestHandler = async (req, res, next) => {
    try {
      const memberId = req.params["id"] as string;
      const relationshipId = req.params["relationshipId"] as string;
      const member = await this.memberService.removeRelationship(
        memberId,
        relationshipId,
      );
      res.json(successResponse(member));
    } catch (err) {
      next(err);
    }
  };
}
