import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { createApp } from "../../../app.js";
import { prisma } from "../../../common/db/prisma.js";
import { hashPassword } from "../infrastructure/password.js";

const app = createApp();
const PASSWORD = "Test_password_001";
const EMAIL_SUFFIX = "@lifecycle.test";

let adminToken: string;
let memberRoleToken: string; // lacks deactivate/delete permissions
let targetUserId: string;
let targetEmail: string;
let targetMemberId: string;

async function login(email: string, password: string) {
  return request(app).post("/api/v1/auth/login").send({ email, password });
}

beforeAll(async () => {
  const admin = await login("admin@kosh.local", "admin123");
  adminToken = admin.body.data.accessToken;

  const passwordHash = await hashPassword(PASSWORD);
  const memberRole = await prisma.role.findUniqueOrThrow({
    where: { name: "member" },
  });

  const makeUser = (name: string) =>
    prisma.user.create({
      data: {
        name,
        email: `${name.toLowerCase().replaceAll(" ", ".")}${EMAIL_SUFFIX}`,
        status: "ACTIVE",
        passwordHash,
        userRoles: { create: { roleId: memberRole.id } },
      },
    });

  const plain = await makeUser("Test Plain 001");
  const target = await makeUser("Test Target 001");
  targetUserId = target.id;
  targetEmail = target.email;

  const plainLogin = await login(plain.email, PASSWORD);
  memberRoleToken = plainLogin.body.data.accessToken;

  const member = await prisma.member.create({
    data: {
      memberNumber: 900001,
      fullName: "Lifecycle Check Member 001",
      joinDate: new Date("2024-01-01"),
      userId: target.id,
    },
  });
  targetMemberId = member.id;
});

afterAll(async () => {
  await prisma.auditLog.deleteMany({
    where: { entityId: { in: [targetUserId, targetMemberId] } },
  });
  await prisma.member.deleteMany({ where: { id: targetMemberId } });
  await prisma.user.deleteMany({
    where: { email: { endsWith: EMAIL_SUFFIX } },
  });
  await prisma.$disconnect();
});

