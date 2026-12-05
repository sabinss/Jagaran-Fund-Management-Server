import { describe, it, expect, vi, beforeEach } from "vitest";
import { UserService } from "../application/user.service.js";
import type { UserRepository } from "../infrastructure/user.repository.js";

function createMockRepo(): UserRepository {
  return {
    findByEmail: vi.fn(),
    findByIdWithAuth: vi.fn(),
    updateStatus: vi.fn(),
    softDelete: vi.fn(),
    countActiveAdmins: vi.fn(),
    findRolesWithPermissions: vi.fn().mockResolvedValue([]),
  } as unknown as UserRepository;
}

function authUser(overrides: Partial<{ status: string; roles: string[] }> = {}) {
  return {
    id: "user-1",
    name: "Test User 001",
    email: "test.user.001@example.test",
    status: "ACTIVE",
    passwordHash: "x",
    roles: ["member"],
    permissions: [],
    ...overrides,
  };
}

describe("UserService status / delete", () => {
  let service: UserService;
  let repo: ReturnType<typeof createMockRepo>;

  beforeEach(() => {
    repo = createMockRepo();
    service = new UserService(repo);
  });

  it("deactivates an active user", async () => {
    vi.mocked(repo.findByIdWithAuth)
      .mockResolvedValueOnce(authUser())
      .mockResolvedValueOnce(authUser({ status: "INACTIVE" }));

    const result = await service.setStatus("user-1", "INACTIVE", "actor-1");

    expect(repo.updateStatus).toHaveBeenCalledWith(
      "user-1",
      "INACTIVE",
      "actor-1",
    );
    expect(result.status).toBe("INACTIVE");
  });

  it("refuses to deactivate yourself", async () => {
    vi.mocked(repo.findByIdWithAuth).mockResolvedValue(authUser());

    await expect(
      service.setStatus("user-1", "INACTIVE", "user-1"),
    ).rejects.toThrow("your own account");
    expect(repo.updateStatus).not.toHaveBeenCalled();
  });

  it("refuses to change status of a pending user", async () => {
    vi.mocked(repo.findByIdWithAuth).mockResolvedValue(
      authUser({ status: "PENDING" }),
    );

    await expect(
      service.setStatus("user-1", "INACTIVE", "actor-1"),
    ).rejects.toThrow("not activated");
  });

  it("refuses to deactivate the last active admin", async () => {
    vi.mocked(repo.findByIdWithAuth).mockResolvedValue(
      authUser({ roles: ["admin"] }),
    );
    vi.mocked(repo.countActiveAdmins).mockResolvedValue(0);

    await expect(
      service.setStatus("user-1", "INACTIVE", "actor-1"),
    ).rejects.toThrow("last active admin");
  });

  it("reactivates an inactive user", async () => {
    vi.mocked(repo.findByIdWithAuth)
      .mockResolvedValueOnce(authUser({ status: "INACTIVE" }))
      .mockResolvedValueOnce(authUser());

    await service.setStatus("user-1", "ACTIVE", "actor-1");
    expect(repo.updateStatus).toHaveBeenCalledWith("user-1", "ACTIVE", "actor-1");
  });

  it("soft deletes a user", async () => {
    vi.mocked(repo.findByIdWithAuth).mockResolvedValue(authUser());

    await service.deleteUser("user-1", "actor-1");
    expect(repo.softDelete).toHaveBeenCalledWith("user-1", "actor-1");
  });

  it("refuses to delete yourself", async () => {
    vi.mocked(repo.findByIdWithAuth).mockResolvedValue(authUser());

    await expect(service.deleteUser("user-1", "user-1")).rejects.toThrow(
      "your own account",
    );
  });

  it("refuses to delete the last active admin", async () => {
    vi.mocked(repo.findByIdWithAuth).mockResolvedValue(
      authUser({ roles: ["admin"] }),
    );
    vi.mocked(repo.countActiveAdmins).mockResolvedValue(0);

    await expect(service.deleteUser("user-1", "actor-1")).rejects.toThrow(
      "last active admin",
    );
  });

  it("returns not found for missing or already deleted users", async () => {
    vi.mocked(repo.findByIdWithAuth).mockResolvedValue(null);

    await expect(service.deleteUser("nope", "actor-1")).rejects.toThrow(
      "User not found",
    );
  });
});

describe("UserService resendInvitation", () => {
  let service: UserService;
  let repo: ReturnType<typeof createMockRepo>;

  const pendingUser = {
    id: "user-1",
    name: "Test User 001",
    email: "test.user.001@example.test",
    status: "PENDING",
  };

  beforeEach(() => {
    repo = {
      findById: vi.fn(),
      rotateActivationToken: vi.fn(),
    } as unknown as UserRepository;
    service = new UserService(repo);
  });

  it("issues a new token and stores only its hash", async () => {
    vi.mocked(repo.findById).mockResolvedValue(pendingUser as never);

    const result = await service.resendInvitation("user-1", "actor-1");

    expect(result.activationToken).toMatch(/^[0-9a-f]{64}$/);
    const [id, hash, expiresAt, actor] = vi.mocked(repo.rotateActivationToken)
      .mock.calls[0]!;
    expect(id).toBe("user-1");
    expect(actor).toBe("actor-1");
    expect(hash).not.toBe(result.activationToken);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("generates a different token on every resend", async () => {
    vi.mocked(repo.findById).mockResolvedValue(pendingUser as never);

    const first = await service.resendInvitation("user-1", "actor-1");
    const second = await service.resendInvitation("user-1", "actor-1");

    expect(first.activationToken).not.toBe(second.activationToken);
  });

  it("refuses users who are already active or inactive", async () => {
    for (const status of ["ACTIVE", "INACTIVE"]) {
      vi.mocked(repo.findById).mockResolvedValue({
        ...pendingUser,
        status,
      } as never);
      await expect(
        service.resendInvitation("user-1", "actor-1"),
      ).rejects.toThrow("have not activated");
    }
    expect(repo.rotateActivationToken).not.toHaveBeenCalled();
  });

  it("returns not found for missing users", async () => {
    vi.mocked(repo.findById).mockResolvedValue(null);

    await expect(service.resendInvitation("nope", "actor-1")).rejects.toThrow(
      "User not found",
    );
  });
});
