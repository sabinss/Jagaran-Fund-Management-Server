import type { RequestHandler } from "express";
import { config } from "../../../config/index.js";
import { prisma } from "../../../common/db/prisma.js";
import { logger } from "../../../config/logger.js";
import { ConflictError } from "../../../common/errors/app-error.js";
import { successResponse } from "../../../common/types/api-response.js";
import { PERMISSIONS } from "../../../common/permissions.js";
import {
  buildActivationEmail,
  sendMail,
} from "../../../common/infrastructure/email.service.js";
import { UserRepository } from "../../auth/infrastructure/user.repository.js";
import { UserService } from "../../auth/application/user.service.js";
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

  nextNumber: RequestHandler = async (_req, res, next) => {
    try {
      const result = await this.memberService.nextNumber();
      res.json(successResponse(result));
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

  /**
   * Create a PENDING user account for an unlinked member, link them together,
   * attempt to send the activation email, and return the copyable activation URL.
   */
  invite: RequestHandler = async (req, res, next) => {
    try {
      const id = req.params["id"] as string;
      const { email } = req.body as { email: string };
      const member = await this.memberService.getById(id);

      if (member.userId) {
        throw new ConflictError("This member already has a linked user account");
      }

      const userService = new UserService(new UserRepository(prisma));
      const created = await userService.createUser(member.fullName, email, [
        "member",
      ]);

      await prisma.member.update({
        where: { id: member.id },
        data: { userId: created.id },
      });

      const activationUrl = `${config.client.url}/activate?token=${created.activationToken}`;
      const { subject, html } = buildActivationEmail(
        member.fullName,
        activationUrl,
      );

      sendMail(email, subject, html).catch((err) => {
        logger.error("Failed to send member activation email", {
          memberId: member.id,
          userId: created.id,
          email,
          error: err,
        });
      });

      res.status(201).json(
        successResponse({
          userId: created.id,
          name: created.name,
          email: created.email,
          activationUrl,
          expiresInDays: 7,
        }),
      );
    } catch (err) {
      next(err);
    }
  };
}
