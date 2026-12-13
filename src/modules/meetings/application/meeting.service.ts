import type { PrismaClient } from "@prisma/client";
import { Decimal } from "@prisma/client/runtime/library";
import { BadRequestError, ConflictError, NotFoundError } from "../../../common/errors/app-error.js";
import { ACCOUNTS } from "../../accounting/domain/accounts.js";
import type { PostTransactionInput } from "../../accounting/domain/types.js";
import type { AccountingRepository } from "../../accounting/infrastructure/accounting.repository.js";
import type { MeetingRepository } from "../infrastructure/meeting.repository.js";
import type {
  MeetingDto,
  MeetingListItem,
  AgendaItemDto,
  AttendanceDto,
  CollectionDto,
  ActiveLoanDto,
  MeetingPreviewDto,
  ChangeRequestDto,
  MeetingStatus,
  PaymentMethod,
} from "../domain/types.js";

/** Cash payments land in Cash in Hand; online payments land in the Bank Account. */
export function receivingAccountFor(method: PaymentMethod) {
  return method === "ONLINE" ? ACCOUNTS.BANK_ACCOUNT : ACCOUNTS.CASH_IN_HAND;
}

export class MeetingService {
  constructor(
    private readonly repo: MeetingRepository,
    private readonly accountingRepo: AccountingRepository,
    private readonly prisma: PrismaClient,
  ) {}

  async createMeeting(period: string, meetingDate: string, createdBy: string): Promise<MeetingDto> {
    const existing = await this.repo.findByPeriod(period);
    if (existing) throw new ConflictError(`Meeting for period ${period} already exists`);

    const meeting = await this.repo.create({ period, meetingDate, createdBy });
    return this.toMeetingDto(meeting);
  }

  async getMeeting(id: string): Promise<MeetingDto> {
    const meeting = await this.repo.findById(id);
    if (!meeting) throw new NotFoundError("Meeting not found");
    return this.toMeetingDto(meeting);
  }

  /**
   * Soft-delete a meeting. A reason is mandatory and is kept on the meeting and
   * in the audit log together with who did it. Approved meetings have posted
   * ledger entries, so they must be reopened through a change request first.
   */
  async deleteMeeting(id: string, reason: string, deletedBy: string): Promise<void> {
    const trimmed = reason.trim();
    if (!trimmed) throw new BadRequestError("A reason is required to delete a meeting");

    const meeting = await this.requireMeeting(id);
    if (meeting.status === "APPROVED") {
      throw new BadRequestError(
        "Approved meetings have posted transactions and can't be deleted. Request changes to reopen it first.",
      );
    }

    await this.repo.softDelete(meeting, trimmed, deletedBy);
  }

  async listMeetings(page: number, limit: number, deleted = false) {
    const result = await this.repo.list(page, limit, deleted);
    const deleterNames = deleted
      ? await this.repo.getUserNames(
          [...new Set(result.data.map((m: any) => m.deletedBy).filter(Boolean))] as string[],
        )
      : new Map<string, string>();
    const items: MeetingListItem[] = result.data.map((m: any) => ({
      deletedAt: m.deletedAt?.toISOString() ?? null,
      deletedByName: m.deletedBy ? (deleterNames.get(m.deletedBy) ?? null) : null,
      deleteReason: m.deleteReason ?? null,
      id: m.id,
      period: m.period,
      meetingDate: m.meetingDate.toISOString().slice(0, 10),
      status: m.status as MeetingStatus,
      agendaAssigneeName: m.agendaAssignee?.fullName ?? null,
      autoCreated: m.autoCreated,
      createdAt: m.createdAt.toISOString(),
      agendaCount: m._count.agendaItems,
      presentCount: m.attendances.filter((a: any) => a.present).length,
      totalMembers: m.attendances.length,
    }));
    return { data: items, total: result.total, page: result.page, limit: result.limit, totalPages: result.totalPages };
  }

  // ── Agenda ───────────────────────────────────────────────────────

