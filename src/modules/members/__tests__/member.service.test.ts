import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemberService } from "../application/member.service.js";
import type { MemberRepository } from "../infrastructure/member.repository.js";

function createMockRepo(): MemberRepository {
  return {
    findAll: vi.fn(),
    softDelete: vi.fn(),
    recordAudit: vi.fn(),
    countOpenLoans: vi.fn(),
    findById: vi.fn(),
    findByMemberNumber: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    nextMemberNumber: vi.fn(),
    existsByUserId: vi.fn(),
    importMany: vi.fn(),
  } as unknown as MemberRepository;
}

describe("MemberService", () => {
  let service: MemberService;
  let repo: ReturnType<typeof createMockRepo>;

  beforeEach(() => {
    repo = createMockRepo();
    service = new MemberService(repo);
  });

  describe("create", () => {
    it("creates a member with auto-assigned number", async () => {
      vi.mocked(repo.nextMemberNumber).mockResolvedValue(5);
      vi.mocked(repo.findByMemberNumber).mockResolvedValue(null);
      vi.mocked(repo.create).mockResolvedValue({
        id: "uuid-1",
        memberNumber: 5,
        memberCode: null,
        fullName: "Sita Sharma",
        phone: "9841234567",
        address: null,
        joinDate: new Date("2024-01-15"),
        status: "ACTIVE",
        userId: null,
        deletedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.create({
        fullName: "Sita Sharma",
        phone: "9841234567",
        joinDate: "2024-01-15",
      });

      expect(result.memberNumber).toBe(5);
      expect(result.fullName).toBe("Sita Sharma");
      expect(repo.nextMemberNumber).toHaveBeenCalled();
      expect(repo.create).toHaveBeenCalledWith({
        memberNumber: 5,
        memberCode: "SIT-SHA-005",
        fullName: "Sita Sharma",
        phone: "9841234567",
        address: undefined,
        joinDate: new Date("2024-01-15"),
        userId: undefined,
      });
    });

    it("uses provided member number", async () => {
      vi.mocked(repo.findByMemberNumber).mockResolvedValue(null);
      vi.mocked(repo.create).mockResolvedValue({
        id: "uuid-1",
        memberNumber: 10,
        memberCode: null,
        fullName: "Ram Thapa",
        phone: null,
        address: null,
        joinDate: new Date("2024-01-15"),
        status: "ACTIVE",
        userId: null,
        deletedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.create({
        memberNumber: 10,
        fullName: "Ram Thapa",
        joinDate: "2024-01-15",
      });

      expect(result.memberNumber).toBe(10);
      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({ memberNumber: 10, memberCode: "RAM-THA-010" }),
      );
      expect(repo.nextMemberNumber).not.toHaveBeenCalled();
    });

    it("throws conflict when member number is taken", async () => {
      vi.mocked(repo.findByMemberNumber).mockResolvedValue({
        id: "existing",
      } as never);

      await expect(
        service.create({
          memberNumber: 1,
          fullName: "Test",
          joinDate: "2024-01-01",
        }),
      ).rejects.toThrow("Member number 1 is already taken");
    });

    it("throws conflict when user is already linked", async () => {
      vi.mocked(repo.findByMemberNumber).mockResolvedValue(null);
      vi.mocked(repo.existsByUserId).mockResolvedValue(true);

      await expect(
        service.create({
          fullName: "Test",
          joinDate: "2024-01-01",
          userId: "user-1",
        }),
      ).rejects.toThrow("already linked");
    });
  });

  describe("update", () => {
    it("updates member fields", async () => {
      vi.mocked(repo.findById).mockResolvedValue({
        id: "uuid-1",
        memberNumber: 1,
        memberCode: null,
        fullName: "Old Name",
        phone: null,
        address: null,
        joinDate: new Date(),
        status: "ACTIVE",
        userId: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        user: null,
      });
      vi.mocked(repo.update).mockResolvedValue({
        id: "uuid-1",
        memberNumber: 1,
        memberCode: null,
        fullName: "New Name",
        phone: "123",
        address: null,
        joinDate: new Date(),
        status: "ACTIVE",
        userId: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        user: null,
      });

      const result = await service.update("uuid-1", {
        fullName: "New Name",
        phone: "123",
      });

      expect(result.fullName).toBe("New Name");
    });

    it("throws not found for missing member", async () => {
      vi.mocked(repo.findById).mockResolvedValue(null);

      await expect(
        service.update("nonexistent", { fullName: "Test" }),
      ).rejects.toThrow("Member not found");
    });
  });

  describe("update (status permission)", () => {
    const existing = {
      id: "uuid-1",
      status: "ACTIVE",
      userId: null,
      user: null,
    } as never;

    it("rejects a status change without the deactivate permission", async () => {
      vi.mocked(repo.findById).mockResolvedValue(existing);

      await expect(
        service.update("uuid-1", { status: "INACTIVE" }),
      ).rejects.toThrow("Insufficient permissions");
      expect(repo.update).not.toHaveBeenCalled();
    });

    it("allows an unchanged status without the permission", async () => {
      vi.mocked(repo.findById).mockResolvedValue(existing);
      vi.mocked(repo.update).mockResolvedValue(existing);

      await service.update("uuid-1", { status: "ACTIVE", fullName: "Same" });
      expect(repo.update).toHaveBeenCalled();
    });

    it("allows a status change with the permission", async () => {
      vi.mocked(repo.findById).mockResolvedValue(existing);
      vi.mocked(repo.update).mockResolvedValue(existing);

      await service.update(
        "uuid-1",
        { status: "INACTIVE" },
        { canChangeStatus: true },
      );
      expect(repo.update).toHaveBeenCalled();
    });
  });

  describe("delete (soft)", () => {
    it("soft deletes a member without open loans", async () => {
      vi.mocked(repo.findById).mockResolvedValue({ id: "uuid-1" } as never);
      vi.mocked(repo.countOpenLoans).mockResolvedValue(0);

      await service.delete("uuid-1", "actor-1");
      expect(repo.softDelete).toHaveBeenCalledWith("uuid-1", "actor-1");
    });

    it("blocks deletion when the member has open loans", async () => {
      vi.mocked(repo.findById).mockResolvedValue({ id: "uuid-1" } as never);
      vi.mocked(repo.countOpenLoans).mockResolvedValue(1);

      await expect(service.delete("uuid-1", "actor-1")).rejects.toThrow(
        "pending or outstanding loans",
      );
      expect(repo.softDelete).not.toHaveBeenCalled();
    });

    it("throws not found for a missing/already deleted member", async () => {
      vi.mocked(repo.findById).mockResolvedValue(null);

      await expect(service.delete("nope", "actor-1")).rejects.toThrow(
        "Member not found",
      );
    });
  });

  describe("updateStatus", () => {
    it("changes member status", async () => {
      vi.mocked(repo.findById).mockResolvedValue({
        id: "uuid-1",
        status: "ACTIVE",
        user: null,
      } as never);
      vi.mocked(repo.update).mockResolvedValue({
        id: "uuid-1",
        status: "INACTIVE",
        user: null,
      } as never);

      const result = await service.updateStatus("uuid-1", "INACTIVE");
      expect(result.status).toBe("INACTIVE");
    });

    it("throws when setting same status", async () => {
      vi.mocked(repo.findById).mockResolvedValue({
        id: "uuid-1",
        status: "ACTIVE",
        user: null,
      } as never);

      await expect(
        service.updateStatus("uuid-1", "ACTIVE"),
      ).rejects.toThrow("already active");
    });
  });

  describe("importMembers", () => {
    it("parses and imports rows", async () => {
      vi.mocked(repo.importMany).mockResolvedValue(3);

      const result = await service.importMembers([
        { memberNumber: 1, fullName: "A", joinDate: "2024-01-01" },
        { memberNumber: 2, fullName: "B", joinDate: "2024-01-01" },
        { memberNumber: 3, fullName: "C", joinDate: "2024-01-01" },
      ]);

      expect(result.imported).toBe(3);
      expect(result.total).toBe(3);
      expect(result.skipped).toBe(0);
    });

    it("reports skipped duplicates", async () => {
      vi.mocked(repo.importMany).mockResolvedValue(2);

      const result = await service.importMembers([
        { memberNumber: 1, fullName: "A", joinDate: "2024-01-01" },
        { memberNumber: 2, fullName: "B", joinDate: "2024-01-01" },
        { memberNumber: 3, fullName: "C", joinDate: "2024-01-01" },
      ]);

      expect(result.imported).toBe(2);
      expect(result.skipped).toBe(1);
    });
  });
});
