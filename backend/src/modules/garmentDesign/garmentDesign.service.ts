import { createHash, randomBytes } from 'node:crypto';
import { access } from 'node:fs/promises';
import type { FilterQuery, SortOrder } from 'mongoose';
import { Types } from 'mongoose';
import { env } from '../../config/env';
import type { Actor } from './activity.service';
import { activityService, userActor } from './activity.service';
import type { OutputFileType, ProgressStage } from './garmentDesign.constants';
import type { GarmentDesignDocument, GarmentDesignFields } from './garmentDesign.model';
import { GarmentDesign } from './garmentDesign.model';
import type { Scope } from './garmentDesign.helpers';
import {
  dateRange,
  escapeRegex,
  httpError,
  isReviewer,
  safeFileStem,
} from './garmentDesign.helpers';
import type { DesignListQuery } from './garmentDesign.validation';
import { designOutputService, ensureJpeg, storagePath } from './designOutput.service';

const ACTIVE_JOB_STATES = ['waiting', 'active', 'delayed', 'prioritized'];

function accessFilter(scope: Scope): FilterQuery<GarmentDesignFields> {
  const filter: FilterQuery<GarmentDesignFields> = { organizationId: scope.organizationId };
  if (scope.role === 'customer') filter.customerId = scope.customerId;
  return filter;
}

const ref = (design: GarmentDesignDocument) => ({
  id: design.id as string,
  organizationId: design.organizationId,
  customerId: design.customerId,
  title: design.title,
});

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const SORTS: Record<DesignListQuery['sort'], Record<string, SortOrder>> = {
  '-createdAt': { createdAt: -1 },
  createdAt: { createdAt: 1 },
  '-updatedAt': { updatedAt: -1 },
  updatedAt: { updatedAt: 1 },
  title: { title: 1, createdAt: -1 },
  '-title': { title: -1, createdAt: -1 },
  status: { status: 1, updatedAt: -1 },
};

const FILE_META: Record<OutputFileType, { ext: string; mime: string }> = {
  psd: { ext: 'psd', mime: 'image/vnd.adobe.photoshop' },
  pdf: { ext: 'pdf', mime: 'application/pdf' },
  preview: { ext: 'png', mime: 'image/png' },
  jpg: { ext: 'jpg', mime: 'image/jpeg' },
  thumbnail: { ext: 'webp', mime: 'image/webp' },
  original: { ext: 'img', mime: 'application/octet-stream' },
};

export class GarmentDesignService {
  async create(
    scope: Scope,
    input: { title: string; garmentType: string; orderReference?: string; prompt: string },
  ) {
    const design = await GarmentDesign.create({
      ...input,
      organizationId: scope.organizationId,
      customerId: scope.customerId,
      createdBy: scope.userId,
    });
    await activityService.record(
      ref(design),
      'design.created',
      userActor(scope),
      'Design created.',
      {
        garmentType: design.garmentType,
        orderReference: design.orderReference,
      },
    );
    return design;
  }

  private listFilter(scope: Scope, query: DesignListQuery) {
    const filter = accessFilter(scope);
    if (query.customerId && scope.role !== 'customer') filter.customerId = query.customerId;
    if (query.garmentType)
      filter.garmentType = new RegExp(`^${escapeRegex(query.garmentType)}$`, 'i');
    if (query.hasOutput) filter.output = { $exists: query.hasOutput === 'true' };
    const createdAt = dateRange(query.from, query.to);
    if (createdAt) filter.createdAt = createdAt;
    if (query.q) {
      const pattern = new RegExp(escapeRegex(query.q), 'i');
      filter.$or = [
        { title: pattern },
        { orderReference: pattern },
        { prompt: pattern },
        { garmentType: pattern },
        ...(Types.ObjectId.isValid(query.q) ? [{ _id: new Types.ObjectId(query.q) }] : []),
      ];
    }
    return filter;
  }

