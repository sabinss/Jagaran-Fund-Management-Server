import { SignJWT, jwtVerify, errors } from "jose";
import { config } from "../../../config/index.js";
import { UnauthorizedError } from "../../../common/errors/app-error.js";

const accessKey = new TextEncoder().encode(config.jwt.accessSecret);
const refreshKey = new TextEncoder().encode(config.jwt.refreshSecret);

export interface AccessTokenPayload {
  sub: string;
  roles: string[];
  permissions: string[];
}

export interface RefreshTokenPayload {
  sub: string;
  sid: string;
}

export async function signAccessToken(
  payload: AccessTokenPayload,
): Promise<string> {
  return new SignJWT({ roles: payload.roles, permissions: payload.permissions })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(payload.sub)
    .setIssuedAt()
    .setExpirationTime(config.jwt.accessExpiresIn)
    .sign(accessKey);
}

export async function signRefreshToken(
  payload: RefreshTokenPayload,
): Promise<string> {
  return new SignJWT({ sid: payload.sid })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(payload.sub)
    .setIssuedAt()
    .setExpirationTime(config.jwt.refreshExpiresIn)
    .sign(refreshKey);
}

export async function verifyAccessToken(
  token: string,
): Promise<AccessTokenPayload> {
  try {
    const { payload } = await jwtVerify(token, accessKey);
    return {
      sub: payload.sub!,
      roles: payload["roles"] as string[],
      permissions: payload["permissions"] as string[],
    };
  } catch (err) {
    if (err instanceof errors.JWTExpired) {
      throw new UnauthorizedError("Token expired");
    }
    throw new UnauthorizedError("Invalid token");
  }
}

export async function verifyRefreshToken(
  token: string,
): Promise<RefreshTokenPayload> {
  try {
    const { payload } = await jwtVerify(token, refreshKey);
    return {
      sub: payload.sub!,
      sid: payload["sid"] as string,
    };
  } catch (err) {
    if (err instanceof errors.JWTExpired) {
      throw new UnauthorizedError("Refresh token expired");
    }
    throw new UnauthorizedError("Invalid refresh token");
  }
}

export function parseDuration(duration: string): number {
  const match = duration.match(/^(\d+)([smhd])$/);
  if (!match) throw new Error(`Invalid duration format: ${duration}`);
  const value = parseInt(match[1]!, 10);
  const unit = match[2]!;
  const ms: Record<string, number> = {
    s: 1_000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
  };
  return value * ms[unit]!;
}
