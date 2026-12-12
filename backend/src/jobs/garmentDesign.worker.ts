import { access } from 'node:fs/promises';
import path from 'node:path';
import type { Job } from 'bullmq';
import { Worker } from 'bullmq';
import { env } from '../config/env';
import { GarmentDesign } from '../modules/garmentDesign/garmentDesign.model';
import { openAIImageService } from '../modules/garmentDesign/openaiImage.service';
import { psdExportService } from '../modules/garmentDesign/psdExport.service';
import { garmentDesignService } from '../modules/garmentDesign/garmentDesign.service';
import type { GarmentDesignJobData } from '../queues/garmentDesign.queue';
import { createRedisConnection } from '../queues/redisConnection';
import { logger } from '../utils/logger';

async function setProgress(
  job: Job<GarmentDesignJobData>,
  percent: number,
  stage: 'analyzing' | 'extracting' | 'assembling-psd' | 'complete' | 'failed',
  message: string,
): Promise<void> {
  await job.updateProgress(percent);
  await garmentDesignService.updateProgress(job.data.designId, job.data.organizationId, {
    percent,
    stage,
    message,
  });
}

export const garmentDesignWorker = new Worker<GarmentDesignJobData>(
  env.redisQueueName,
  async (job) => {
    const design = await GarmentDesign.findOne({
      _id: job.data.designId,
      organizationId: job.data.organizationId,
    });
    if (!design) throw new Error('Design was deleted before processing started.');

    await setProgress(job, 5, 'analyzing', 'Worker started. Validating the uploaded mockup.');
    const asset = design.assets[0];
    if (!asset) throw new Error('No reference image is attached to this design.');

    const storageName = asset.storageName;
    if (path.basename(storageName) !== storageName) {
      throw new Error('The stored reference image path is invalid.');
    }
    const originalImagePath = path.resolve(env.uploadDir, storageName);
    await access(originalImagePath);

    await setProgress(job, 20, 'analyzing', 'Sending the jersey mockup and brief to OpenAI.');
    const generated = await openAIImageService.createCuttingSheet(design, originalImagePath);
    logger.info(
      `OpenAI image edit completed for design ${design.id} (${generated.requestId ?? 'no request id'}).`,
    );

    await setProgress(
      job,
      76,
      'extracting',
      'Cutting-sheet image received. Preparing Photoshop layers.',
    );
    await setProgress(job, 86, 'assembling-psd', 'Building and validating the Photoshop document.');
    const output = await psdExportService.create(design, originalImagePath, generated.imageBuffer);
    design.output = {
      previewFilename: output.previewFilename,
      psdFilename: output.psdFilename,
      width: output.width,
      height: output.height,
      model: generated.model,
      generatedAt: new Date(),
    };
    await design.save();
    await setProgress(
      job,
      100,
      'complete',
      'Cutting sheet and Photoshop file are ready for review.',
    );
  },
  {
    connection: createRedisConnection(),
    concurrency: 2,
    lockDuration: 5 * 60 * 1000,
    maxStalledCount: 1,
  },
);

garmentDesignWorker.on('ready', () => logger.info('Garment design worker is ready.'));
garmentDesignWorker.on('completed', (job) => logger.info(`Job ${job.id} completed.`));
garmentDesignWorker.on('failed', (job, error) => {
  if (!job) return;
  const percent = typeof job.progress === 'number' ? job.progress : 0;
  void garmentDesignService
    .updateProgress(job.data.designId, job.data.organizationId, {
      percent,
      stage: 'failed',
      message: error.message,
    })
    .then(() => logger.error(`Job ${job.id} failed: ${error.message}`))
    .catch((updateError: unknown) => {
      logger.error(
        `Job ${job.id} failed and its status could not be saved: ${updateError instanceof Error ? updateError.message : 'Unknown error'}`,
      );
    });
});
garmentDesignWorker.on('error', (error) => logger.error(`Worker error: ${error.message}`));