  /** Paged, filtered, searchable records with status counts for the filter chips. */
  async list(scope: Scope, query: DesignListQuery) {
    const base = this.listFilter(scope, query);
    const filter = query.status.length ? { ...base, status: { $in: query.status } } : base;
    const [items, total, counts, garmentTypes] = await Promise.all([
      GarmentDesign.find(filter)
        .sort(SORTS[query.sort])
        .skip((query.page - 1) * query.pageSize)
        .limit(query.pageSize)
        .select('-prompt -versions -components.box -analysis -players -playerRun -logos'),
      GarmentDesign.countDocuments(filter),
      GarmentDesign.aggregate<{ _id: string; count: number }>([
        { $match: base },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      GarmentDesign.distinct('garmentType', accessFilter(scope)),
    ]);
    return {
      items,
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.ceil(total / query.pageSize),
      statusCounts: Object.fromEntries(counts.map((c) => [c._id, c.count])),
      garmentTypes: (garmentTypes as string[]).filter(Boolean).sort(),
    };
  }

  async exportRows(scope: Scope, query: DesignListQuery, limit = 5000) {
    const base = this.listFilter(scope, query);
    const filter = query.status.length ? { ...base, status: { $in: query.status } } : base;
    return GarmentDesign.find(filter).sort(SORTS[query.sort]).limit(limit).lean();
  }

  async get(scope: Scope, id: string) {
    if (!Types.ObjectId.isValid(id)) return null;
    return GarmentDesign.findOne({ _id: id, ...accessFilter(scope) });
  }

  private async require(scope: Scope, id: string) {
    const design = await this.get(scope, id);
    if (!design) throw httpError(404, 'DESIGN_NOT_FOUND', 'Design not found.');
    return design;
  }

  async update(
    scope: Scope,
    id: string,
    input: { title?: string; garmentType?: string; orderReference?: string; prompt?: string },
  ) {
    const design = await this.require(scope, id);
    if (
      design.status === 'queued' ||
      design.status === 'processing' ||
      design.status === 'paused'
    ) {
      throw httpError(409, 'DESIGN_BUSY', 'Wait for the current generation to finish.');
    }
    const changed = Object.keys(input).filter(
      (key) => input[key as keyof typeof input] !== design.get(key),
    );
    design.set(input);
    await design.save();
    if (changed.length) {
      await activityService.record(
        ref(design),
        'design.updated',
        userActor(scope),
        `Updated ${changed.join(', ')}.`,
        {
          fields: changed,
        },
      );
    }
    return design;
  }

  async addAsset(
    scope: Scope,
    id: string,
    asset: {
      originalName: string;
      storageName: string;
      thumbnailName?: string;
      mimeType: string;
      size: number;
      width?: number;
      height?: number;
    },
  ) {
    const design = await this.get(scope, id);
    if (!design) return null;
    design.assets.push(asset as never);
    await design.save();
    await activityService.record(
      ref(design),
      'design.image-uploaded',
      userActor(scope),
      `Uploaded reference image ${asset.originalName}.`,
      { size: asset.size, width: asset.width, height: asset.height },
    );
    return design;
  }

  /** Reviewers rename/reclassify pieces; the PSD and PDF are rebuilt as a new version. */
  async updateComponents(
    scope: Scope,
    id: string,
    updates: Array<{ id: string; label: string; kind: string; reviewRequired: boolean }>,
  ) {
    const design = await this.require(scope, id);
    if (!design.output) {
      throw httpError(409, 'OUTPUT_NOT_READY', 'Pieces can be edited once the sheet is generated.');
    }
    if (
      design.status === 'queued' ||
      design.status === 'processing' ||
      design.status === 'paused'
    ) {
      throw httpError(409, 'DESIGN_BUSY', 'Wait for the current generation to finish.');
    }
    let changed = 0;
    for (const update of updates) {
      const component = design.components.id(update.id);
      if (!component) continue;
      if (
        component.label !== update.label ||
        component.kind !== update.kind ||
        component.reviewRequired !== update.reviewRequired
      ) {
        component.label = update.label;
        component.kind = update.kind as never;
        component.reviewRequired = update.reviewRequired;
        component.labelSource = 'reviewer';
        changed += 1;
      }
    }
    if (!changed) return design;
    await activityService.record(
      ref(design),
      'design.components-updated',
      userActor(scope),
      `Updated ${changed} piece${changed === 1 ? '' : 's'}.`,
      { changed },
    );
    const result = await designOutputService.rebuild(design);
    await design.save();
    await activityService.record(
      ref(design),
      'design.psd-rebuilt',
      userActor(scope),
      `Rebuilt the Photoshop file and print PDF as version ${result.output.version}.`,
      { version: result.output.version },
    );
    return design;
  }

  /** Changes that rebuild files must wait for a running generation. */
  assertIdle(design: GarmentDesignDocument) {
    if (design.status === 'queued' || design.status === 'processing' || design.status === 'paused')
      throw httpError(409, 'DESIGN_BUSY', 'Wait for the current generation to finish.');
  }

  async queueProcessing(
    scope: Scope,
    id: string,
    options: { allowReprocess?: boolean; kind?: 'generate' | 'rebuild' } = {},
  ) {
    const design = await this.get(scope, id);
    if (!design) return null;
    if (!design.assets.length)
      throw httpError(409, 'IMAGE_REQUIRED', 'Upload at least one reference image first.');
    if (
      design.output &&
      !options.allowReprocess &&
      design.status !== 'failed' &&
      design.status !== 'cancelled'
    )
      throw httpError(
        409,
        'DESIGN_ALREADY_PROCESSED',
        'This design has already been generated. Use Regenerate to create a new version.',
      );

    const { enqueueGarmentDesign, garmentDesignQueue } =
      await import('../../queues/garmentDesign.queue');
    if (
      (design.status === 'queued' ||
        design.status === 'processing' ||
        design.status === 'paused') &&
      design.processingJobId
    ) {
      const activeJob = await garmentDesignQueue.getJob(design.processingJobId);
      if (activeJob && ACTIVE_JOB_STATES.includes(await activeJob.getState())) return design;
    }

    design.status = 'queued';
    design.processingControl = 'running';
    design.failureMessage = undefined;
    design.set('progress', {
      percent: 0,
      stage: 'queued',
      message: 'Waiting for the worker to pick up this job.',
      updatedAt: new Date(),
    });
    await design.save();

    try {
      const job = await enqueueGarmentDesign({
        designId: design.id,
        organizationId: scope.organizationId,
        requestedBy: scope.userId,
        kind: options.kind ?? 'generate',
      });
      design.processingJobId = job.id;
      await design.save();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown Redis error.';
      await this.updateProgress(id, scope.organizationId, {
        percent: 0,
        stage: 'failed',
        message: `Could not add this design to the queue: ${message}`,
      });
      throw error;
    }
    await activityService.record(
      ref(design),
      'design.queued',
      userActor(scope),
      design.versions.length
        ? `Queued generation of version ${design.versions.length + 1}.`
        : 'Queued for cutout generation.',
      { jobId: design.processingJobId },
    );
    return design;
  }

  /** New AI version, optionally with an updated brief. Earlier versions stay downloadable. */
  async regenerate(scope: Scope, id: string, input: { prompt?: string }) {
    const design = await this.require(scope, id);
    if (
      design.status === 'queued' ||
      design.status === 'processing' ||
      design.status === 'paused'
    ) {
      throw httpError(409, 'DESIGN_BUSY', 'This design is already being generated.');
    }
    if (input.prompt && input.prompt !== design.prompt) {
      design.prompt = input.prompt;
      await design.save();
    }
    await activityService.record(
      ref(design),
      'design.regenerated',
      userActor(scope),
      input.prompt ? 'Requested a new version with an updated brief.' : 'Requested a new version.',
    );
    return this.queueProcessing(scope, id, { allowReprocess: true });
  }

  async controlProcessing(scope: Scope, id: string, action: 'pause' | 'resume' | 'stop') {
    const design = await this.get(scope, id);
    if (!design) return null;
    if (!['queued', 'processing', 'paused'].includes(design.status)) {
      throw httpError(409, 'DESIGN_NOT_ACTIVE', 'This design has no active job to control.');
    }
    const { garmentDesignQueue } = await import('../../queues/garmentDesign.queue');
    const job = design.processingJobId
      ? await garmentDesignQueue.getJob(design.processingJobId)
      : null;
    if (action === 'stop' && job && (await job.getState()) === 'waiting') {
      await job.remove();
    }
    if (action === 'pause') {
      design.processingControl = 'paused';
      design.status = 'paused';
      design.set('progress.message', 'Paused. Resume to continue generation.');
    } else if (action === 'resume') {
      design.processingControl = 'running';
      design.status = job && (await job.getState()) === 'waiting' ? 'queued' : 'processing';
      design.set('progress.message', 'Resuming generation.');
    } else {
      design.processingControl = 'stopped';
      design.status = 'cancelled';
      design.failureMessage = undefined;
      design.set('progress.stage', 'failed');
      design.set('progress.message', 'Generation stopped.');
    }
    await design.save();
    return design;
  }

  async review(
    scope: Scope,
    id: string,
    input: { decision: 'approved' | 'revision-requested'; note?: string },
  ) {
    if (!isReviewer(scope.role)) throw httpError(403, 'FORBIDDEN', 'Reviewer access required.');
    const design = await this.require(scope, id);
    if (!design.output) {
      throw httpError(409, 'OUTPUT_NOT_READY', 'Only generated designs can be reviewed.');
    }
    if (
      design.status === 'queued' ||
      design.status === 'processing' ||
      design.status === 'paused'
    ) {
      throw httpError(409, 'DESIGN_BUSY', 'Wait for the current generation to finish.');
    }
    design.status = input.decision;
    design.set('review', {
      decision: input.decision,
      note: input.note,
      by: scope.userId,
      role: scope.role,
      at: new Date(),
    });
    await design.save();
    await activityService.record(
      ref(design),
      input.decision === 'approved' ? 'design.approved' : 'design.revision-requested',
      userActor(scope),
      input.decision === 'approved'
        ? `Approved version ${design.output.version} for printing.`
        : `Requested a revision${input.note ? `: ${input.note}` : '.'}`,
      { version: design.output.version, note: input.note },
    );
    return design;
  }

  private resolveFile(design: GarmentDesignDocument, type: OutputFileType, version?: number) {
    const stem = `${safeFileStem(design.title)}${design.orderReference ? `-${safeFileStem(design.orderReference)}` : ''}`;
    if (type === 'original') {
      const asset = design.assets[design.assets.length - 1];
      if (!asset) return null;
      const ext = asset.originalName.split('.').pop()?.toLowerCase() ?? 'img';
      return {
        path: storagePath(asset.storageName),
        downloadName: `${stem}-original.${ext.replace(/[^a-z0-9]/g, '') || 'img'}`,
        mimeType: asset.mimeType,
      };
    }
    if (type === 'thumbnail') {
      const thumb =
        design.output?.thumbnailFilename ?? design.assets[design.assets.length - 1]?.thumbnailName;
      return thumb
        ? {
            path: storagePath(thumb),
            downloadName: `${stem}-thumbnail.webp`,
            mimeType: 'image/webp',
          }
        : null;
    }
    const output = version
      ? design.versions.find((entry) => entry.version === version)
      : design.output;
    if (!output) return null;
    const filename =
      type === 'psd'
        ? output.psdFilename
        : type === 'pdf'
          ? output.pdfFilename
          : output.previewFilename;
    if (!filename) return null;
    const label =
      type === 'preview' || type === 'jpg' ? 'cutting-sheet' : type === 'pdf' ? 'print' : 'cutouts';
    return {
      path: storagePath(type === 'jpg' ? `${filename}.jpg` : filename),
      downloadName: `${stem}-v${output.version}-${label}.${FILE_META[type].ext}`,
      mimeType: FILE_META[type].mime,
      version: output.version,
    };
  }

  async getOutputFile(
    scope: Scope,
    id: string,
    type: OutputFileType,
    options: { version?: number; inline?: boolean } = {},
  ) {
    const design = await this.get(scope, id);
    if (!design) return null;
    const file = this.resolveFile(design, type, options.version);
    if (!file) return null;
    if (type === 'jpg') await ensureJpeg(file.path);
    await access(file.path).catch(() => {
      throw httpError(410, 'FILE_MISSING', 'This file is no longer available on the server.');
    });
    if (!options.inline && type !== 'thumbnail') {
      await activityService.record(
        ref(design),
        'file.downloaded',
        userActor(scope),
        `Downloaded ${file.downloadName}.`,
        { type, version: file.version },
      );
    }
    return file;
  }

  async createShare(
    scope: Scope,
    id: string,
    input: { label?: string; expiresInDays?: number; allowPsd: boolean },
  ) {
    const design = await this.require(scope, id);
    if (!design.output) {
      throw httpError(409, 'OUTPUT_NOT_READY', 'Share the design once its files are generated.');
    }
    const token = randomBytes(24).toString('base64url');
    const days = input.expiresInDays ?? env.shareLinkDays;
    const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    design.shares.push({
      tokenHash: hashToken(token),
      label: input.label,
      createdBy: scope.userId,
      expiresAt,
      allowPsd: input.allowPsd,
    } as never);
    await design.save();
    const share = design.shares[design.shares.length - 1];
    await activityService.record(
      ref(design),
      'share.created',
      userActor(scope),
      `Created share link${input.label ? ` "${input.label}"` : ''} valid for ${days} day${days === 1 ? '' : 's'}.`,
      { shareId: share.id, expiresAt, allowPsd: input.allowPsd },
    );
    return { design, share, token };
  }

  async revokeShare(scope: Scope, id: string, shareId: string) {
    const design = await this.require(scope, id);
    const share = design.shares.id(shareId);
    if (!share) throw httpError(404, 'SHARE_NOT_FOUND', 'Share link not found.');
    if (!share.revokedAt) {
      share.revokedAt = new Date();
      await design.save();
      await activityService.record(
        ref(design),
        'share.revoked',
        userActor(scope),
        `Revoked share link${share.label ? ` "${share.label}"` : ''}.`,
        { shareId },
      );
    }
    return design;
  }

  /** Public, token-based access for printers. Returns null for unknown, expired or revoked links. */
  async resolveShare(token: string) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
    const tokenHash = hashToken(token);
    const design = await GarmentDesign.findOne({ 'shares.tokenHash': tokenHash });
    const share = design?.shares.find((entry) => entry.tokenHash === tokenHash);
    if (!design || !share || share.revokedAt || share.expiresAt.getTime() < Date.now()) return null;
    if (!design.output) return null;
    return { design, share };
  }

  async recordShareAccess(token: string, type?: OutputFileType) {
    const resolved = await this.resolveShare(token);
    if (!resolved) return null;
    const { design, share } = resolved;
    await GarmentDesign.updateOne(
      { _id: design._id, 'shares._id': share._id },
      { $inc: { 'shares.$.accessCount': 1 }, $set: { 'shares.$.lastAccessedAt': new Date() } },
    );
    const actor: Actor = { type: 'share-link', id: share.id as string };
    if (type) {
      await activityService.record(
        ref(design),
        'share.downloaded',
        actor,
        `Share link${share.label ? ` "${share.label}"` : ''} downloaded the ${type.toUpperCase()}.`,
        { shareId: share.id, type, version: design.output?.version },
      );
    } else {
      await activityService.record(
        ref(design),
        'share.viewed',
        actor,
        `Share link${share.label ? ` "${share.label}"` : ''} was opened.`,
        { shareId: share.id },
      );
    }
    return resolved;
  }

  async getSharedFile(token: string, type: OutputFileType, inline: boolean) {
    const resolved = await this.resolveShare(token);
    if (!resolved) return null;
    if (type === 'psd' && !resolved.share.allowPsd) {
      throw httpError(403, 'PSD_NOT_SHARED', 'The Photoshop file is not included in this link.');
    }
    const file = this.resolveFile(resolved.design, type);
    if (!file) return null;
    if (type === 'jpg') await ensureJpeg(file.path);
    await access(file.path).catch(() => {
      throw httpError(410, 'FILE_MISSING', 'This file is no longer available on the server.');
    });
    if (!inline && type !== 'thumbnail') await this.recordShareAccess(token, type);
    return file;
  }

  async updateProgress(
    id: string,
    organizationId: string,
    progress: { percent: number; stage: Exclude<ProgressStage, 'not-started'>; message: string },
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
      { _id: id, organizationId, processingControl: { $ne: 'paused' } },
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
