import { Router } from "express";
import { prisma } from "../../../common/db/prisma.js";
import { validate } from "../../../common/middleware/validate.js";
import { authenticate } from "../../../common/middleware/authenticate.js";
import { authorize } from "../../../common/middleware/authorize.js";
import { PERMISSIONS } from "../../../common/permissions.js";
import { AccountingRepository } from "../infrastructure/accounting.repository.js";
import { AccountingService } from "../application/accounting.service.js";
import { AccountingController } from "./accounting.controller.js";
import {
  depositSchema,
  contributionSchema,
  disburseLoanSchema,
  repaymentSchema,
  interestSchema,
  bankInterestSchema,
  fineSchema,
  collectFineSchema,
  expenseSchema,
  reversalSchema,
  transactionIdSchema,
  transactionQuerySchema,
  memberIdSchema,
  loanIdSchema,
  memberLedgerQuerySchema,
  collectionKindSchema,
  monthlyCollectionSchema,
  monthlySheetQuerySchema,
  monthlyRemarkSchema,
  journalEntriesQuerySchema,
  loanLedgerQuerySchema,
  detailedTrialBalanceQuerySchema,
  generalLedgerQuerySchema,
} from "./accounting.schemas.js";

export function createAccountingRouter(): Router {
  const repository = new AccountingRepository(prisma);
  const service = new AccountingService(repository, prisma);
  const controller = new AccountingController(service);

  const router = Router();

  router.use(authenticate);

  // ── Transaction operations ────────────────────────────────────────
  router.post(
    "/deposits",
    authorize(PERMISSIONS.COLLECTIONS_RECORD),
    validate({ body: depositSchema }),
    controller.deposit,
  );

  router.post(
    "/contributions",
    authorize(PERMISSIONS.COLLECTIONS_RECORD),
    validate({ body: contributionSchema }),
    controller.contribution,
  );

  router.post(
    "/loans/disburse",
    authorize(PERMISSIONS.LOANS_DISBURSE),
    validate({ body: disburseLoanSchema }),
    controller.disburseLoan,
  );

  router.post(
    "/loans/repay",
    authorize(PERMISSIONS.COLLECTIONS_RECORD),
    validate({ body: repaymentSchema }),
    controller.repayment,
  );

  router.post(
    "/loans/interest",
    authorize(PERMISSIONS.COLLECTIONS_RECORD),
    validate({ body: interestSchema }),
    controller.collectInterest,
  );

  router.post(
    "/fines",
    authorize(PERMISSIONS.COLLECTIONS_RECORD),
    validate({ body: fineSchema }),
    controller.imposeFine,
  );

  router.post(
    "/fines/collect",
    authorize(PERMISSIONS.COLLECTIONS_RECORD),
    validate({ body: collectFineSchema }),
    controller.collectFine,
  );

  router.post(
    "/collections/monthly",
    authorize(PERMISSIONS.COLLECTIONS_RECORD),
    validate({ body: monthlyCollectionSchema }),
    controller.monthlyCollection,
  );

  router.post(
    "/expenses",
    authorize(PERMISSIONS.COLLECTIONS_RECORD),
    validate({ body: expenseSchema }),
    controller.expense,
  );

  router.post(
    "/bank-interest",
    authorize(PERMISSIONS.COLLECTIONS_RECORD),
    validate({ body: bankInterestSchema }),
    controller.bankInterest,
  );

  router.post(
    "/transactions/:id/reverse",
    authorize(PERMISSIONS.COLLECTIONS_APPROVE),
    validate({ params: transactionIdSchema, body: reversalSchema }),
    controller.reverse,
  );

  // ── Read operations ───────────────────────────────────────────────
  router.get(
    "/transactions",
    authorize(PERMISSIONS.COLLECTIONS_VIEW),
    validate({ query: transactionQuerySchema }),
    controller.listTransactions,
  );

  router.put(
    "/collections/monthly/remarks",
    authorize(PERMISSIONS.COLLECTIONS_RECORD),
    validate({ body: monthlyRemarkSchema }),
    controller.monthlyRemark,
  );

  router.get(
    "/collections/monthly/sheet",
    authorize(PERMISSIONS.COLLECTIONS_RECORD),
    validate({ query: monthlySheetQuerySchema }),
    controller.monthlySheet,
  );

  router.get(
    "/collections/:kind",
    authorize(PERMISSIONS.COLLECTIONS_VIEW),
    validate({ params: collectionKindSchema }),
    controller.collectionSummary,
  );

  router.get(
    "/transactions/:id",
    authorize(PERMISSIONS.COLLECTIONS_VIEW),
    validate({ params: transactionIdSchema }),
    controller.getTransaction,
  );

  router.get(
    "/balances",
    authorize(PERMISSIONS.REPORTS_VIEW),
    controller.accountBalances,
  );

  router.get(
    "/trial-balance",
    authorize(PERMISSIONS.REPORTS_VIEW),
    controller.trialBalance,
  );

  router.get(
    "/members/:memberId/deposits",
    authorize(PERMISSIONS.COLLECTIONS_VIEW),
    validate({ params: memberIdSchema }),
    controller.memberDeposits,
  );

  router.get(
    "/members/:memberId/ledger",
    authorize(PERMISSIONS.COLLECTIONS_VIEW),
    validate({ params: memberIdSchema, query: memberLedgerQuerySchema }),
    controller.memberLedger,
  );

  router.get(
    "/members/:memberId/statement",
    authorize(PERMISSIONS.COLLECTIONS_VIEW),
    validate({ params: memberIdSchema }),
    controller.memberStatement,
  );

  router.get(
    "/general-ledger",
    authorize(PERMISSIONS.REPORTS_VIEW),
    validate({ query: generalLedgerQuerySchema }),
    controller.generalLedger,
  );

  router.get(
    "/loans/:loanId/balance",
    authorize(PERMISSIONS.LOANS_VIEW),
    validate({ params: loanIdSchema }),
    controller.loanBalance,
  );

  router.get(
    "/journal-entries",
    authorize(PERMISSIONS.COLLECTIONS_VIEW),
    validate({ query: journalEntriesQuerySchema }),
    controller.listJournalEntries,
  );

  router.get(
    "/loan-ledger",
    authorize(PERMISSIONS.LOANS_VIEW),
    validate({ query: loanLedgerQuerySchema }),
    controller.loanLedger,
  );

  router.get(
    "/savings-report",
    authorize(PERMISSIONS.REPORTS_VIEW),
    controller.savingsReport,
  );

  router.get(
    "/trial-balance/detailed",
    authorize(PERMISSIONS.REPORTS_VIEW),
    validate({ query: detailedTrialBalanceQuerySchema }),
    controller.detailedTrialBalance,
  );

  return router;
}
