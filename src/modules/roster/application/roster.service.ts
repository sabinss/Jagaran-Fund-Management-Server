import { BadRequestError } from "../../../common/errors/app-error.js";
import type { RosterRepository } from "../infrastructure/roster.repository.js";

export interface RosterEntryDto {
  memberId: string;
  memberNumber: number;
  fullName: string;
  sortOrder: number;
}

export interface RosterWithMeta {
  entries: RosterEntryDto[];
  lastRosterIndex: number;
}

export class RosterService {
  constructor(private readonly repo: RosterRepository) {}

  async getRoster(): Promise<RosterWithMeta> {
    const [entries, lastRosterIndex] = await Promise.all([
      this.repo.getRoster(),
      this.repo.getLastRosterIndex(),
    ]);

    return {
      entries: entries.map((e) => ({
        memberId: e.member.id,
        memberNumber: e.member.memberNumber,
        fullName: e.member.fullName,
        sortOrder: e.sortOrder,
      })),
      lastRosterIndex,
    };
  }

  async setRoster(memberIds: string[]): Promise<RosterWithMeta> {
    if (new Set(memberIds).size !== memberIds.length) {
      throw new BadRequestError("Duplicate members in roster");
    }

    const activeMembers = await this.repo.getActiveMembers();
    const activeIds = new Set(activeMembers.map((m) => m.id));

    for (const id of memberIds) {
      if (!activeIds.has(id)) {
        throw new BadRequestError(`Member ${id} is not an active member`);
      }
    }

    await this.repo.setRoster(memberIds);
    return this.getRoster();
  }
}
