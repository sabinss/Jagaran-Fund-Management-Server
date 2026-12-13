import { Router } from "express";
import { prisma } from "../../../common/db/prisma.js";
import { validate } from "../../../common/middleware/validate.js";
import { authenticate } from "../../../common/middleware/authenticate.js";
import { authorize, authorizeAny } from "../../../common/middleware/authorize.js";
import { PERMISSIONS } from "../../../common/permissions.js";
import { MemberRepository } from "../infrastructure/member.repository.js";
import { MemberService } from "../application/member.service.js";
import { MemberController } from "./member.controller.js";
import {
  createMemberSchema,
  updateMemberSchema,
  updateMemberStatusSchema,
  memberQuerySchema,
  memberIdSchema,
  importMembersSchema,
  addRelationshipSchema,
  relationshipIdSchema,
  inviteMemberSchema,
} from "./member.schemas.js";

export function createMemberRouter(): Router {
  const repository = new MemberRepository(prisma);
  const service = new MemberService(repository);
  const controller = new MemberController(service);

  const router = Router();

  router.use(authenticate);

  router.get(
    "/",
    authorize(PERMISSIONS.MEMBERS_VIEW),
    validate({ query: memberQuerySchema }),
    controller.list,
  );

  router.get(
    "/next-number",
    authorize(PERMISSIONS.MEMBERS_CREATE),
    controller.nextNumber,
  );

  router.get(
    "/:id",
    authorize(PERMISSIONS.MEMBERS_VIEW),
    validate({ params: memberIdSchema }),
    controller.getById,
  );

  router.post(
    "/",
    authorize(PERMISSIONS.MEMBERS_CREATE),
    validate({ body: createMemberSchema }),
    controller.create,
  );

  router.patch(
    "/:id",
    authorize(PERMISSIONS.MEMBERS_UPDATE),
    validate({ params: memberIdSchema, body: updateMemberSchema }),
    controller.update,
  );

  router.patch(
    "/:id/status",
    authorize(PERMISSIONS.MEMBERS_DEACTIVATE),
    validate({ params: memberIdSchema, body: updateMemberStatusSchema }),
    controller.updateStatus,
  );

  router.delete(
    "/:id",
    authorize(PERMISSIONS.MEMBERS_DELETE),
    validate({ params: memberIdSchema }),
    controller.remove,
  );

  router.post(
    "/import",
    authorize(PERMISSIONS.MEMBERS_CREATE),
    validate({ body: importMembersSchema }),
    controller.importMembers,
  );

  router.post(
    "/:id/invite",
    authorizeAny(PERMISSIONS.AUTH_MANAGE_USERS, PERMISSIONS.MEMBERS_UPDATE),
    validate({ params: memberIdSchema, body: inviteMemberSchema }),
    controller.invite,
  );

  router.post(
    "/:id/relationships",
    authorize(PERMISSIONS.MEMBERS_UPDATE),
    validate({ params: memberIdSchema, body: addRelationshipSchema }),
    controller.addRelationship,
  );

  router.delete(
    "/:id/relationships/:relationshipId",
    authorize(PERMISSIONS.MEMBERS_UPDATE),
    validate({ params: relationshipIdSchema }),
    controller.removeRelationship,
  );

  return router;
}
