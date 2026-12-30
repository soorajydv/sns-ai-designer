import type { Job } from 'bullmq';
import { Worker } from 'bullmq';
import { env } from '../config/env';
import { activityService, systemActor } from '../modules/garmentDesign/activity.service';
import { designOutputService } from '../modules/garmentDesign/designOutput.service';
import type { ProgressStage } from '../modules/garmentDesign/garmentDesign.constants';
import { GarmentDesign } from '../modules/garmentDesign/garmentDesign.model';
import { garmentDesignService } from '../modules/garmentDesign/garmentDesign.service';
import { playerFilesService } from '../modules/garmentDesign/playerFiles.service';
import type { GarmentDesignJobData } from '../queues/garmentDesign.queue';
import { createRedisConnection } from '../queues/redisConnection';
import { logger } from '../utils/logger';

async function setProgress(
  job: Job<GarmentDesignJobData>,
  percent: number,
  stage: Exclude<ProgressStage, 'not-started' | 'queued'>,
  message: string,
): Promise<void> {
  while (true) {
    const design = await GarmentDesign.findOne({
      _id: job.data.designId,
      organizationId: job.data.organizationId,
    }).select('processingControl');
    if (!design || design.processingControl === 'stopped') {
      throw Object.assign(new Error('Generation was stopped.'), { code: 'JOB_STOPPED' });
    }
    if (design.processingControl !== 'paused') break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  logger.info(`Design ${job.data.designId} pipeline: ${stage} (${percent}%) — ${message}`);
  await job.updateProgress(percent);
  await garmentDesignService.updateProgress(job.data.designId, job.data.organizationId, {
    percent,
    stage,
    message,
  });
}

/** Provider and file errors can be long or technical; keep what helps the user act on them. */
function friendlyFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : 'Unknown error.';
  const status = (error as { status?: number }).status;
  if ((error as { code?: string }).code === 'GEMINI_KEY_MISSING') {
    return 'Image generation is not configured (GEMINI_API_KEY is missing). Contact an administrator.';
  }
  if (status === 401 || status === 403)
    return 'Gemini rejected the API key. Contact an administrator.';
  if (status === 429)
    return 'Gemini is rate limiting requests or the quota is used up. Retry in a few minutes.';
  if (status === 400 && /safety|moderation/i.test(message)) {
    return 'Gemini declined this image or brief under its safety rules. Adjust the brief or mockup and retry.';
  }
  return message.slice(0, 500);
}

export const garmentDesignWorker = new Worker<GarmentDesignJobData>(
  env.redisQueueName,
  async (job) => {
    if (job.data.kind === 'players') {
      await playerFilesService.run(job.data.designId, job.data.runId ?? '');
      return;
    }
    const rebuild = job.data.kind === 'rebuild';
    const startedAt = Date.now();
    logger.info(`Job ${job.id} pipeline started for design ${job.data.designId}.`);
    const design = await GarmentDesign.findOne({
      _id: job.data.designId,
      organizationId: job.data.organizationId,
    });
    if (!design) throw new Error('Design was deleted before processing started.');
    const ref = {
      id: design.id as string,
      organizationId: design.organizationId,
      customerId: design.customerId,
      title: design.title,
    };

    await setProgress(job, 5, 'analyzing', 'Worker started. Validating the uploaded mockup.');
    await activityService.record(
      ref,
      'design.processing-started',
      systemActor,
      rebuild ? 'Rebuild started.' : 'Generation started.',
      {
        jobId: job.id,
      },
    );

    logger.info(`Job ${job.id} pipeline: generating cutting sheet.`);
    const report = (
      percent: number,
      stage: Exclude<ProgressStage, 'not-started' | 'queued' | 'complete' | 'failed'>,
      message: string,
    ) => setProgress(job, percent, stage, message);
    const result = rebuild
      ? await designOutputService.rebuild(design, report)
      : await designOutputService.generate(design, report);
    // Write only what this job produced. Players or logos may have been edited while it ran, and
    // saving the whole document would either overwrite them or be rejected as out of date.
    const made = design.toObject();
    await GarmentDesign.updateOne(
      { _id: design._id },
      {
        $set: {
          status: 'ready-for-review',
          output: made.output,
          components: made.components,
          ...(made.analysis ? { analysis: made.analysis } : {}),
        },
        $push: { versions: made.output },
        $unset: { failureMessage: 1, review: 1, ...(made.analysis ? {} : { analysis: 1 }) },
      },
    );
    logger.info(
      `Design ${design.id} v${result.output.version}: ${result.pieceCount} pieces (${result.requestId ?? 'no request id'}).`,
    );

    const summary = result.layered
      ? `${result.pieceCount} cutout pieces in separate layers`
      : `single-layer sheet (${result.extractionNote ?? 'pieces could not be separated'})`;
    await setProgress(
      job,
      100,
      'complete',
      `Version ${result.output.version} is ready: ${summary}. Review it before printing.`,
    );
    await activityService.record(
      ref,
      'design.generated',
      systemActor,
      `Generated version ${result.output.version}: ${summary}.`,
      {
        version: result.output.version,
        pieceCount: result.pieceCount,
        layered: result.layered,
        model: result.output.model,
      },
    );
    logger.info(
      `Job ${job.id} pipeline finished for design ${design.id} in ${Date.now() - startedAt}ms.`,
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
  if (job.data.kind === 'players') {
    logger.error(`Player files job ${job.id} failed: ${error.message}`);
    return;
  }
  const percent = typeof job.progress === 'number' ? job.progress : 0;
  if ((error as { code?: string }).code === 'JOB_STOPPED') {
    logger.info(`Job ${job.id} stopped by request.`);
    return;
  }
  const message = friendlyFailure(error);
  logger.error(`Job ${job.id} failed: ${error.message}`);
  void garmentDesignService
    .updateProgress(job.data.designId, job.data.organizationId, {
      percent,
      stage: 'failed',
      message,
    })
    .then((design) => {
      if (!design) return;
      return activityService.record(
        {
          id: design.id as string,
          organizationId: design.organizationId,
          customerId: design.customerId,
          title: design.title,
        },
        'design.failed',
        systemActor,
        `Generation failed: ${message}`,
        { jobId: job.id },
      );
    })
    .catch((updateError: unknown) => {
      logger.error(
        `Job ${job.id} failed and its status could not be saved: ${updateError instanceof Error ? updateError.message : 'Unknown error'}`,
      );
    });
});
garmentDesignWorker.on('error', (error) => logger.error(`Worker error: ${error.message}`));
