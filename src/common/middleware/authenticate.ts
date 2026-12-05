import type { RequestHandler } from "express";
import { verifyAccessToken } from "../../modules/auth/infrastructure/token.js";

export const authenticate: RequestHandler = async (req, _res, next) => {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      const { UnauthorizedError } = await import("../errors/app-error.js");
      throw new UnauthorizedError("Missing authorization header");
    }

    const token = header.slice(7);
    const payload = await verifyAccessToken(token);

    req.user = {
      id: payload.sub,
      roles: payload.roles,
      permissions: payload.permissions,
    };

    next();
  } catch (err) {
    next(err);
  }
};
