import { Router } from "express";
import { prisma } from "../../../common/db/prisma.js";
import { validate } from "../../../common/middleware/validate.js";
import { authenticate } from "../../../common/middleware/authenticate.js";
import { authorize, authorizeAny } from "../../../common/middleware/authorize.js";
import { PERMISSIONS } from "../../../common/permissions.js";
import { SessionRepository } from "../infrastructure/session.repository.js";
import { UserRepository } from "../infrastructure/user.repository.js";
import { AuthService } from "../application/auth.service.js";
import { UserService } from "../application/user.service.js";
import { AuthController } from "./auth.controller.js";
import {
  loginSchema,
  createUserSchema,
  activateSchema,
  updateUserRolesSchema,
  updateUserStatusSchema,
  userIdSchema,
} from "./auth.schemas.js";

export function createAuthRouter(): Router {
  const userRepository = new UserRepository(prisma);
  const sessionRepository = new SessionRepository(prisma);
  const authService = new AuthService(userRepository, sessionRepository);
  const userService = new UserService(userRepository);
  const controller = new AuthController(authService, userService);

  const router = Router();

  router.post("/login", validate({ body: loginSchema }), controller.login);
  router.post("/refresh", controller.refresh);
  router.post("/activate", validate({ body: activateSchema }), controller.activate);

  router.post("/logout", authenticate, controller.logout);
  router.get("/me", authenticate, controller.me);

  router.post(
    "/users",
    authenticate,
    authorize(PERMISSIONS.AUTH_MANAGE_USERS),
    validate({ body: createUserSchema }),
    controller.createUser,
  );

  router.get(
    "/users",
    authenticate,
    authorize(PERMISSIONS.AUTH_MANAGE_USERS),
    controller.listUsers,
  );

  router.get(
    "/users/:id",
    authenticate,
    authorize(PERMISSIONS.AUTH_MANAGE_USERS),
    controller.getUser,
  );

  router.patch(
    "/users/:id/roles",
    authenticate,
    authorize(PERMISSIONS.AUTH_MANAGE_ROLES),
    validate({ body: updateUserRolesSchema }),
    controller.updateUserRoles,
  );

  router.post(
    "/users/:id/resend-invitation",
    authenticate,
    authorize(PERMISSIONS.AUTH_MANAGE_USERS),
    validate({ params: userIdSchema }),
    controller.resendInvitation,
  );

  router.post(
    "/users/:id/invitation-link",
    authenticate,
    authorizeAny(PERMISSIONS.AUTH_MANAGE_USERS, PERMISSIONS.MEMBERS_UPDATE),
    validate({ params: userIdSchema }),
    controller.generateInvitationLink,
  );

  router.patch(
    "/users/:id/status",
    authenticate,
    authorize(PERMISSIONS.AUTH_DEACTIVATE_USERS),
    validate({ params: userIdSchema, body: updateUserStatusSchema }),
    controller.updateUserStatus,
  );

  router.delete(
    "/users/:id",
    authenticate,
    authorize(PERMISSIONS.AUTH_DELETE_USERS),
    validate({ params: userIdSchema }),
    controller.deleteUser,
  );

  router.get(
    "/roles",
    authenticate,
    authorize(PERMISSIONS.AUTH_MANAGE_USERS),
    controller.listRoles,
  );

  return router;
}
