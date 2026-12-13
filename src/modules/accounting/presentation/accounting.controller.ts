import type { RequestHandler } from "express";
import { successResponse } from "../../../common/types/api-response.js";
import type { CollectionKind } from "../domain/types.js";
import type { AccountingService } from "../application/accounting.service.js";

export class AccountingController {
  constructor(private readonly service: AccountingService) {}

  deposit: RequestHandler = async (req, res, next) => {
    try {
      const txn = await this.service.recordDeposit({
        ...req.body,
        createdBy: req.user!.id,
      });
      res.status(201).json(successResponse(txn));
    } catch (err) {
      next(err);
    }
  };

  contribution: RequestHandler = async (req, res, next) => {
    try {
      const txn = await this.service.recordContribution({
        ...req.body,
        createdBy: req.user!.id,
      });
      res.status(201).json(successResponse(txn));
    } catch (err) {
      next(err);
    }
  };

  disburseLoan: RequestHandler = async (req, res, next) => {
    try {
      const txn = await this.service.disburseLoan({
        ...req.body,
        createdBy: req.user!.id,
      });
      res.status(201).json(successResponse(txn));
    } catch (err) {
      next(err);
    }
  };

  repayment: RequestHandler = async (req, res, next) => {
    try {
      const txn = await this.service.recordRepayment({
        ...req.body,
        createdBy: req.user!.id,
      });
      res.status(201).json(successResponse(txn));
    } catch (err) {
      next(err);
    }
  };

  collectInterest: RequestHandler = async (req, res, next) => {
    try {
      const txn = await this.service.collectInterest({
        ...req.body,
        createdBy: req.user!.id,
      });
      res.status(201).json(successResponse(txn));
    } catch (err) {
      next(err);
    }
  };

  recordBankInterest: RequestHandler = async (req, res, next) => {
    try {
      const txn = await this.service.recordBankInterest({
        ...req.body,
        createdBy: req.user!.id,
      });
      res.status(201).json(successResponse(txn));
    } catch (err) {
      next(err);
    }
  };

  imposeFine: RequestHandler = async (req, res, next) => {
    try {
      const txn = await this.service.imposeFine({
        ...req.body,
        createdBy: req.user!.id,
      });
      res.status(201).json(successResponse(txn));
    } catch (err) {
      next(err);
    }
  };

  collectFine: RequestHandler = async (req, res, next) => {
    try {
      const txn = await this.service.collectFine({
        ...req.body,
        createdBy: req.user!.id,
      });
      res.status(201).json(successResponse(txn));
    } catch (err) {
      next(err);
    }
  };

  expense: RequestHandler = async (req, res, next) => {
    try {
      const txn = await this.service.recordExpense({
        ...req.body,
        createdBy: req.user!.id,
      });
      res.status(201).json(successResponse(txn));
    } catch (err) {
      next(err);
    }
  };

  monthlyCollection: RequestHandler = async (req, res, next) => {
    try {
      const result = await this.service.recordMonthlyCollection({
        ...req.body,
        createdBy: req.user!.id,
      });
      res.status(201).json(successResponse(result));
    } catch (err) {
      next(err);
    }
  };

  monthlyRemark: RequestHandler = async (req, res, next) => {
    try {
      const result = await this.service.saveMonthlyRemark({
        ...req.body,
        performedBy: req.user!.id,
      });
      res.json(successResponse(result));
    } catch (err) {
      next(err);
    }
  };

  monthlySheet: RequestHandler = async (req, res, next) => {
    try {
      const period = req.query["period"] as string;
      const sheet = await this.service.getMonthlySheet(period);
      res.json(successResponse(sheet));
    } catch (err) {
      next(err);
    }
  };

  reverse: RequestHandler = async (req, res, next) => {
    try {
      const id = req.params["id"] as string;
      const txn = await this.service.reverseTransaction({
        transactionId: id,
        reason: req.body.reason,
        performedBy: req.user!.id,
      });
      res.status(201).json(successResponse(txn));
    } catch (err) {
      next(err);
    }
  };

  getTransaction: RequestHandler = async (req, res, next) => {
    try {
      const id = req.params["id"] as string;
      const txn = await this.service.getTransaction(id);
      res.json(successResponse(txn));
    } catch (err) {
      next(err);
    }
  };

