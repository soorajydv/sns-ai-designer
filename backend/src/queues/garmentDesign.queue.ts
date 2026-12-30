import type { Job } from 'bullmq';
import { Queue } from 'bullmq';
import { env } from '../config/env';
import { createRedisConnection } from './redisConnection';

export interface GarmentDesignJobData {
  designId: string;
  organizationId: string;
  requestedBy: string;
  /** generate: full AI run (default); rebuild: reuse corrected boxes; players: one file each. */
  kind?: 'generate' | 'rebuild' | 'players';
  runId?: string;
}

export const garmentDesignQueue = new Queue<GarmentDesignJobData>(env.redisQueueName, {
  connection: createRedisConnection(),
  defaultJobOptions: {
    attempts: 1,
    removeOnComplete: { age: 60 * 60 * 24, count: 1000 },
    removeOnFail: { age: 60 * 60 * 24 * 7, count: 1000 },
  },
});

export function enqueueGarmentDesign(
  data: GarmentDesignJobData,
  jobId = `${data.designId}-${Date.now()}`,
): Promise<Job<GarmentDesignJobData>> {
  return garmentDesignQueue.add('process-garment-design', data, {
    jobId,
  });
}
