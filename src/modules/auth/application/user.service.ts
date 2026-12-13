import { randomBytes, createHash } from "node:crypto";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../../common/errors/app-error.js";
import { hashPassword } from "../infrastructure/password.js";
import type { UserRepository } from "../infrastructure/user.repository.js";

interface CreateUserResult {
  id: string;
  name: string;
  email: string;
  activationToken: string;
}

const ACTIVATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function generateActivationToken() {
  const activationToken = randomBytes(32).toString("hex");
  return {
    activationToken,
    activationTokenHash: createHash("sha256")
      .update(activationToken)
      .digest("hex"),
    activationExpiresAt: new Date(Date.now() + ACTIVATION_TTL_MS),
  };
}

export class UserService {
  constructor(private readonly userRepo: UserRepository) {}

  async createUser(
    name: string,
    email: string,
    roleNames: string[],
  ): Promise<CreateUserResult> {
    const existing = await this.userRepo.findByEmail(email);
    if (existing) {
      throw new ConflictError(
        existing.deletedAt
          ? "This email belongs to a deleted user and cannot be reused"
          : "A user with this email already exists",
      );
    }

    const { activationToken, activationTokenHash, activationExpiresAt } =
      generateActivationToken();

    const user = await this.userRepo.create({
      name,
      email,
      activationTokenHash,
      activationExpiresAt,
      roleNames,
    });

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      activationToken,
    };
  }

  /**
   * Issue a fresh activation token for a user who hasn't activated yet.
   * The previous token is overwritten, so the old link stops working.
   */
  async resendInvitation(
    id: string,
    actorId: string,
  ): Promise<CreateUserResult> {
    const user = await this.userRepo.findById(id);
    if (!user) throw new NotFoundError("User not found");

    if (user.status !== "PENDING") {
      throw new BadRequestError(
        "Only users who have not activated their account can be re-invited",
      );
    }

    const { activationToken, activationTokenHash, activationExpiresAt } =
      generateActivationToken();
    await this.userRepo.rotateActivationToken(
      id,
      activationTokenHash,
      activationExpiresAt,
      actorId,
    );

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      activationToken,
    };
  }

  async activateUser(token: string, password: string): Promise<void> {
    if (password.length < 8) {
      throw new BadRequestError("Password must be at least 8 characters");
    }

    const tokenHash = createHash("sha256").update(token).digest("hex");
    const user = await this.userRepo.findByActivationTokenHash(tokenHash);

    if (!user) {
      throw new BadRequestError("Invalid activation token");
    }

    if (user.activationExpiresAt && user.activationExpiresAt < new Date()) {
      throw new BadRequestError("Activation token has expired");
    }

    if (user.status === "ACTIVE") {
      throw new BadRequestError("Account is already activated");
    }

    const passwordHash = await hashPassword(password);
    await this.userRepo.activate(user.id, passwordHash);
  }

  async listUsers() {
    return this.userRepo.findAll();
  }

  async getUser(id: string) {
    const user = await this.userRepo.findByIdWithAuth(id);
    if (!user) throw new NotFoundError("User not found");
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      status: user.status,
      roles: user.roles,
      permissions: user.permissions,
      memberId: user.memberId ?? null,
      rolePermissions: await this.userRepo.findRolesWithPermissions(user.id),
    };
  }

  async updateUserRoles(id: string, roleNames: string[]) {
    const user = await this.userRepo.findById(id);
    if (!user) throw new NotFoundError("User not found");

    await this.userRepo.replaceRoles(id, roleNames);
    return this.getUser(id);
  }

  async setStatus(
    id: string,
    status: "ACTIVE" | "INACTIVE",
    actorId: string,
  ) {
    const user = await this.userRepo.findByIdWithAuth(id);
    if (!user) throw new NotFoundError("User not found");

    if (user.status === "PENDING") {
      throw new BadRequestError(
        "This user has not activated their account yet",
      );
    }
    if (user.status === status) {
      throw new BadRequestError(`User is already ${status.toLowerCase()}`);
    }

    if (status === "INACTIVE") {
      await this.assertCanRemove(user, actorId, "deactivate");
    }

    await this.userRepo.updateStatus(id, status, actorId);
    return this.getUser(id);
  }

  async deleteUser(id: string, actorId: string): Promise<void> {
    const user = await this.userRepo.findByIdWithAuth(id);
    if (!user) throw new NotFoundError("User not found");

    await this.assertCanRemove(user, actorId, "delete");
    await this.userRepo.softDelete(id, actorId);
  }

  /** Shared guard for deactivate/delete: no self-lockout, keep one admin. */
  private async assertCanRemove(
    user: { id: string; status: string; roles: string[] },
    actorId: string,
    verb: "deactivate" | "delete",
  ): Promise<void> {
    if (user.id === actorId) {
      throw new ForbiddenError(`You cannot ${verb} your own account`);
    }

    if (user.roles.includes("admin") && user.status === "ACTIVE") {
      const otherAdmins = await this.userRepo.countActiveAdmins(user.id);
      if (otherAdmins === 0) {
        throw new ConflictError(
          `Cannot ${verb} the last active admin`,
          "LAST_ADMIN",
        );
      }
    }
  }

  async listRoles() {
    return this.userRepo.findAllRoles();
  }
}
