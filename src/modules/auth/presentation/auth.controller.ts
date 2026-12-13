import type { RequestHandler } from "express";
import { config } from "../../../config/index.js";
import { logger } from "../../../config/logger.js";
import { successResponse } from "../../../common/types/api-response.js";
import {
  sendMail,
  buildActivationEmail,
} from "../../../common/infrastructure/email.service.js";
import { AppError } from "../../../common/errors/app-error.js";
import { parseDuration } from "../infrastructure/token.js";
import type { AuthService } from "../application/auth.service.js";
import type { UserService } from "../application/user.service.js";

const REFRESH_COOKIE = "refresh_token";

function setRefreshCookie(
  res: Parameters<RequestHandler>[1],
  token: string,
): void {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: !config.isDev,
    sameSite: "strict",
    path: "/api/v1/auth",
    maxAge: parseDuration(config.jwt.refreshExpiresIn),
  });
}

function clearRefreshCookie(
  res: Parameters<RequestHandler>[1],
): void {
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    secure: !config.isDev,
    sameSite: "strict",
    path: "/api/v1/auth",
  });
}

export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly userService: UserService,
  ) {}

  login: RequestHandler = async (req, res, next) => {
    try {
      const { email, password } = req.body;
      const result = await this.authService.login(email, password);

      setRefreshCookie(res, result.tokens.refreshToken);

      res.json(
        successResponse({
          accessToken: result.tokens.accessToken,
          user: result.user,
        }),
      );
    } catch (err) {
      next(err);
    }
  };

  refresh: RequestHandler = async (req, res, next) => {
    try {
      const refreshToken = req.cookies?.[REFRESH_COOKIE] as string | undefined;
      if (!refreshToken) {
        res.status(401).json({
          success: false,
          error: { code: "UNAUTHORIZED", message: "No refresh token" },
        });
        return;
      }

      const tokens = await this.authService.refresh(refreshToken);
      setRefreshCookie(res, tokens.refreshToken);

      res.json(successResponse({ accessToken: tokens.accessToken }));
    } catch (err) {
      clearRefreshCookie(res);
      next(err);
    }
  };

  logout: RequestHandler = async (req, res, next) => {
    try {
      const refreshToken = req.cookies?.[REFRESH_COOKIE] as string | undefined;
      if (refreshToken) {
        const { verifyRefreshToken } = await import(
          "../infrastructure/token.js"
        );
        try {
          const payload = await verifyRefreshToken(refreshToken);
          await this.authService.logout(payload.sid);
        } catch {
          // Token invalid/expired — clear cookie anyway
        }
      }

      clearRefreshCookie(res);
      res.json(successResponse({ message: "Logged out" }));
    } catch (err) {
      next(err);
    }
  };

  me: RequestHandler = async (req, res, next) => {
    try {
      const user = await this.userService.getUser(req.user!.id);
      res.json(successResponse(user));
    } catch (err) {
      next(err);
    }
  };

  createUser: RequestHandler = async (req, res, next) => {
    try {
      const { name, email, roles } = req.body;
      const result = await this.userService.createUser(name, email, roles);

      const activationUrl = `${config.client.url}/activate?token=${result.activationToken}`;
      const { subject, html } = buildActivationEmail(name, activationUrl);

      sendMail(email, subject, html).catch((err) => {
        logger.error("Failed to send activation email", {
          userId: result.id,
          email,
          error: err,
        });
      });

      res.status(201).json(
        successResponse({
          id: result.id,
          name: result.name,
          email: result.email,
          activationUrl,
        }),
      );
    } catch (err) {
      next(err);
    }
  };

  resendInvitation: RequestHandler = async (req, res, next) => {
    try {
      const id = req.params["id"] as string;
      const result = await this.userService.resendInvitation(id, req.user!.id);

      const activationUrl = `${config.client.url}/activate?token=${result.activationToken}`;
      const { subject, html } = buildActivationEmail(
        result.name,
        activationUrl,
      );

      // Awaited (unlike on create) so the admin learns about delivery
      // failures. The new token is already saved, so a retry just issues
      // another one.
      try {
        await sendMail(result.email, subject, html);
      } catch (err) {
        logger.error("Failed to resend activation email", {
          userId: result.id,
          error: err,
        });
        throw new AppError(
          502,
          "The new invitation was created but the email could not be sent. Try again.",
          "EMAIL_FAILED",
        );
      }

      res.json(successResponse({ message: "Invitation sent" }));
    } catch (err) {
      next(err);
    }
  };

  /**
   * Generate a fresh, copyable activation link for a PENDING user without
   * requiring email delivery to succeed. Accessible to Admin & President.
   */
  generateInvitationLink: RequestHandler = async (req, res, next) => {
    try {
      const id = req.params["id"] as string;
      const result = await this.userService.resendInvitation(id, req.user!.id);
      const activationUrl = `${config.client.url}/activate?token=${result.activationToken}`;

      res.json(
        successResponse({
          userId: result.id,
          name: result.name,
          email: result.email,
          activationUrl,
          expiresInDays: 7,
        }),
      );
    } catch (err) {
      next(err);
    }
  };

  activate: RequestHandler = async (req, res, next) => {
    try {
      const { token, password } = req.body;
      await this.userService.activateUser(token, password);
      res.json(successResponse({ message: "Account activated" }));
    } catch (err) {
      next(err);
    }
  };

  listUsers: RequestHandler = async (_req, res, next) => {
    try {
      const users = await this.userService.listUsers();
      res.json(successResponse(users));
    } catch (err) {
      next(err);
    }
  };

  getUser: RequestHandler = async (req, res, next) => {
    try {
      const id = req.params["id"] as string;
      const user = await this.userService.getUser(id);
      res.json(successResponse(user));
    } catch (err) {
      next(err);
    }
  };

  updateUserRoles: RequestHandler = async (req, res, next) => {
    try {
      const id = req.params["id"] as string;
      const { roles } = req.body;
      const user = await this.userService.updateUserRoles(id, roles);
      res.json(successResponse(user));
    } catch (err) {
      next(err);
    }
  };

  updateUserStatus: RequestHandler = async (req, res, next) => {
    try {
      const id = req.params["id"] as string;
      const { status } = req.body;
      const user = await this.userService.setStatus(id, status, req.user!.id);
      res.json(successResponse(user));
    } catch (err) {
      next(err);
    }
  };

  deleteUser: RequestHandler = async (req, res, next) => {
    try {
      const id = req.params["id"] as string;
      await this.userService.deleteUser(id, req.user!.id);
      res.json(successResponse({ message: "User deleted" }));
    } catch (err) {
      next(err);
    }
  };

  listRoles: RequestHandler = async (_req, res, next) => {
    try {
      const roles = await this.userService.listRoles();
      res.json(successResponse(roles));
    } catch (err) {
      next(err);
    }
  };
}