  async addAgendaItem(meetingId: string, title: string, description: string | null): Promise<AgendaItemDto> {
    const meeting = await this.requireMeeting(meetingId);
    this.requireStatus(meeting, "SCHEDULED", "DRAFT");

    if (meeting.status === "SCHEDULED") {
      await this.repo.updateStatus(meetingId, "DRAFT");
    }

    const count = await this.repo.getAgendaCount(meetingId);
    const item = await this.repo.addAgendaItem(meetingId, title, description, count + 1);
    return { id: item.id, sortOrder: item.sortOrder, title: item.title, description: item.description };
  }

  async updateAgendaItem(meetingId: string, itemId: string, data: { title?: string; description?: string | null; sortOrder?: number }): Promise<AgendaItemDto> {
    const meeting = await this.requireMeeting(meetingId);
    this.requireStatus(meeting, "SCHEDULED", "DRAFT");

    const item = await this.repo.updateAgendaItem(itemId, data);
    return { id: item.id, sortOrder: item.sortOrder, title: item.title, description: item.description };
  }

  async deleteAgendaItem(meetingId: string, itemId: string): Promise<void> {
    const meeting = await this.requireMeeting(meetingId);
    this.requireStatus(meeting, "SCHEDULED", "DRAFT");
    await this.repo.deleteAgendaItem(itemId);
  }

  async finalizeAgenda(meetingId: string): Promise<MeetingDto> {
    const meeting = await this.requireMeeting(meetingId);
    this.requireStatus(meeting, "SCHEDULED", "DRAFT");

    const count = await this.repo.getAgendaCount(meetingId);
    if (count === 0) throw new BadRequestError("At least one agenda item is required");

    const updated = await this.repo.updateStatus(meetingId, "AGENDA_SET");
    return this.toMeetingDto(updated);
  }

  async assignAgenda(meetingId: string, memberId: string): Promise<MeetingDto> {
    const meeting = await this.requireMeeting(meetingId);
    this.requireStatus(meeting, "SCHEDULED", "DRAFT");

    const member = await this.prisma.member.findUnique({
      where: { id: memberId },
      select: { status: true },
    });
    if (!member || member.status !== "ACTIVE") {
      throw new BadRequestError("Member is not active");
    }

    const updated = await this.repo.updateAssignee(meetingId, memberId);
    return this.toMeetingDto(updated);
  }

  // ── Attendance ───────────────────────────────────────────────────

  async saveAttendance(meetingId: string, records: Array<{ memberId: string; present: boolean }>): Promise<AttendanceDto[]> {
    const meeting = await this.requireMeeting(meetingId);
    this.requireStatus(meeting, "AGENDA_SET");

    await this.repo.upsertAttendances(meetingId, records);
    return this.getAttendances(meetingId);
  }

  async finalizeAttendance(meetingId: string): Promise<{ meeting: MeetingDto; autoFines: number; fineAmount: string }> {
    const meeting = await this.requireMeeting(meetingId);
    this.requireStatus(meeting, "AGENDA_SET");

    const members = await this.repo.getActiveMembers();
    const attendances = await this.repo.getAttendances(meetingId);
    const attendedMemberIds = new Set(attendances.map((a) => a.memberId));

    if (attendedMemberIds.size !== members.length) {
      throw new BadRequestError(`Attendance required for all ${members.length} active members, got ${attendedMemberIds.size}`);
    }

    const absentMembers = attendances.filter((a) => !a.present);
    const fineAmount = await this.repo.getDefaultFineAmount();

    if (absentMembers.length > 0 && new Decimal(fineAmount).gt(0)) {
      await this.repo.upsertCollections(
        meetingId,
        absentMembers.map((a) => ({
          memberId: a.memberId,
          fineAmount: parseFloat(fineAmount),
          fineReason: "Absence fine",
        })),
      );
    }

    const updated = await this.repo.updateStatus(meetingId, "ATTENDANCE_DONE");
    return {
      meeting: this.toMeetingDto(updated),
      autoFines: absentMembers.length,
      fineAmount,
    };
  }

