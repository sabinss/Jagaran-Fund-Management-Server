import type { PrismaClient, Session } from "@prisma/client";

export class SessionRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async create(
    userId: string,
    refreshTokenHash: string,
    expiresAt: Date,
  ): Promise<Session> {
    await this.prisma.session.deleteMany({
      where: { userId, expiresAt: { lt: new Date() } },
    });

    return this.prisma.session.create({
      data: { userId, refreshTokenHash, expiresAt },
    });
  }

  async findById(id: string): Promise<Session | null> {
    return this.prisma.session.findUnique({ where: { id } });
  }

  async deleteById(id: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { id } });
  }

  async updateHash(id: string, refreshTokenHash: string): Promise<void> {
    await this.prisma.session.update({
      where: { id },
      data: { refreshTokenHash },
    });
  }

  async deleteAllByUserId(userId: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { userId } });
  }
}
