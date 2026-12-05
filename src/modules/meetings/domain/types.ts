import type { Decimal } from "@prisma/client/runtime/library";

export type MeetingStatus =
  | "DRAFT"
  | "AGENDA_SET"
  | "ATTENDANCE_DONE"
  | "COLLECTING"
  | "REVIEW"
  | "APPROVED"
  | "PENDING";

export type ChangeRequestStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface MeetingDto {
  id: string;
  period: string;
  meetingDate: string;
  status: MeetingStatus;
  approvedBy: string | null;
  approvedAt: string | null;
  approvalVersion: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  agendaItems: AgendaItemDto[];
  attendanceSummary: { total: number; present: number; absent: number } | null;
}

export interface AgendaItemDto {
  id: string;
  sortOrder: number;
  title: string;
  description: string | null;
}

export interface AttendanceDto {
  memberId: string;
  memberNumber: number;
  fullName: string;
  present: boolean;
}

export interface CollectionDto {
  id: string;
  memberId: string;
  memberNumber: number;
  fullName: string;
  depositAmount: string;
  koshAmount: string;
  fineAmount: string;
  fineReason: string | null;
  interestAmount: string;
  loanId: string | null;
}

export interface MeetingPreviewDto {
  meeting: MeetingDto;
  attendances: AttendanceDto[];
  collections: CollectionDto[];
  totals: {
    deposits: string;
    kosh: string;
    fines: string;
    interest: string;
    grandTotal: string;
  };
}

export interface ChangeRequestDto {
  id: string;
  meetingId: string;
  reason: string;
  status: ChangeRequestStatus;
  requestedBy: string;
  requestedAt: string;
  resolvedBy: string | null;
  resolvedAt: string | null;
  resolution: string | null;
}

export interface MeetingListItem {
  id: string;
  period: string;
  meetingDate: string;
  status: MeetingStatus;
  createdAt: string;
  agendaCount: number;
  presentCount: number;
  totalMembers: number;
}
