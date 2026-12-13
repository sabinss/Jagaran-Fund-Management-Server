import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { createApp } from "../../../app.js";
import { prisma } from "../../../common/db/prisma.js";

const app = createApp();
let token: string;

beforeAll(async () => {
  // Login as admin to get a token
  const loginRes = await request(app)
    .post("/api/v1/auth/login")
    .send({ email: "admin@kosh.local", password: "admin123" });

  token = loginRes.body.data.accessToken;
});

afterAll(async () => {
  // Clean up test members and any dependent records
  const testMembers = await prisma.member.findMany({
    where: { fullName: { startsWith: "Test_" } },
    select: { id: true },
  });
  const memberIds = testMembers.map((m) => m.id);
  if (memberIds.length > 0) {
    await prisma.memberRelationship.deleteMany({
      where: {
        OR: [
          { memberId: { in: memberIds } },
          { relatedMemberId: { in: memberIds } },
        ],
      },
    });
    await prisma.journalEntry.deleteMany({ where: { memberId: { in: memberIds } } });
    await prisma.loan.deleteMany({ where: { memberId: { in: memberIds } } });
    await prisma.member.deleteMany({ where: { id: { in: memberIds } } });
  }
  await prisma.$disconnect();
});

describe("Member API Integration", () => {
  let createdId: string;

  it("POST /members — creates a member", async () => {
    const res = await request(app)
      .post("/api/v1/members")
      .set("Authorization", `Bearer ${token}`)
      .send({
        fullName: "Test_Dipak Karki",
        phone: "9801234567",
        address: "Bhaktapur-7",
        joinDate: "2024-03-15",
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.fullName).toBe("Test_Dipak Karki");
    expect(res.body.data.status).toBe("PENDING");
    expect(res.body.data.memberNumber).toBeGreaterThan(0);
    createdId = res.body.data.id;
  });

  it("GET /members — lists members with pagination", async () => {
    const res = await request(app)
      .get("/api/v1/members?page=1&limit=10")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.meta.total).toBeGreaterThan(0);
    expect(res.body.meta.page).toBe(1);
  });

  it("GET /members?search= — searches by name", async () => {
    const res = await request(app)
      .get("/api/v1/members?search=Test_Dipak")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThanOrEqual(1);
    expect(res.body.data[0].fullName).toContain("Test_Dipak");
  });

  it("GET /members?status= — filters by status", async () => {
    const res = await request(app)
      .get("/api/v1/members?status=ACTIVE")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(
      res.body.data.every((m: { status: string }) => m.status === "ACTIVE"),
    ).toBe(true);
  });

  it("GET /members/:id — gets member detail", async () => {
    const res = await request(app)
      .get(`/api/v1/members/${createdId}`)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(createdId);
    expect(res.body.data.fullName).toBe("Test_Dipak Karki");
  });

  it("PATCH /members/:id — updates member", async () => {
    const res = await request(app)
      .patch(`/api/v1/members/${createdId}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ phone: "9809999999", status: "INACTIVE" });

    expect(res.status).toBe(200);
    expect(res.body.data.phone).toBe("9809999999");
    expect(res.body.data.status).toBe("INACTIVE");
  });

  it("POST /members/import — bulk imports", async () => {
    const res = await request(app)
      .post("/api/v1/members/import")
      .set("Authorization", `Bearer ${token}`)
      .send({
        members: [
          {
            memberNumber: 100,
            fullName: "Test_Import A",
            joinDate: "2024-01-01",
          },
          {
            memberNumber: 101,
            fullName: "Test_Import B",
            joinDate: "2024-01-01",
          },
        ],
      });

    expect(res.status).toBe(201);
    expect(res.body.data.imported).toBe(2);
    expect(res.body.data.skipped).toBe(0);

    // Clean up
    await prisma.member.deleteMany({
      where: { memberNumber: { in: [100, 101] } },
    });
  });

  it("GET /members/:id — returns 404 for missing member", async () => {
    const res = await request(app)
      .get("/api/v1/members/00000000-0000-0000-0000-000000000000")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it("POST /members — rejects invalid data", async () => {
    const res = await request(app)
      .post("/api/v1/members")
      .set("Authorization", `Bearer ${token}`)
      .send({ fullName: "X" });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("GET /members — rejects unauthenticated request", async () => {
    const res = await request(app).get("/api/v1/members");

    expect(res.status).toBe(401);
  });
});

describe("Member Relationships", () => {
  let husbandId: string;
  let wifeId: string;
  let childId: string;
  let relationshipId: string;

  beforeAll(async () => {
    // Create family members
    const husband = await prisma.member.create({
      data: {
        memberNumber: 9801,
        fullName: "Test_Ram Thapa",
        joinDate: new Date("2024-01-01"),
      },
    });
    const wife = await prisma.member.create({
      data: {
        memberNumber: 9802,
        fullName: "Test_Sita Thapa",
        joinDate: new Date("2024-01-01"),
      },
    });
    const child = await prisma.member.create({
      data: {
        memberNumber: 9803,
        fullName: "Test_Hari Thapa",
        joinDate: new Date("2024-01-01"),
      },
    });
    husbandId = husband.id;
    wifeId = wife.id;
    childId = child.id;
  });

  it("POST /members/:id/relationships — creates spouse relationship (both directions)", async () => {
    const res = await request(app)
      .post(`/api/v1/members/${husbandId}/relationships`)
      .set("Authorization", `Bearer ${token}`)
      .send({ relatedMemberId: wifeId, relationship: "spouse" });

    expect(res.status).toBe(201);

    const husband = res.body.data;
    expect(husband.relationships).toHaveLength(1);
    expect(husband.relationships[0].relationship).toBe("spouse");
    expect(husband.relationships[0].relatedMember.fullName).toBe("Test_Sita Thapa");

    relationshipId = husband.relationships[0].id;

    // Check the inverse was created on the wife
    const wifeRes = await request(app)
      .get(`/api/v1/members/${wifeId}`)
      .set("Authorization", `Bearer ${token}`);

    expect(wifeRes.body.data.relationships).toHaveLength(1);
    expect(wifeRes.body.data.relationships[0].relationship).toBe("spouse");
    expect(wifeRes.body.data.relationships[0].relatedMember.fullName).toBe("Test_Ram Thapa");
  });

  it("POST /members/:id/relationships — creates parent/child relationship", async () => {
    const res = await request(app)
      .post(`/api/v1/members/${husbandId}/relationships`)
      .set("Authorization", `Bearer ${token}`)
      .send({ relatedMemberId: childId, relationship: "parent" });

    expect(res.status).toBe(201);
    expect(res.body.data.relationships).toHaveLength(2);

    // Check inverse: child sees "child" relationship pointing to father
    const childRes = await request(app)
      .get(`/api/v1/members/${childId}`)
      .set("Authorization", `Bearer ${token}`);

    const parentRel = childRes.body.data.relationships.find(
      (r: { relatedMember: { id: string } }) => r.relatedMember.id === husbandId,
    );
    expect(parentRel.relationship).toBe("child");
  });

  it("rejects duplicate relationship", async () => {
    const res = await request(app)
      .post(`/api/v1/members/${husbandId}/relationships`)
      .set("Authorization", `Bearer ${token}`)
      .send({ relatedMemberId: wifeId, relationship: "spouse" });

    expect(res.status).toBe(409);
  });

  it("rejects self-relationship", async () => {
    const res = await request(app)
      .post(`/api/v1/members/${husbandId}/relationships`)
      .set("Authorization", `Bearer ${token}`)
      .send({ relatedMemberId: husbandId, relationship: "sibling" });

    expect(res.status).toBe(400);
  });

  it("rejects invalid relationship type", async () => {
    const res = await request(app)
      .post(`/api/v1/members/${husbandId}/relationships`)
      .set("Authorization", `Bearer ${token}`)
      .send({ relatedMemberId: childId, relationship: "cousin" });

    expect(res.status).toBe(400);
  });

  it("GET /members/:id — includes relationships in detail", async () => {
    const res = await request(app)
      .get(`/api/v1/members/${husbandId}`)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.relationships.length).toBeGreaterThanOrEqual(1);
    expect(res.body.data.relationships[0]).toHaveProperty("relationship");
    expect(res.body.data.relationships[0]).toHaveProperty("relatedMember");
    expect(res.body.data.relationships[0].relatedMember).toHaveProperty("fullName");
  });

  it("DELETE /members/:id/relationships/:rid — removes both directions", async () => {
    const res = await request(app)
      .delete(`/api/v1/members/${husbandId}/relationships/${relationshipId}`)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);

    // Spouse relationship removed from husband
    const husbandRels = res.body.data.relationships;
    const spouseRel = husbandRels.find(
      (r: { relatedMember: { id: string } }) => r.relatedMember.id === wifeId,
    );
    expect(spouseRel).toBeUndefined();

    // Also removed from wife
    const wifeRes = await request(app)
      .get(`/api/v1/members/${wifeId}`)
      .set("Authorization", `Bearer ${token}`);

    expect(wifeRes.body.data.relationships).toHaveLength(0);
  });
});
