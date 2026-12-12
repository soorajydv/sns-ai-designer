import mongoose from 'mongoose';
import { env } from './config/env';
import { garmentDesignWorker } from './jobs/garmentDesign.worker';
import { GarmentDesign } from './modules/garmentDesign/garmentDesign.model';
import { enqueueGarmentDesign, garmentDesignQueue } from './queues/garmentDesign.queue';
import { logger } from './utils/logger';

async function recoverOrphanedJobs(): Promise<void> {
  const designs = await GarmentDesign.find({ status: { $in: ['queued', 'processing'] } });

  for (const design of designs) {
    const existingJob = design.processingJobId
      ? await garmentDesignQueue.getJob(design.processingJobId)
      : undefined;
    if (
      existingJob &&
      ['waiting', 'active', 'delayed', 'prioritized'].includes(await existingJob.getState())
    ) {
      continue;
    }

    const jobId = `${design.id}-recovery-${Date.now()}`;
    design.status = 'queued';
    design.processingJobId = jobId;
    design.set('progress', {
      percent: 0,
      stage: 'queued',
      message: 'Recovered after a queue restart. Waiting for the worker.',
      updatedAt: new Date(),
    });
    await design.save();

    try {
      await enqueueGarmentDesign(
        {
          designId: design.id,
          organizationId: design.organizationId,
          requestedBy: design.createdBy,
        },
        jobId,
      );
      logger.info(`Recovered queued design ${design.id}.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown Redis error.';
      design.status = 'failed';
      design.failureMessage = `Could not recover this Redis job: ${message}`;
      design.set('progress', {
        percent: 0,
        stage: 'failed',
        message: design.failureMessage,
        updatedAt: new Date(),
      });
      await design.save();
    }
  }
}

async function startWorker(): Promise<void> {
  await mongoose.connect(env.mongoUri);
  await garmentDesignWorker.waitUntilReady();
  await recoverOrphanedJobs();

  const shutdown = async (signal: string) => {
    logger.info(`${signal} received. Closing garment design worker.`);
    await garmentDesignWorker.close();
    await mongoose.disconnect();
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

startWorker().catch((error: unknown) => {
  logger.error(
    `Unable to start worker: ${error instanceof Error ? error.message : 'Unknown error'}`,
  );
  process.exit(1);
});