describe("User deactivate / soft delete", () => {
  it("rejects users without the permission (403)", async () => {
    const patch = await request(app)
      .patch(`/api/v1/auth/users/${targetUserId}/status`)
      .set("Authorization", `Bearer ${memberRoleToken}`)
      .send({ status: "INACTIVE" });
    expect(patch.status).toBe(403);

    const del = await request(app)
      .delete(`/api/v1/auth/users/${targetUserId}`)
      .set("Authorization", `Bearer ${memberRoleToken}`);
    expect(del.status).toBe(403);
  });

  it("deactivates a user and blocks login", async () => {
    const res = await request(app)
      .patch(`/api/v1/auth/users/${targetUserId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "INACTIVE" });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe("INACTIVE");

    const attempt = await login(targetEmail, PASSWORD);
    expect(attempt.status).toBe(403);
    expect(attempt.body.error.message).toMatch(/deactivated/i);
  });

  it("reactivates a user", async () => {
    const res = await request(app)
      .patch(`/api/v1/auth/users/${targetUserId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "ACTIVE" });
    expect(res.status).toBe(200);

    const attempt = await login(targetEmail, PASSWORD);
    expect(attempt.status).toBe(200);
  });

  it("prevents an admin from deleting themselves", async () => {
    const me = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${adminToken}`);
    const res = await request(app)
      .delete(`/api/v1/auth/users/${me.body.data.id}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).toBe(403);
  });

  it("soft deletes a user: hidden, row kept, login blocked, member unlinked", async () => {
    const res = await request(app)
      .delete(`/api/v1/auth/users/${targetUserId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).toBe(200);

    const list = await request(app)
      .get("/api/v1/auth/users")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(
      list.body.data.some((u: { id: string }) => u.id === targetUserId),
    ).toBe(false);

    const get = await request(app)
      .get(`/api/v1/auth/users/${targetUserId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(get.status).toBe(404);

    const attempt = await login(targetEmail, PASSWORD);
    expect(attempt.status).toBe(401);

    const row = await prisma.user.findUnique({ where: { id: targetUserId } });
    expect(row?.deletedAt).not.toBeNull();

    const member = await prisma.member.findUnique({
      where: { id: targetMemberId },
    });
    expect(member?.userId).toBeNull();

    const audit = await prisma.auditLog.findFirst({
      where: { entityId: targetUserId, action: "SOFT_DELETE" },
    });
    expect(audit).not.toBeNull();
  });
});

describe("Member deactivate / soft delete", () => {
  it("rejects users without the permission (403)", async () => {
    const patch = await request(app)
      .patch(`/api/v1/members/${targetMemberId}/status`)
      .set("Authorization", `Bearer ${memberRoleToken}`)
      .send({ status: "INACTIVE" });
    expect(patch.status).toBe(403);

    const del = await request(app)
      .delete(`/api/v1/members/${targetMemberId}`)
      .set("Authorization", `Bearer ${memberRoleToken}`);
    expect(del.status).toBe(403);
  });

  it("deactivates then reactivates a member", async () => {
    const off = await request(app)
      .patch(`/api/v1/members/${targetMemberId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "INACTIVE" });
    expect(off.status).toBe(200);
    expect(off.body.data.status).toBe("INACTIVE");

    const on = await request(app)
      .patch(`/api/v1/members/${targetMemberId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "ACTIVE" });
    expect(on.status).toBe(200);
    expect(on.body.data.status).toBe("ACTIVE");
  });

  it("soft deletes a member: hidden but row kept", async () => {
    const res = await request(app)
      .delete(`/api/v1/members/${targetMemberId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).toBe(200);

    const get = await request(app)
      .get(`/api/v1/members/${targetMemberId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(get.status).toBe(404);

    const list = await request(app)
      .get("/api/v1/members?search=Lifecycle%20Check")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(list.body.data).toHaveLength(0);

    const row = await prisma.member.findUnique({
      where: { id: targetMemberId },
    });
    expect(row?.deletedAt).not.toBeNull();

    const again = await request(app)
      .delete(`/api/v1/members/${targetMemberId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(again.status).toBe(404);
  });
});

describe("User detail: permissions by role", () => {
  it("returns each assigned role with the permissions it grants", async () => {
    // Use the admin account: the fixture users are soft-deleted above.
    const me = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${adminToken}`);
    const adminId = me.body.data.id as string;

    const res = await request(app)
      .get(`/api/v1/auth/users/${adminId}`)
      .set("Authorization", `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    const { roles, rolePermissions, permissions } = res.body.data as {
      roles: string[];
      rolePermissions: Array<{ name: string; permissions: string[] }>;
      permissions: string[];
    };

    expect(rolePermissions.map((r) => r.name)).toEqual(roles);

    const admin = rolePermissions.find((r) => r.name === "admin");
    expect(admin).toBeDefined();
    expect(admin!.permissions).toContain("auth:manage_users");

    // Effective permissions are the union of the per-role lists.
    const union = new Set(rolePermissions.flatMap((r) => r.permissions));
    expect(new Set(permissions)).toEqual(union);
  });
});

describe("/auth/me: own member record", () => {
  const LINKED_NUMBER = 900002;
  let linkedToken: string;
  let linkedMemberId: string;

  beforeAll(async () => {
    const passwordHash = await hashPassword(PASSWORD);
    const memberRole = await prisma.role.findUniqueOrThrow({
      where: { name: "member" },
    });
    const user = await prisma.user.create({
      data: {
        name: "Test Linked 001",
        email: `test.linked.001${EMAIL_SUFFIX}`,
        status: "ACTIVE",
        passwordHash,
        userRoles: { create: { roleId: memberRole.id } },
      },
    });
    const member = await prisma.member.create({
      data: {
        memberNumber: LINKED_NUMBER,
        fullName: "Me Check Member 001",
        joinDate: new Date("2024-01-01"),
        userId: user.id,
      },
    });
    linkedMemberId = member.id;
    linkedToken = (await login(user.email, PASSWORD)).body.data.accessToken;
  });

  afterAll(async () => {
    await prisma.member.deleteMany({ where: { memberNumber: LINKED_NUMBER } });
  });

  it("returns the member id of the signed-in user", async () => {
    const res = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${linkedToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.memberId).toBe(linkedMemberId);
  });

  it("returns null when the login has no member record", async () => {
    const res = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${memberRoleToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.memberId).toBeNull();
  });

  it("returns null once the member record is removed", async () => {
    await prisma.member.update({
      where: { id: linkedMemberId },
      data: { deletedAt: new Date() },
    });

    const res = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${linkedToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.memberId).toBeNull();
  });
});
