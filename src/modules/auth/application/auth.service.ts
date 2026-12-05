import { createHash } from "node:crypto";
import {
  UnauthorizedError,
  ForbiddenError,
} from "../../../common/errors/app-error.js";
import { config } from "../../../config/index.js";
import { verifyPassword } from "../infrastructure/password.js";
import {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  parseDuration,
} from "../infrastructure/token.js";
import type { SessionRepository } from "../infrastructure/session.repository.js";
import type { UserRepository } from "../infrastructure/user.repository.js";

interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

interface LoginResult {
  tokens: AuthTokens;
  user: { id: string; name: string; email: string; roles: string[] };
}

export class AuthService {
  constructor(
    private readonly userRepo: UserRepository,
    private readonly sessionRepo: SessionRepository,
  ) {}

  async login(email: string, password: string): Promise<LoginResult> {
    const user = await this.userRepo.findByEmailWithAuth(email);

    if (!user || !user.passwordHash) {
      throw new UnauthorizedError("Invalid email or password");
    }

    if (user.status === "INACTIVE") {
      throw new ForbiddenError(
        "Account is deactivated. Contact an administrator.",
      );
    }

    if (user.status !== "ACTIVE") {
      throw new ForbiddenError("Account not activated");
    }

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedError("Invalid email or password");
    }

    const tokens = await this.createSession(
      user.id,
      user.roles,
      user.permissions,
    );

    return {
      tokens,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        roles: user.roles,
      },
    };
  }

  async refresh(rawRefreshToken: string): Promise<AuthTokens> {
    const payload = await verifyRefreshToken(rawRefreshToken);

    const session = await this.sessionRepo.findById(payload.sid);
    if (!session) {
      throw new UnauthorizedError("Session not found");
    }

    const tokenHash = this.hashToken(rawRefreshToken);
    if (tokenHash !== session.refreshTokenHash) {
      await this.sessionRepo.deleteAllByUserId(session.userId);
      throw new UnauthorizedError("Token reuse detected");
    }

    if (session.expiresAt < new Date()) {
      await this.sessionRepo.deleteById(session.id);
      throw new UnauthorizedError("Session expired");
    }

    await this.sessionRepo.deleteById(session.id);

    const user = await this.userRepo.findByIdWithAuth(session.userId);
    if (!user || user.status !== "ACTIVE") {
      throw new UnauthorizedError("User not found or inactive");
    }

    return this.createSession(user.id, user.roles, user.permissions);
  }

  async logout(sessionId: string): Promise<void> {
    await this.sessionRepo.deleteById(sessionId);
  }

  async logoutAll(userId: string): Promise<void> {
    await this.sessionRepo.deleteAllByUserId(userId);
  }

  private async createSession(
    userId: string,
    roles: string[],
    permissions: string[],
  ): Promise<AuthTokens> {
    const refreshExpiresMs = parseDuration(config.jwt.refreshExpiresIn);
    const expiresAt = new Date(Date.now() + refreshExpiresMs);

    const session = await this.sessionRepo.create(
      userId,
      "pending",
      expiresAt,
    );

    const [accessToken, refreshToken] = await Promise.all([
      signAccessToken({ sub: userId, roles, permissions }),
      signRefreshToken({ sub: userId, sid: session.id }),
    ]);

    await this.sessionRepo.updateHash(session.id, this.hashToken(refreshToken));

    return { accessToken, refreshToken };
  }

  private hashToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }
}
