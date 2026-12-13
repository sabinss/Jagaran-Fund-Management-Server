import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { config } from './config/index.js';
import { errorHandler } from './common/middleware/error-handler.js';
import { successResponse } from './common/types/api-response.js';
import { prisma } from './common/db/prisma.js';
import { createAuthRouter } from './modules/auth/presentation/auth.routes.js';
import { createMemberRouter } from './modules/members/presentation/member.routes.js';
import { createAccountingRouter } from './modules/accounting/presentation/accounting.routes.js';
import { createSettingsRouter } from './modules/settings/presentation/settings.routes.js';
import { createMeetingRouter } from './modules/meetings/presentation/meeting.routes.js';
import { createRosterRouter } from './modules/roster/presentation/roster.routes.js';
import { createLoanRouter } from './modules/loans/presentation/loan.routes.js';

export function createApp() {
  const app = express();

  // Security & parsing
  app.use(helmet());
  app.use(
    cors({
      origin: config.client.url,
      credentials: true,
    }),
  );
  app.use(express.json());
  app.use(cookieParser());

  // Health check
  app.get('/api/v1/health', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json(
        successResponse({
          status: 'healthy',
          timestamp: new Date().toISOString(),
          uptime: process.uptime(),
          database: 'connected',
        }),
      );
    } catch {
      res.status(503).json({
        success: false,
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Database connection failed',
        },
        data: {
          status: 'unhealthy',
          timestamp: new Date().toISOString(),
          database: 'disconnected',
        },
      });
    }
  });

  // API routes
  app.use('/api/v1/auth', createAuthRouter());
  app.use('/api/v1/members', createMemberRouter());
  app.use('/api/v1/accounting', createAccountingRouter());
  app.use('/api/v1/settings', createSettingsRouter());
  app.use('/api/v1/meetings', createMeetingRouter());
  app.use('/api/v1/roster', createRosterRouter());
  app.use('/api/v1/loans', createLoanRouter());

  // Error handler (must be last)
  app.use(errorHandler);

  return app;
}
