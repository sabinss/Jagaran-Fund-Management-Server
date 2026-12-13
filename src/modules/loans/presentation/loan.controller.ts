import type { RequestHandler } from "express";
import { successResponse } from "../../../common/types/api-response.js";
import type { LoanService } from "../application/loan.service.js";

export class LoanController {
  constructor(private readonly service: LoanService) {}

  list: RequestHandler = async (req, res, next) => {
    try {
      const result = await this.service.list(req.parsedQuery as never);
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

  getById: RequestHandler = async (req, res, next) => {
    try {
      const loan = await this.service.getById(req.params["id"] as string);
      res.json(successResponse(loan));
    } catch (err) {
      next(err);
    }
  };

  create: RequestHandler = async (req, res, next) => {
    try {
      const loan = await this.service.create(req.body);
      res.status(201).json(successResponse(loan));
    } catch (err) {
      next(err);
    }
  };

  approve: RequestHandler = async (req, res, next) => {
    try {
      const loan = await this.service.approve(
        req.params["id"] as string,
        req.user!.id,
      );
      res.json(successResponse(loan));
    } catch (err) {
      next(err);
    }
  };

  reject: RequestHandler = async (req, res, next) => {
    try {
      const loan = await this.service.reject(
        req.params["id"] as string,
        req.user!.id,
      );
      res.json(successResponse(loan));
    } catch (err) {
      next(err);
    }
  };

  summary: RequestHandler = async (_req, res, next) => {
    try {
      const data = await this.service.getSummary();
      res.json(successResponse(data));
    } catch (err) {
      next(err);
    }
  };
}