  async getAttendances(meetingId: string): Promise<AttendanceDto[]> {
    const rows = await this.repo.getAttendances(meetingId);
    return rows.map((r) => ({
      memberId: r.memberId,
      memberNumber: r.member.memberNumber,
      fullName: r.member.fullName,
      present: r.present,
    }));
  }

  // ── Collections ──────────────────────────────────────────────────

  async saveCollections(
    meetingId: string,
    entries: Array<{
      memberId: string;
      paymentMethod?: PaymentMethod;
      deposit?: number;
      kosh?: number;
      fine?: number;
      fineReason?: string;
      interest?: number;
      principal?: number;
      loanId?: string;
      remarks?: string;
    }>,
  ): Promise<CollectionDto[]> {
    const meeting = await this.requireMeeting(meetingId);
    if (!["ATTENDANCE_DONE", "COLLECTING", "PENDING"].includes(meeting.status)) {
      throw new BadRequestError(`Cannot save collections in ${meeting.status} status`);
    }

    const attendances = await this.repo.getAttendances(meetingId);
    const presentMemberIds = new Set(attendances.filter((a) => a.present).map((a) => a.memberId));

    for (const entry of entries) {
      if (!presentMemberIds.has(entry.memberId)) {
        throw new BadRequestError(`Member ${entry.memberId} is not present — collection not allowed`);
      }
      if (!entry.deposit || entry.deposit <= 0) {
        throw new BadRequestError("Deposit is required for all present members");
      }
      if (!entry.kosh || entry.kosh <= 0) {
        throw new BadRequestError("Kosh is required for all present members");
      }
    }

    const presentIds = [...presentMemberIds];
    const activeLoans = await this.repo.getActiveLoansForMembers(presentIds);
    const loanByMember = new Map(activeLoans.map((l) => [l.memberId, l]));

    for (const entry of entries) {
      const loan = loanByMember.get(entry.memberId);
      if (loan) {
        if (!entry.interest || entry.interest <= 0) {
          throw new BadRequestError("Interest is required for members with active loans");
        }
        if (!entry.loanId) {
          entry.loanId = loan.id;
        }
      }
    }

    await this.repo.upsertCollections(
      meetingId,
      entries.map((e) => ({
        memberId: e.memberId,
        paymentMethod: e.paymentMethod ?? "CASH",
        depositAmount: e.deposit,
        koshAmount: e.kosh,
        fineAmount: e.fine,
        fineReason: e.fineReason,
        interestAmount: e.interest,
        principalAmount: e.principal,
        loanId: e.loanId,
        remarks: e.remarks?.trim() || null,
      })),
    );

    if (meeting.status === "ATTENDANCE_DONE") {
      await this.repo.updateStatus(meetingId, "COLLECTING");
    }

    return this.getCollections(meetingId);
  }

  async getCollections(meetingId: string): Promise<CollectionDto[]> {
    const rows = await this.repo.getCollections(meetingId);
    return rows.map((r) => ({
      id: r.id,
      memberId: r.memberId,
      memberNumber: r.member.memberNumber,
      fullName: r.member.fullName,
      paymentMethod: r.paymentMethod,
      depositAmount: r.depositAmount.toString(),
      koshAmount: r.koshAmount.toString(),
      fineAmount: r.fineAmount.toString(),
      fineReason: r.fineReason,
      interestAmount: r.interestAmount.toString(),
      principalAmount: r.principalAmount.toString(),
      loanId: r.loanId,
      remarks: r.remarks,
    }));
  }

