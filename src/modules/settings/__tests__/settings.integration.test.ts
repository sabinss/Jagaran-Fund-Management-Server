import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { createApp } from "../../../app.js";
import { prisma } from "../../../common/db/prisma.js";
import { hashPassword } from "../../auth/infrastructure/password.js";
import {
  GROUP_SETTINGS_AUDIT_ID,
  GROUP_SETTINGS_ID,
} from "../infrastructure/settings.repository.js";

const app = createApp();
const PASSWORD = "Test_password_001";
const EMAIL_SUFFIX = "@settings.test";
const STARTED_AT = new Date();

let adminToken: string;
let presidentToken: string;
let memberToken: string;
let originalProfile: {
  name: string;
  address: string | null;
  registrationNumber: string | null;
  foundedOn: Date | null;
};

async function login(email: string, password: string) {
  return request(app).post("/api/v1/auth/login").send({ email, password });
}

beforeAll(async () => {
  originalProfile = await prisma.groupSettings.findUniqueOrThrow({
    where: { id: GROUP_SETTINGS_ID },
    select: { name: true, address: true, registrationNumber: true, foundedOn: true },
  });

  const passwordHash = await hashPassword(PASSWORD);
  const makeUser = (name: string, roleName: string) =>
    prisma.user.create({
      data: {
        name,
        email: `${name.toLowerCase().replaceAll(" ", ".")}${EMAIL_SUFFIX}`,
        status: "ACTIVE",
        passwordHash,
        userRoles: {
          create: { role: { connect: { name: roleName } } },
        },
      },
    });

  const president = await makeUser("Test President 001", "president");
  const member = await makeUser("Test Member 001", "member");

  adminToken = (await login("admin@kosh.local", "admin123")).body.data.accessToken;
  presidentToken = (await login(president.email, PASSWORD)).body.data.accessToken;
  memberToken = (await login(member.email, PASSWORD)).body.data.accessToken;
});

afterAll(async () => {
  await prisma.groupSettings.update({
    where: { id: GROUP_SETTINGS_ID },
    data: originalProfile,
  });
  await prisma.auditLog.deleteMany({
    where: { entityId: GROUP_SETTINGS_AUDIT_ID, performedAt: { gte: STARTED_AT } },
  });
  await prisma.user.deleteMany({ where: { email: { endsWith: EMAIL_SUFFIX } } });
  await prisma.$disconnect();
});

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

describe("Group profile: read", () => {
  it("returns the profile to a user with settings:view", async () => {
    const res = await request(app).get("/api/v1/settings/group").set(auth(adminToken));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(
      expect.objectContaining({
        name: expect.any(String),
        updatedAt: expect.any(String),
      }),
    );
  });

  it("lets the President read the profile (has settings:view)", async () => {
    const res = await request(app).get("/api/v1/settings/group").set(auth(presidentToken));
    expect(res.status).toBe(200);
  });

  it("forbids a member without settings:view", async () => {
    const res = await request(app).get("/api/v1/settings/group").set(auth(memberToken));
    expect(res.status).toBe(403);
  });

  it("rejects unauthenticated reads", async () => {
    const res = await request(app).get("/api/v1/settings/group");
    expect(res.status).toBe(401);
  });
});

describe("Group profile: update", () => {
  it("lets the admin update every field and records from/to in the audit log", async () => {
    const before = await prisma.auditLog.count({
      where: { entityId: GROUP_SETTINGS_AUDIT_ID },
    });

    const res = await request(app)
      .patch("/api/v1/settings/group")
      .set(auth(adminToken))
      .send({
        name: "Test Group 001",
        address: "Test Ward 1, Test Town",
        registrationNumber: "TEST-REG-001",
        foundedOn: "2019-04-01",
      });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(
      expect.objectContaining({
        name: "Test Group 001",
        address: "Test Ward 1, Test Town",
        registrationNumber: "TEST-REG-001",
        foundedOn: "2019-04-01",
      }),
    );

    const after = await prisma.auditLog.count({
      where: { entityId: GROUP_SETTINGS_AUDIT_ID },
    });
    expect(after).toBe(before + 1);

    const entry = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: GROUP_SETTINGS_AUDIT_ID },
      orderBy: { performedAt: "desc" },
    });
    expect(entry.entityType).toBe("group_settings");
    expect(entry.action).toBe("UPDATE");
    expect(entry.changes).toMatchObject({
      name: { to: "Test Group 001" },
      foundedOn: { to: "2019-04-01" },
    });
  });

  it("stores an empty address as null", async () => {
    const res = await request(app)
      .patch("/api/v1/settings/group")
      .set(auth(adminToken))
      .send({ address: "" });
    expect(res.status).toBe(200);
    expect(res.body.data.address).toBeNull();
  });

  it("does not write an audit row when nothing changes", async () => {
    const countBefore = await prisma.auditLog.count({
      where: { entityId: GROUP_SETTINGS_AUDIT_ID },
    });
    const res = await request(app)
      .patch("/api/v1/settings/group")
      .set(auth(adminToken))
      .send({ name: "Test Group 001" });
    expect(res.status).toBe(200);
    const countAfter = await prisma.auditLog.count({
      where: { entityId: GROUP_SETTINGS_AUDIT_ID },
    });
    expect(countAfter).toBe(countBefore);
  });

  it("rejects an empty update", async () => {
    const res = await request(app)
      .patch("/api/v1/settings/group")
      .set(auth(adminToken))
      .send({});
    expect(res.status).toBe(400);
  });

  it("rejects a badly formatted founded date", async () => {
    const res = await request(app)
      .patch("/api/v1/settings/group")
      .set(auth(adminToken))
      .send({ foundedOn: "2019/04/01" });
    expect(res.status).toBe(400);
  });

  it("forbids the President from editing (has view, not manage)", async () => {
    const res = await request(app)
      .patch("/api/v1/settings/group")
      .set(auth(presidentToken))
      .send({ name: "Test Hijack 001" });
    expect(res.status).toBe(403);

    const stored = await prisma.groupSettings.findUniqueOrThrow({
      where: { id: GROUP_SETTINGS_ID },
    });
    expect(stored.name).not.toBe("Test Hijack 001");
  });
});

describe("System status", () => {
  it("shows operational settings without any secret values", async () => {
    const res = await request(app).get("/api/v1/settings/system").set(auth(adminToken));
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data).sort()).toEqual(
      ["accessTokenLifetime", "emailSender", "environment", "refreshTokenLifetime"],
    );

    const body = JSON.stringify(res.body);
    for (const secret of [
      process.env["JWT_ACCESS_SECRET"],
      process.env["JWT_REFRESH_SECRET"],
      process.env["SMTP_PASS"],
      process.env["DATABASE_URL"],
    ]) {
      if (secret) expect(body).not.toContain(secret);
    }
  });
});

describe("Roles overview", () => {
  it("lists every role with its permissions for a user with settings:view", async () => {
    const res = await request(app).get("/api/v1/settings/roles").set(auth(presidentToken));
    expect(res.status).toBe(200);

    const roles = res.body.data as Array<{ name: string; permissions: string[] }>;
    expect(roles.map((r) => r.name)).toEqual(
      expect.arrayContaining(["admin", "president", "treasurer", "member"]),
    );
    const admin = roles.find((r) => r.name === "admin")!;
    expect(admin.permissions).toContain("settings:manage");
  });

  it("forbids a member", async () => {
    const res = await request(app).get("/api/v1/settings/roles").set(auth(memberToken));
    expect(res.status).toBe(403);
  });
});
