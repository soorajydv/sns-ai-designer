import mongoose from 'mongoose';
import { app } from './app';
import { env } from './config/env';
import { logger } from './utils/logger';

async function start() {
  await mongoose.connect(env.mongoUri);
  app.listen(env.port, () => logger.info(`Garment Studio API listening on :${env.port}`));
}

start().catch((error: unknown) => {
  logger.error(`Unable to start API: ${error instanceof Error ? error.message : 'Unknown error'}`);
  process.exit(1);
});
