import { config } from "../../../config/index.js";
import type {
  GroupSettingsRecord,
  GroupSettingsUpdate,
  SettingsRepository,
} from "../infrastructure/settings.repository.js";

export interface GroupProfileDto {
  name: string;
  address: string | null;
  registrationNumber: string | null;
  /** YYYY-MM-DD */
  foundedOn: string | null;
  defaultFineAmount: string;
  defaultDepositAmount: string;
  defaultKoshAmount: string;
  defaultInterestRate: string;
  updatedAt: string;
}

export interface UpdateGroupInput {
  name?: string;
  address?: string | null;
  registrationNumber?: string | null;
  foundedOn?: string | null;
  defaultFineAmount?: number;
  defaultDepositAmount?: number;
  defaultKoshAmount?: number;
  defaultInterestRate?: number;
}

const EDITABLE_FIELDS = [
  "name",
  "address",
  "registrationNumber",
  "foundedOn",
  "defaultFineAmount",
  "defaultDepositAmount",
  "defaultKoshAmount",
  "defaultInterestRate",
] as const;

const DECIMAL_FIELDS = new Set([
  "defaultFineAmount",
  "defaultDepositAmount",
  "defaultKoshAmount",
  "defaultInterestRate",
]);

function toProfileDto(record: GroupSettingsRecord): GroupProfileDto {
  return {
    name: record.name,
    address: record.address,
    registrationNumber: record.registrationNumber,
    foundedOn: record.foundedOn ? record.foundedOn.toISOString().slice(0, 10) : null,
    defaultFineAmount: record.defaultFineAmount.toString(),
    defaultDepositAmount: record.defaultDepositAmount.toString(),
    defaultKoshAmount: record.defaultKoshAmount.toString(),
    defaultInterestRate: record.defaultInterestRate.toString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export class SettingsService {
  constructor(private readonly repo: SettingsRepository) {}

  async getGroup(): Promise<GroupProfileDto> {
    return toProfileDto(await this.repo.getGroupSettings());
  }

  /** Writes only the fields that actually change, and records from/to in the audit log. */
  async updateGroup(input: UpdateGroupInput, performedBy: string): Promise<GroupProfileDto> {
    const current = await this.repo.getGroupSettings();
    const before = toProfileDto(current);

    const data: GroupSettingsUpdate = {};
    const changes: Record<string, { from: string | null; to: string | null }> = {};

    for (const field of EDITABLE_FIELDS) {
      const next = input[field];
      if (next === undefined) continue;

      const currentVal = DECIMAL_FIELDS.has(field)
        ? current[field as keyof typeof current]?.toString()
        : before[field];
      if (String(next) === String(currentVal)) continue;

      changes[field] = { from: String(currentVal ?? ""), to: String(next ?? "") };
      if (field === "foundedOn") {
        data.foundedOn = next ? new Date(`${next}T00:00:00.000Z`) : null;
      } else {
        data[field] = next as never;
      }
    }

    if (Object.keys(changes).length === 0) return before;

    const updated = await this.repo.updateGroupSettings(data, changes, performedBy);
    return toProfileDto(updated);
  }

  /**
   * Operational settings the admin can see but not change here.
   * Deliberately excludes secrets (JWT keys, SMTP credentials, database URL).
   */
  getSystemStatus() {
    return {
      emailSender: config.mail.from,
      accessTokenLifetime: config.jwt.accessExpiresIn,
      refreshTokenLifetime: config.jwt.refreshExpiresIn,
      environment: config.nodeEnv,
    };
  }

  async listRoles() {
    return this.repo.listRolesWithPermissions();
  }
}
