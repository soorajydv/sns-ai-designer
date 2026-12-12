import type { FilterQuery } from 'mongoose';
import { Types } from 'mongoose';
import type { GarmentDesignDocument } from './garmentDesign.model';
import { GarmentDesign } from './garmentDesign.model';
import path from 'node:path';
import { env } from '../../config/env';

type Scope = { organizationId: string; userId: string; customerId: string; role: string };
function accessFilter(scope: Scope): FilterQuery<GarmentDesignDocument> {
  const filter: FilterQuery<GarmentDesignDocument> = { organizationId: scope.organizationId };
  if (scope.role === 'customer') filter.customerId = scope.customerId;
  return filter;
}

export class GarmentDesignService {
  async create(
    scope: Scope,
    input: { title: string; garmentType: string; orderReference?: string; prompt: string },
  ) {
    return GarmentDesign.create({
      ...input,
      organizationId: scope.organizationId,
      customerId: scope.customerId,
      createdBy: scope.userId,
    });
  }

  async list(scope: Scope) {
    return GarmentDesign.find(accessFilter(scope))
      .sort({ createdAt: -1 })
      .select('-assets.storageName');
  }

  async get(scope: Scope, id: string) {
    if (!Types.ObjectId.isValid(id)) return null;
    return GarmentDesign.findOne({ _id: id, ...accessFilter(scope) });
  }

  async addAsset(
    scope: Scope,
    id: string,
    asset: { originalName: string; storageName: string; mimeType: string; size: number },
  ) {
    const design = await this.get(scope, id);
    if (!design) return null;
    design.assets.push(asset as never);
    await design.save();
    return design;
  }

  async updateComponents(
    scope: Scope,
    id: string,
    components: Array<{ id?: string; label: string; kind: string; reviewRequired: boolean }>,
  ) {
    const design = await this.get(scope, id);
    if (!design) return null;
    design.components = components.map((component) => ({
      label: component.label,
      kind: component.kind,
      reviewRequired: component.reviewRequired,
    })) as never;
    await design.save();
    return design;
  }

  async queueProcessing(scope: Scope, id: string) {
    const design = await this.get(scope, id);
    if (!design) return null;
    if (!design.assets.length)
      throw Object.assign(new Error('Upload at least one reference image first.'), {
        status: 409,
        code: 'IMAGE_REQUIRED',
      });
    if (design.status === 'ready-for-review')
      throw Object.assign(new Error('This design has already been processed.'), {
        status: 409,
        code: 'DESIGN_ALREADY_PROCESSED',
      });

    const { enqueueGarmentDesign, garmentDesignQueue } =
      await import('../../queues/garmentDesign.queue');
    if ((design.status === 'queued' || design.status === 'processing') && design.processingJobId) {
      const activeJob = await garmentDesignQueue.getJob(design.processingJobId);
      if (
        activeJob &&
        ['waiting', 'active', 'delayed', 'prioritized'].includes(await activeJob.getState())
      ) {
        return design;
      }
    }

    design.status = 'queued';
    design.failureMessage = undefined;
    design.set('progress', {
      percent: 0,
      stage: 'queued',
      message: 'Waiting for the Redis worker to pick up this job.',
      updatedAt: new Date(),
    });
    await design.save();

    try {
      const job = await enqueueGarmentDesign({
        designId: design.id,
        organizationId: scope.organizationId,
        requestedBy: scope.userId,
      });
      design.processingJobId = job.id;
      await design.save();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown Redis error.';
      await this.updateProgress(id, scope.organizationId, {
        percent: 0,
        stage: 'failed',
        message: `Could not add this design to the Redis queue: ${message}`,
      });
      throw error;
    }
    return design;
  }

  async getOutputFile(scope: Scope, id: string, type: 'psd' | 'preview') {
    const design = await this.get(scope, id);
    if (!design?.output) return null;
    const filename = type === 'psd' ? design.output.psdFilename : design.output.previewFilename;
    if (!filename || path.basename(filename) !== filename) return null;
    return {
      path: path.resolve(env.uploadDir, filename),
      downloadName: `${design.title.replace(/[^a-z0-9-_]+/gi, '-').replace(/^-|-$/g, '')}-${type}.${type === 'psd' ? 'psd' : 'png'}`,
    };
  }

  async updateProgress(
    id: string,
    organizationId: string,
    progress: {
      percent: number;
      stage: 'queued' | 'analyzing' | 'extracting' | 'assembling-psd' | 'complete' | 'failed';
      message: string;
    },
  ) {
    if (!Types.ObjectId.isValid(id)) return null;
    const percent = Math.max(0, Math.min(100, Math.round(progress.percent)));
    const status =
      progress.stage === 'complete'
        ? 'ready-for-review'
        : progress.stage === 'failed'
          ? 'failed'
          : progress.stage === 'queued'
            ? 'queued'
            : 'processing';
    return GarmentDesign.findOneAndUpdate(
      { _id: id, organizationId },
      {
        $set: {
          status,
          progress: { ...progress, percent, updatedAt: new Date() },
          ...(progress.stage === 'failed' ? { failureMessage: progress.message } : {}),
        },
      },
      { new: true },
    );
  }
}

export const garmentDesignService = new GarmentDesignService();