  async getActiveLoans(meetingId: string): Promise<ActiveLoanDto[]> {
    const attendances = await this.repo.getAttendances(meetingId);
    const presentIds = attendances.filter((a) => a.present).map((a) => a.memberId);
    const loans = await this.repo.getActiveLoansForMembers(presentIds);
    const now = new Date();

    return loans.map((l) => {
      const remaining = new Decimal(l.principalAmount).minus(l.repaidPrincipal);
      let disbursementDate: string | null = null;
      let expiryDate: string | null = null;
      let monthsRemaining: number | null = null;

      if (l.disbursementDate) {
        disbursementDate = l.disbursementDate.toISOString().slice(0, 10);
        const expiry = new Date(l.disbursementDate);
        expiry.setFullYear(expiry.getFullYear() + 1);
        expiryDate = expiry.toISOString().slice(0, 10);
        const diffMs = expiry.getTime() - now.getTime();
        monthsRemaining = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24 * 30)));
      }

      return {
        memberId: l.memberId,
        loanId: l.id,
        principalAmount: l.principalAmount.toString(),
        remainingPrincipal: remaining.toString(),
        interestRate: l.interestRate.toString(),
        disbursementDate,
        expiryDate,
        monthsRemaining,
      };
    });
  }

  async submitForReview(meetingId: string): Promise<MeetingDto> {
    const meeting = await this.requireMeeting(meetingId);
    if (!["COLLECTING", "PENDING"].includes(meeting.status)) {
      throw new BadRequestError(`Cannot submit for review in ${meeting.status} status`);
    }

    const updated = await this.repo.updateStatus(meetingId, "REVIEW");
    return this.toMeetingDto(updated);
  }

  // ── Preview ──────────────────────────────────────────────────────

  async getPreview(meetingId: string): Promise<MeetingPreviewDto> {
    const meeting = await this.requireMeeting(meetingId);
    const attendances = await this.getAttendances(meetingId);
    const collections = await this.getCollections(meetingId);

    let deposits = new Decimal(0);
    let kosh = new Decimal(0);
    let fines = new Decimal(0);
    let interest = new Decimal(0);
    let principal = new Decimal(0);
    let cash = new Decimal(0);
    let online = new Decimal(0);

    for (const c of collections) {
      const memberTotal = new Decimal(c.depositAmount)
        .plus(c.koshAmount)
        .plus(c.fineAmount)
        .plus(c.interestAmount)
        .plus(c.principalAmount);
      if (c.paymentMethod === "ONLINE") online = online.plus(memberTotal);
      else cash = cash.plus(memberTotal);

      deposits = deposits.plus(c.depositAmount);
      kosh = kosh.plus(c.koshAmount);
      fines = fines.plus(c.fineAmount);
      interest = interest.plus(c.interestAmount);
      principal = principal.plus(c.principalAmount);
    }

    const grandTotal = deposits.plus(kosh).plus(fines).plus(interest).plus(principal);

    return {
      meeting: this.toMeetingDto(meeting),
      attendances,
      collections,
      totals: {
        deposits: deposits.toString(),
        kosh: kosh.toString(),
        fines: fines.toString(),
        interest: interest.toString(),
        principal: principal.toString(),
        grandTotal: grandTotal.toString(),
        cash: cash.toString(),
        online: online.toString(),
      },
    };
  }

  // ── Approval (two-phase commit) ──────────────────────────────────

  async approveMeeting(meetingId: string, approvedBy: string): Promise<MeetingDto> {
    const meeting = await this.requireMeeting(meetingId);
    if (!["REVIEW", "PENDING"].includes(meeting.status)) {
      throw new BadRequestError(`Cannot approve meeting in ${meeting.status} status`);
    }

    const collections = meeting.collections;
    const version = meeting.approvalVersion;
    const txDate = meeting.meetingDate.toISOString().slice(0, 10);

    return this.prisma.$transaction(async (tx) => {
      for (const c of collections) {
        const memberId = c.memberId;
        const receivingAccount = receivingAccountFor(c.paymentMethod);
        const deposit = new Decimal(c.depositAmount);
        const koshAmt = new Decimal(c.koshAmount);
        const fineAmt = new Decimal(c.fineAmount);
        const interestAmt = new Decimal(c.interestAmount);

        if (deposit.gt(0)) {
          await this.accountingRepo.postTransaction({
            transactionDate: txDate,
            description: `Monthly deposit — Meeting ${meeting.period}`,
            referenceType: "meeting_deposit",
            referenceId: meetingId,
            idempotencyKey: `MTG:${meetingId}:v${version}:DEPOSIT:${memberId}`,
            createdBy: approvedBy,
            entries: [
              { accountCode: receivingAccount, debitAmount: deposit.toString(), creditAmount: "0", memberId },
              { accountCode: ACCOUNTS.MEMBER_DEPOSITS, debitAmount: "0", creditAmount: deposit.toString(), memberId },
            ],
          }, tx);
        }

        if (koshAmt.gt(0)) {
          await this.accountingRepo.postTransaction({
            transactionDate: txDate,
            description: `Kosh contribution — Meeting ${meeting.period}`,
            referenceType: "meeting_kosh",
            referenceId: meetingId,
            idempotencyKey: `MTG:${meetingId}:v${version}:KOSH:${memberId}`,
            createdBy: approvedBy,
            entries: [
              { accountCode: receivingAccount, debitAmount: koshAmt.toString(), creditAmount: "0", memberId },
              { accountCode: ACCOUNTS.CONTRIBUTION_INCOME, debitAmount: "0", creditAmount: koshAmt.toString(), memberId },
            ],
          }, tx);
        }

        if (fineAmt.gt(0)) {
          // Impose fine: DR Fine Receivables / CR Fine Income
          await this.accountingRepo.postTransaction({
            transactionDate: txDate,
            description: `Fine imposed — Meeting ${meeting.period}`,
            referenceType: "meeting_fine",
            referenceId: meetingId,
            idempotencyKey: `MTG:${meetingId}:v${version}:FINE_IMPOSE:${memberId}`,
            createdBy: approvedBy,
            entries: [
              { accountCode: ACCOUNTS.FINE_RECEIVABLES, debitAmount: fineAmt.toString(), creditAmount: "0", memberId },
              { accountCode: ACCOUNTS.FINE_INCOME, debitAmount: "0", creditAmount: fineAmt.toString(), memberId },
            ],
          }, tx);

          // Collect fine: DR Cash / CR Fine Receivables
          await this.accountingRepo.postTransaction({
            transactionDate: txDate,
            description: `Fine collected — Meeting ${meeting.period}`,
            referenceType: "meeting_fine_collect",
            referenceId: meetingId,
            idempotencyKey: `MTG:${meetingId}:v${version}:FINE_COLLECT:${memberId}`,
            createdBy: approvedBy,
            entries: [
              { accountCode: receivingAccount, debitAmount: fineAmt.toString(), creditAmount: "0", memberId },
              { accountCode: ACCOUNTS.FINE_RECEIVABLES, debitAmount: "0", creditAmount: fineAmt.toString(), memberId },
            ],
          }, tx);
        }

        if (interestAmt.gt(0)) {
          await this.accountingRepo.postTransaction({
            transactionDate: txDate,
            description: `Interest payment — Meeting ${meeting.period}`,
            referenceType: "meeting_interest",
            referenceId: meetingId,
            idempotencyKey: `MTG:${meetingId}:v${version}:INTEREST:${memberId}`,
            createdBy: approvedBy,
            entries: [
              { accountCode: receivingAccount, debitAmount: interestAmt.toString(), creditAmount: "0", memberId, loanId: c.loanId ?? undefined },
              { accountCode: ACCOUNTS.INTEREST_INCOME, debitAmount: "0", creditAmount: interestAmt.toString(), memberId, loanId: c.loanId ?? undefined },
            ],
          }, tx);
        }

        const principalAmt = new Decimal(c.principalAmount);
        if (principalAmt.gt(0)) {
          await this.accountingRepo.postTransaction({
            transactionDate: txDate,
            description: `Principal repayment — Meeting ${meeting.period}`,
            referenceType: "meeting_principal",
            referenceId: meetingId,
            idempotencyKey: `MTG:${meetingId}:v${version}:PRINCIPAL:${memberId}`,
            createdBy: approvedBy,
            entries: [
              { accountCode: receivingAccount, debitAmount: principalAmt.toString(), creditAmount: "0", memberId, loanId: c.loanId ?? undefined },
              { accountCode: ACCOUNTS.LOAN_RECEIVABLES, debitAmount: "0", creditAmount: principalAmt.toString(), memberId, loanId: c.loanId ?? undefined },
            ],
          }, tx);
        }
      }

      const updated = await tx.meeting.update({
        where: { id: meetingId },
        data: {
          status: "APPROVED",
          approvedBy,
          approvedAt: new Date(),
        },
        include: {
          agendaItems: { orderBy: { sortOrder: "asc" } },
          attendances: { include: { member: { select: { memberNumber: true, fullName: true } } } },
          collections: { include: { member: { select: { memberNumber: true, fullName: true } } } },
          changeRequests: { orderBy: { requestedAt: "desc" } },
        },
      });

      await tx.auditLog.create({
        data: {
          entityType: "meeting",
          entityId: meetingId,
          action: "APPROVE",
          changes: { approvalVersion: version, collectionCount: collections.length },
          performedBy: approvedBy,
        },
      });

      return this.toMeetingDto(updated);
    });
  }

  async deferMeeting(meetingId: string): Promise<MeetingDto> {
    const meeting = await this.requireMeeting(meetingId);
    this.requireStatus(meeting, "REVIEW");

    const updated = await this.repo.updateStatus(meetingId, "PENDING");
    return this.toMeetingDto(updated);
  }

  // ── Change Requests ──────────────────────────────────────────────

  async createChangeRequest(meetingId: string, reason: string, requestedBy: string): Promise<ChangeRequestDto> {
    const meeting = await this.requireMeeting(meetingId);
    this.requireStatus(meeting, "APPROVED");

    const cr = await this.repo.createChangeRequest(meetingId, reason, requestedBy);
    return this.toChangeRequestDto(cr);
  }

  async getChangeRequests(meetingId: string): Promise<ChangeRequestDto[]> {
    const rows = await this.repo.getChangeRequests(meetingId);
    return rows.map((r) => this.toChangeRequestDto(r));
  }

  async approveChangeRequest(meetingId: string, crId: string, resolvedBy: string): Promise<MeetingDto> {
    const meeting = await this.requireMeeting(meetingId);
    this.requireStatus(meeting, "APPROVED");

    const cr = await this.repo.findChangeRequestById(crId);
    if (!cr || cr.meetingId !== meetingId) throw new NotFoundError("Change request not found");
    if (cr.status !== "PENDING") throw new BadRequestError("Change request is not pending");

    return this.prisma.$transaction(async (tx) => {
      const version = meeting.approvalVersion;
      const keyPrefix = `MTG:${meetingId}:v${version}:`;

      // Find all transactions from this meeting approval
      const transactions = await tx.transaction.findMany({
        where: {
          idempotencyKey: { startsWith: keyPrefix },
          status: "POSTED",
        },
        include: {
          entries: true,
        },
      });

      // Reverse each transaction
      for (const original of transactions) {
        const reversalEntries = original.entries.map((entry) => ({
          accountId: entry.accountId,
          debitAmount: entry.creditAmount,
          creditAmount: entry.debitAmount,
          memberId: entry.memberId,
          loanId: entry.loanId,
        }));

        await tx.transaction.create({
          data: {
            transactionDate: new Date(),
            description: `REVERSAL: Change request approved (original: ${original.description})`,
            referenceType: original.referenceType,
            referenceId: original.referenceId,
            reversalOfId: original.id,
            idempotencyKey: `REVERSAL:${original.id}`,
            createdBy: resolvedBy,
            entries: { create: reversalEntries },
          },
        });

        await tx.transaction.update({
          where: { id: original.id },
          data: { status: "REVERSED" },
        });
      }

      // Update meeting: increment version, back to COLLECTING
      const updated = await tx.meeting.update({
        where: { id: meetingId },
        data: {
          status: "COLLECTING",
          approvalVersion: version + 1,
          approvedBy: null,
          approvedAt: null,
        },
        include: {
          agendaItems: { orderBy: { sortOrder: "asc" } },
          attendances: { include: { member: { select: { memberNumber: true, fullName: true } } } },
          collections: { include: { member: { select: { memberNumber: true, fullName: true } } } },
          changeRequests: { orderBy: { requestedAt: "desc" } },
        },
      });

      // Update change request
      await tx.meetingChangeRequest.update({
        where: { id: crId },
        data: { status: "APPROVED", resolvedBy, resolvedAt: new Date() },
      });

      await tx.auditLog.create({
        data: {
          entityType: "meeting",
          entityId: meetingId,
          action: "CHANGE_REQUEST_APPROVED",
          changes: { changeRequestId: crId, reversedTransactions: transactions.length, newVersion: version + 1 },
          performedBy: resolvedBy,
        },
      });

      return this.toMeetingDto(updated);
    });
  }

  async rejectChangeRequest(meetingId: string, crId: string, resolvedBy: string, resolution?: string): Promise<ChangeRequestDto> {
    const cr = await this.repo.findChangeRequestById(crId);
    if (!cr || cr.meetingId !== meetingId) throw new NotFoundError("Change request not found");
    if (cr.status !== "PENDING") throw new BadRequestError("Change request is not pending");

    const updated = await this.repo.updateChangeRequest(crId, {
      status: "REJECTED",
      resolvedBy,
      resolution,
    });
    return this.toChangeRequestDto(updated);
  }

  // ── Helpers ──────────────────────────────────────────────────────

  private async requireMeeting(id: string) {
    const meeting = await this.repo.findById(id);
    if (!meeting) throw new NotFoundError("Meeting not found");
    return meeting;
  }

  private requireStatus(meeting: { status: string }, ...allowed: MeetingStatus[]) {
    if (!allowed.includes(meeting.status as MeetingStatus)) {
      throw new BadRequestError(`Operation not allowed in ${meeting.status} status`);
    }
  }

  private toMeetingDto(meeting: any): MeetingDto {
    const attendances = meeting.attendances ?? [];
    return {
      id: meeting.id,
      period: meeting.period,
      meetingDate: meeting.meetingDate.toISOString().slice(0, 10),
      status: meeting.status,
      agendaAssigneeId: meeting.agendaAssigneeId ?? null,
      agendaAssigneeName: meeting.agendaAssignee?.fullName ?? null,
      autoCreated: meeting.autoCreated ?? false,
      approvedBy: meeting.approvedBy,
      approvedAt: meeting.approvedAt?.toISOString() ?? null,
      approvalVersion: meeting.approvalVersion,
      createdBy: meeting.createdBy,
      createdAt: meeting.createdAt.toISOString(),
      updatedAt: meeting.updatedAt.toISOString(),
      agendaItems: (meeting.agendaItems ?? []).map((item: any) => ({
        id: item.id,
        sortOrder: item.sortOrder,
        title: item.title,
        description: item.description,
      })),
      attendanceSummary: attendances.length > 0
        ? {
            total: attendances.length,
            present: attendances.filter((a: any) => a.present).length,
            absent: attendances.filter((a: any) => !a.present).length,
          }
        : null,
    };
  }

  private toChangeRequestDto(cr: any): ChangeRequestDto {
    return {
      id: cr.id,
      meetingId: cr.meetingId,
      reason: cr.reason,
      status: cr.status,
      requestedBy: cr.requestedBy,
      requestedAt: cr.requestedAt.toISOString(),
      resolvedBy: cr.resolvedBy,
      resolvedAt: cr.resolvedAt?.toISOString() ?? null,
      resolution: cr.resolution,
    };
  }
}
