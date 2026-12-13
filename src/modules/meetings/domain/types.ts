import type { Decimal } from "@prisma/client/runtime/library";

export type MeetingStatus =
  | "SCHEDULED"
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
  agendaAssigneeId: string | null;
  agendaAssigneeName: string | null;
  autoCreated: boolean;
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

export type PaymentMethod = "CASH" | "ONLINE";

export interface CollectionDto {
  id: string;
  memberId: string;
  memberNumber: number;
  fullName: string;
  paymentMethod: PaymentMethod;
  depositAmount: string;
  koshAmount: string;
  fineAmount: string;
  fineReason: string | null;
  interestAmount: string;
  principalAmount: string;
  loanId: string | null;
  remarks: string | null;
}

export interface ActiveLoanDto {
  memberId: string;
  loanId: string;
  principalAmount: string;
  remainingPrincipal: string;
  interestRate: string;
  disbursementDate: string | null;
  expiryDate: string | null;
  monthsRemaining: number | null;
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
    principal: string;
    grandTotal: string;
    cash: string;
    online: string;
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
  /** Set only on the admin "deleted" list. */
  deletedAt: string | null;
  deletedByName: string | null;
  deleteReason: string | null;
  id: string;
  period: string;
  meetingDate: string;
  status: MeetingStatus;
  agendaAssigneeName: string | null;
  autoCreated: boolean;
  createdAt: string;
  agendaCount: number;
  presentCount: number;
  totalMembers: number;
}
