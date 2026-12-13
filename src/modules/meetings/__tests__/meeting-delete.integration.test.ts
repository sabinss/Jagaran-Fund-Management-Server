import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { createApp } from "../../../app.js";
import { prisma } from "../../../common/db/prisma.js";
import { PERMISSIONS, ROLE_PERMISSIONS } from "../../../common/permissions.js";

const app = createApp();
// Far-future periods so tests never collide with real meetings.
const PERIOD = "2099-01";
const APPROVED_PERIOD = "2099-02";
let token: string;
let adminId: string;

async function cleanup() {
  const meetings = await prisma.meeting.findMany({
    where: { period: { in: [PERIOD, APPROVED_PERIOD] } },
    select: { id: true },
  });
  const ids = meetings.map((m) => m.id);
  if (ids.length > 0) {
    await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
    await prisma.meeting.deleteMany({ where: { id: { in: ids } } });
  }
}

beforeAll(async () => {
  await cleanup();
  const login = await request(app)
    .post("/api/v1/auth/login")
    .send({ email: "admin@kosh.local", password: "admin123" });
  token = login.body.data.accessToken;
  const admin = await prisma.user.findFirstOrThrow({ where: { email: "admin@kosh.local" } });
  adminId = admin.id;
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("meetings:delete permission", () => {
  it("is granted to admin only", () => {
    expect(ROLE_PERMISSIONS["admin"]).toContain(PERMISSIONS.MEETINGS_DELETE);
    for (const role of ["president", "treasurer", "committee_member", "member"]) {
      expect(ROLE_PERMISSIONS[role]).not.toContain(PERMISSIONS.MEETINGS_DELETE);
    }
  });

  it("exists in the database and is linked to the admin role only", async () => {
    const rows = await prisma.rolePermission.findMany({
      where: { permission: { code: PERMISSIONS.MEETINGS_DELETE } },
      include: { role: true },
    });
    expect(rows.map((r) => r.role.name)).toEqual(["admin"]);
  });
});

describe("DELETE /meetings/:id (soft delete)", () => {
  let id: string;

  it("requires a reason", async () => {
    const created = await request(app)
      .post("/api/v1/meetings")
      .set("Authorization", `Bearer ${token}`)
      .send({ period: PERIOD, meetingDate: "2099-01-05" });
    expect(created.status).toBe(201);
    id = created.body.data.id;

    const noReason = await request(app)
      .delete(`/api/v1/meetings/${id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({});
    expect(noReason.status).toBe(400);

    const blank = await request(app)
      .delete(`/api/v1/meetings/${id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ reason: "   " });
    expect(blank.status).toBe(400);

    const stillThere = await prisma.meeting.findUniqueOrThrow({ where: { id } });
    expect(stillThere.deletedAt).toBeNull();
  });

  it("rejects an unauthenticated caller", async () => {
    const res = await request(app).delete(`/api/v1/meetings/${id}`).send({ reason: "no token here" });
    expect(res.status).toBe(401);
  });

  it("soft deletes, keeping the row with who, when and why", async () => {
    const res = await request(app)
      .delete(`/api/v1/meetings/${id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ reason: "Created for the wrong month" });
    expect(res.status).toBe(204);

    const row = await prisma.meeting.findUniqueOrThrow({ where: { id } });
    expect(row.deletedAt).not.toBeNull();
    expect(row.deletedBy).toBe(adminId);
    expect(row.deleteReason).toBe("Created for the wrong month");
  });

  it("writes an audit log entry with the actor and the reason", async () => {
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { entityType: "meeting", entityId: id, action: "SOFT_DELETE" },
    });
    expect(log.performedBy).toBe(adminId);
    expect(log.changes).toMatchObject({
      reason: "Created for the wrong month",
      period: PERIOD,
      statusAtDeletion: "DRAFT",
    });
  });

  it("hides the meeting from detail and the normal list", async () => {
    const detail = await request(app)
      .get(`/api/v1/meetings/${id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(detail.status).toBe(404);

    const list = await request(app)
      .get("/api/v1/meetings?limit=50")
      .set("Authorization", `Bearer ${token}`);
    expect(list.status).toBe(200);
    expect(list.body.data.data.some((m: { id: string }) => m.id === id)).toBe(false);
  });

  it("shows it, with who and why, on the deleted list", async () => {
    const list = await request(app)
      .get("/api/v1/meetings?deleted=true&limit=50")
      .set("Authorization", `Bearer ${token}`);
    expect(list.status).toBe(200);
    const row = list.body.data.data.find((m: { id: string }) => m.id === id);
    expect(row).toBeDefined();
    expect(row.deleteReason).toBe("Created for the wrong month");
    expect(row.deletedByName).toBe("System Admin");
  });

  it("can't be deleted twice", async () => {
    const res = await request(app)
      .delete(`/api/v1/meetings/${id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ reason: "Trying again" });
    expect(res.status).toBe(404);
  });

  it("frees the period so the correct meeting can be created", async () => {
    const res = await request(app)
      .post("/api/v1/meetings")
      .set("Authorization", `Bearer ${token}`)
      .send({ period: PERIOD, meetingDate: "2099-01-12" });
    expect(res.status).toBe(201);
    expect(res.body.data.id).not.toBe(id);
  });

  it("still refuses a second live meeting for the same period", async () => {
    const res = await request(app)
      .post("/api/v1/meetings")
      .set("Authorization", `Bearer ${token}`)
      .send({ period: PERIOD, meetingDate: "2099-01-19" });
    expect(res.status).toBe(409);
  });

  it("refuses to delete an approved meeting (it has posted transactions)", async () => {
    const created = await request(app)
      .post("/api/v1/meetings")
      .set("Authorization", `Bearer ${token}`)
      .send({ period: APPROVED_PERIOD, meetingDate: "2099-02-05" });
    const approvedId = created.body.data.id as string;
    await prisma.meeting.update({ where: { id: approvedId }, data: { status: "APPROVED" } });

    const res = await request(app)
      .delete(`/api/v1/meetings/${approvedId}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ reason: "Should not be allowed" });
    expect(res.status).toBe(400);

    const row = await prisma.meeting.findUniqueOrThrow({ where: { id: approvedId } });
    expect(row.deletedAt).toBeNull();
  });
});