  listTransactions: RequestHandler = async (req, res, next) => {
    try {
      const result = await this.service.listTransactions(
        req.parsedQuery as never,
      );
      res.json(
        successResponse(result.data, {
          page: result.page,
          limit: result.limit,
          total: result.total,
          totalPages: result.totalPages,
        }),
      );
    } catch (err) {
      next(err);
    }
  };

  accountBalances: RequestHandler = async (_req, res, next) => {
    try {
      const balances = await this.service.getAccountBalances();
      res.json(successResponse(balances));
    } catch (err) {
      next(err);
    }
  };

  collectionSummary: RequestHandler = async (req, res, next) => {
    try {
      const kind = req.params["kind"] as CollectionKind;
      const summary = await this.service.getCollectionSummary(kind);
      res.json(successResponse(summary));
    } catch (err) {
      next(err);
    }
  };

  trialBalance: RequestHandler = async (_req, res, next) => {
    try {
      const trial = await this.service.getTrialBalance();
      res.json(successResponse(trial));
    } catch (err) {
      next(err);
    }
  };

  memberDeposits: RequestHandler = async (req, res, next) => {
    try {
      const memberId = req.params["memberId"] as string;
      const balance = await this.service.getMemberDeposits(memberId);
      res.json(successResponse({ memberId, depositBalance: balance }));
    } catch (err) {
      next(err);
    }
  };

  memberLedger: RequestHandler = async (req, res, next) => {
    try {
      const memberId = req.params["memberId"] as string;
      const accountCode = (req.parsedQuery as { accountCode?: string })
        ?.accountCode;
      const entries = await this.service.getMemberLedger(
        memberId,
        accountCode,
      );
      res.json(successResponse(entries));
    } catch (err) {
      next(err);
    }
  };

  loanBalance: RequestHandler = async (req, res, next) => {
    try {
      const loanId = req.params["loanId"] as string;
      const balance = await this.service.getLoanBalance(loanId);
      res.json(successResponse({ loanId, outstandingBalance: balance }));
    } catch (err) {
      next(err);
    }
  };

  listJournalEntries: RequestHandler = async (req, res, next) => {
    try {
      const filters = req.parsedQuery as {
        memberId?: string;
        accountCode?: string;
        startDate?: string;
        endDate?: string;
        referenceType?: string;
        status?: "POSTED" | "REVERSED";
        page: number;
        limit: number;
      };
      const result = await this.service.listJournalEntries(filters);
      res.json(successResponse(result));
    } catch (err) {
      next(err);
    }
  };

  loanLedger: RequestHandler = async (req, res, next) => {
    try {
      const filters = req.parsedQuery as {
        memberId?: string;
        startDate?: string;
        endDate?: string;
      };
      const result = await this.service.getLoanLedger(filters);
      res.json(successResponse(result));
    } catch (err) {
      next(err);
    }
  };

  memberStatement: RequestHandler = async (req, res, next) => {
    try {
      const memberId = req.params["memberId"] as string;
      const statement = await this.service.getMemberStatement(memberId);
      res.json(successResponse(statement));
    } catch (err) {
      next(err);
    }
  };

  bankInterest: RequestHandler = async (req, res, next) => {
    try {
      const txn = await this.service.recordBankInterest({
        ...req.body,
        createdBy: req.user!.id,
      });
      res.status(201).json(successResponse(txn));
    } catch (err) {
      next(err);
    }
  };

  savingsReport: RequestHandler = async (_req, res, next) => {
    try {
      const report = await this.service.getSavingsReport();
      res.json(successResponse(report));
    } catch (err) {
      next(err);
    }
  };

  detailedTrialBalance: RequestHandler = async (req, res, next) => {
    try {
      const filters = req.parsedQuery as {
        startDate?: string;
        endDate?: string;
      };
      const result = await this.service.getDetailedTrialBalance(filters);
      res.json(successResponse(result));
    } catch (err) {
      next(err);
    }
  };

  generalLedger: RequestHandler = async (req, res, next) => {
    try {
      const filters = req.parsedQuery as {
        accountCode?: string;
        startDate?: string;
        endDate?: string;
        memberId?: string;
      };
      const result = await this.service.getGeneralLedger(filters);
      res.json(successResponse(result));
    } catch (err) {
      next(err);
    }
  };
}
