import { describe, it, expect } from "vitest";
import { toMemberListItem } from "../infrastructure/member.repository.js";

const baseMember = {
  id: "m-1",
  memberNumber: 1,
  memberCode: "SAB-SHR-001",
  fullName: "Sabin Shrestha",
  phone: null,
  address: null,
  joinDate: new Date("2023-01-15"),
  status: "ACTIVE" as const,
  userId: "u-1",
  deletedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function account(overrides: Partial<{ status: string; deletedAt: Date | null }> = {}) {
  return {
    id: "u-1",
    name: "Sabin",
    email: "sabin@example.com",
    status: "ACTIVE",
    deletedAt: null,
    userRoles: [{ role: { name: "president" } }, { role: { name: "member" } }],
    ...overrides,
  };
}

describe("toMemberListItem", () => {
  it("returns the linked account's role names", () => {
    const item = toMemberListItem({ ...baseMember, user: account() });
    expect(item.accountRoles).toEqual(["president", "member"]);
    expect(item.user).toEqual({ id: "u-1", name: "Sabin", email: "sabin@example.com" });
  });

  it("strips account internals from the user object", () => {
    const item = toMemberListItem({ ...baseMember, user: account() });
    expect(item.user).not.toHaveProperty("status");
    expect(item.user).not.toHaveProperty("userRoles");
  });

  it("returns no roles for an unlinked member", () => {
    const item = toMemberListItem({ ...baseMember, userId: null, user: null });
    expect(item.accountRoles).toEqual([]);
    expect(item.user).toBeNull();
  });

  it("hides roles from an inactive account", () => {
    const item = toMemberListItem({ ...baseMember, user: account({ status: "INACTIVE" }) });
    expect(item.accountRoles).toEqual([]);
  });

  it("hides roles from a deleted account", () => {
    const item = toMemberListItem({
      ...baseMember,
      user: account({ deletedAt: new Date() }),
    });
    expect(item.accountRoles).toEqual([]);
  });
});
