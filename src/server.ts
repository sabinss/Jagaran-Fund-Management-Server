import { createApp } from './app.js';
import { config } from './config/index.js';
import { logger } from './config/logger.js';
import { prisma } from './common/db/prisma.js';
import { startScheduler } from './jobs/scheduler.js';

async function main() {
  const app = createApp();

  // Verify database connection
  try {
    await prisma.$connect();
    logger.info('Database connected');
  } catch (err) {
    logger.error('Failed to connect to database', { error: err });
    process.exit(1);
  }

  startScheduler();

  app.listen(config.port, () => {
    logger.info(`Server running on http://localhost:${config.port}`);
    logger.info(`Health check: http://localhost:${config.port}/api/v1/health`);
    logger.info(`Environment: ${config.nodeEnv}`);
  });

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    logger.info(`${signal} received. Shutting down gracefully...`);
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main();
