import type { RequestHandler } from "express";
import { ForbiddenError } from "../errors/app-error.js";
import type { PermissionCode } from "../permissions.js";

export function authorize(...required: PermissionCode[]): RequestHandler {
  return (req, _res, next) => {
    const user = req.user;
    if (!user) {
      next(new ForbiddenError("Not authenticated"));
      return;
    }

    const hasPermission = required.every((perm) =>
      user.permissions.includes(perm),
    );

    if (!hasPermission) {
      next(new ForbiddenError("Insufficient permissions"));
      return;
    }

    next();
  };
}

export function authorizeAny(...required: PermissionCode[]): RequestHandler {
  return (req, _res, next) => {
    const user = req.user;
    if (!user) {
      next(new ForbiddenError("Not authenticated"));
      return;
    }

    const hasAny = required.some((perm) => user.permissions.includes(perm));

    if (!hasAny) {
      next(new ForbiddenError("Insufficient permissions"));
      return;
    }

    next();
  };
}
