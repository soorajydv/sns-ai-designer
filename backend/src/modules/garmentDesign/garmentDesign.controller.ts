import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Metadata } from 'sharp';
import sharp from 'sharp';
import { env } from '../../config/env';
import { activityService } from './activity.service';
import { designAssetsService, marksInput } from './designAssets.service';
import { garmentDesignService } from './garmentDesign.service';
import type { PlayerFormat } from './playerFiles.service';
import {
  PLAYER_FORMATS,
  playerFilesService,
  playerRunInput,
  playersInput,
} from './playerFiles.service';
import { loadSizeChart, resetSizeChart, saveSizeChart, sizeChartInput } from './sizeChart';
import { getRouteParam, getScope, httpError, isReviewer, toCsv } from './garmentDesign.helpers';
import {
  activityListQuerySchema,
  componentUpdateSchema,
  createDesignSchema,
  createShareSchema,
  designListQuerySchema,
  fileQuerySchema,
  regenerateSchema,
  reviewSchema,
  updateDesignSchema,
} from './garmentDesign.validation';

const handle =
  (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };

const notFound = (res: Response) =>
  res.status(404).json({ error: { code: 'DESIGN_NOT_FOUND', message: 'Design not found.' } });

function sendFile(
  res: Response,
  file: { path: string; downloadName: string; mimeType: string },
  inline: boolean,
  next: NextFunction,
) {
  res.setHeader('Cache-Control', 'private, max-age=300');
  if (inline) {
    // The API's default CSP stops the browser's built-in PDF viewer from rendering.
    if (file.mimeType === 'application/pdf') res.removeHeader('Content-Security-Policy');
    res.type(file.mimeType);
    return res.sendFile(file.path, (error) => error && next(error));
  }
  return res.download(file.path, file.downloadName, (error) => error && next(error));
}

function sendCsv(res: Response, filename: string, csv: string) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(`﻿${csv}`);
}

export const createDesign = handle(async (req, res) => {
  const input = createDesignSchema.parse(req.body);
  res.status(201).json({ data: await garmentDesignService.create(getScope(req), input) });
});

export const listDesigns = handle(async (req, res) => {
  const query = designListQuerySchema.parse(req.query);
  res.json({ data: await garmentDesignService.list(getScope(req), query) });
});

export const exportDesigns = handle(async (req, res) => {
  const query = designListQuerySchema.parse(req.query);
  const rows = await garmentDesignService.exportRows(getScope(req), query);
  const csv = toCsv(
    [
      'ID',
      'Title',
      'Garment type',
      'Order reference',
      'Status',
      'Latest version',
      'Pieces',
      'Customer',
      'Created by',
      'Created at',
      'Updated at',
      'Brief',
    ],
    rows.map((d) => [
      d._id,
      d.title,
      d.garmentType,
      d.orderReference,
      d.status,
      d.output?.version,
      d.output?.pieceCount,
      d.customerId,
      d.createdBy,
      d.createdAt,
      d.updatedAt,
      d.prompt,
    ]),
  );
  sendCsv(res, `designs-${new Date().toISOString().slice(0, 10)}.csv`, csv);
});

export const getDesign = handle(async (req, res) => {
  const design = await garmentDesignService.get(getScope(req), getRouteParam(req, 'id'));
  return design ? res.json({ data: design }) : notFound(res);
});

export const updateDesign = handle(async (req, res) => {
  const input = updateDesignSchema.parse(req.body);
  res.json({
    data: await garmentDesignService.update(getScope(req), getRouteParam(req, 'id'), input),
  });
});

export const downloadOutput: RequestHandler = (req, res, next) => {
  (async () => {
    const { type, version, inline } = fileQuerySchema.parse({
      ...req.query,
      type: req.params.type,
    });
    const file = await garmentDesignService.getOutputFile(
      getScope(req),
      getRouteParam(req, 'id'),
      type,
      {
        version,
        inline,
      },
    );
    if (!file) {
      return res.status(404).json({
        error: { code: 'OUTPUT_NOT_READY', message: 'The requested file is not ready.' },
      });
    }
    return sendFile(res, file, inline || type === 'thumbnail', next);
  })().catch(next);
};

/** Validates the upload really is an image and stores a thumbnail beside it. */
export const uploadImage = handle(async (req, res) => {
  if (!req.file) {
    return res
      .status(400)
      .json({ error: { code: 'IMAGE_REQUIRED', message: 'Choose an image to upload.' } });
  }
  const file = req.file;
  let metadata: Metadata;
  try {
    metadata = await sharp(file.path).metadata();
    if (!metadata.width || !metadata.height) throw new Error('No dimensions');
    if (metadata.width < 256 || metadata.height < 256) {
      throw httpError(400, 'IMAGE_TOO_SMALL', 'Upload an image at least 256 × 256 pixels.');
    }
  } catch (error) {
    await unlink(file.path).catch(() => undefined);
    if ((error as { code?: string }).code === 'IMAGE_TOO_SMALL') throw error;
    throw httpError(400, 'INVALID_IMAGE', 'The file could not be read as an image.');
  }
  const thumbnailName = `${randomUUID()}-source-thumb.webp`;
  await sharp(file.path)
    .rotate()
    .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toFile(path.resolve(env.uploadDir, thumbnailName));

  const design = await garmentDesignService.addAsset(getScope(req), getRouteParam(req, 'id'), {
    originalName: file.originalname,
    storageName: file.filename,
    thumbnailName,
    mimeType: file.mimetype,
    size: file.size,
    width: metadata.width,
    height: metadata.height,
  });
  if (!design) {
    await unlink(file.path).catch(() => undefined);
    return notFound(res);
  }
  return res.status(201).json({ data: design });
});

// ---- Size chart, logos, box corrections and player files ----

export const getSizeChart = handle(async (req, res) => {
  res.json({ data: await loadSizeChart(getScope(req).organizationId) });
});

export const updateSizeChart = handle(async (req, res) => {
  res.json({ data: await saveSizeChart(getScope(req), sizeChartInput.parse(req.body)) });
});

export const deleteSizeChart = handle(async (req, res) => {
  res.json({ data: await resetSizeChart(getScope(req)) });
});

export const uploadLogo = handle(async (req, res) => {
  if (!req.file) throw httpError(400, 'IMAGE_REQUIRED', 'Choose a logo to upload.');
  try {
    const design = await designAssetsService.addLogo(
      getScope(req),
      getRouteParam(req, 'id'),
      req.file,
      req.body?.removeBackground === 'true',
    );
    res.status(201).json({ data: design });
  } finally {
    // Only the converted PNG is kept.
    await unlink(req.file.path).catch(() => undefined);
  }
});

export const getLogo: RequestHandler = (req, res, next) => {
  designAssetsService
    .logoPath(getScope(req), getRouteParam(req, 'id'), getRouteParam(req, 'logoId'))
    .then((path) =>
      sendFile(res, { path, downloadName: 'logo.png', mimeType: 'image/png' }, true, next),
    )
    .catch(next);
};

export const deleteLogo = handle(async (req, res) => {
  const design = await designAssetsService.removeLogo(
    getScope(req),
    getRouteParam(req, 'id'),
    getRouteParam(req, 'logoId'),
  );
  res.json({ data: design });
});

export const getMarks = handle(async (req, res) => {
  res.json({
    data: await designAssetsService.getMarks(getScope(req), getRouteParam(req, 'id')),
  });
});

export const updateMarks = handle(async (req, res) => {
  const input = marksInput.parse(req.body);
  res.status(202).json({
    data: await designAssetsService.saveMarks(getScope(req), getRouteParam(req, 'id'), input),
  });
});

export const updatePlayers = handle(async (req, res) => {
  const input = playersInput.parse(req.body);
  res.json({
    data: await playerFilesService.savePlayers(getScope(req), getRouteParam(req, 'id'), input),
  });
});

export const startPlayerFiles = handle(async (req, res) => {
  const { formats } = playerRunInput.parse(req.body);
  res.status(202).json({
    data: await playerFilesService.start(getScope(req), getRouteParam(req, 'id'), formats),
  });
});

export const stopPlayerFiles = handle(async (req, res) => {
  res.json({ data: await playerFilesService.stop(getScope(req), getRouteParam(req, 'id')) });
});

const playerFormat = (value: unknown): PlayerFormat | undefined =>
  PLAYER_FORMATS.find((format) => format === value);

export const downloadPlayerZip: RequestHandler = (req, res, next) => {
  playerFilesService
    .zip(getScope(req), getRouteParam(req, 'id'), playerFormat(req.query.format))
    .then(({ archive, downloadName }) => {
      res.attachment(downloadName).type('application/zip');
      archive.on('error', next);
      archive.outputStream.pipe(res);
    })
    .catch(next);
};

export const downloadPlayerFile: RequestHandler = (req, res, next) => {
  (async () => {
    const format = playerFormat(req.params.format);
    const index = Number(req.params.index);
    if (!format || !Number.isInteger(index))
      throw httpError(400, 'INVALID_FILE', 'Unknown player file.');
    const file = await playerFilesService.file(
      getScope(req),
      getRouteParam(req, 'id'),
      index,
      format,
    );
    sendFile(res, file, false, next);
  })().catch(next);
};

export const startProcessing = handle(async (req, res) => {
  const design = await garmentDesignService.queueProcessing(
    getScope(req),
    getRouteParam(req, 'id'),
  );
  return design
    ? res.status(202).json({ data: design, message: 'Queued. The worker will report progress.' })
    : notFound(res);
});

export const regenerateDesign = handle(async (req, res) => {
  const input = regenerateSchema.parse(req.body ?? {});
  const design = await garmentDesignService.regenerate(
    getScope(req),
    getRouteParam(req, 'id'),
    input,
  );
  return design ? res.status(202).json({ data: design }) : notFound(res);
});

export const controlProcessing = handle(async (req, res) => {
  const action = req.params.action;
  if (action !== 'pause' && action !== 'resume' && action !== 'stop') {
    throw httpError(400, 'INVALID_JOB_ACTION', 'Unknown job action.');
  }
  const design = await garmentDesignService.controlProcessing(
    getScope(req),
    getRouteParam(req, 'id'),
    action,
  );
  return design ? res.json({ data: design }) : notFound(res);
});

export const reviewDesign = handle(async (req, res) => {
  const input = reviewSchema.parse(req.body);
  res.json({
    data: await garmentDesignService.review(getScope(req), getRouteParam(req, 'id'), input),
  });
});

export const updateComponents = handle(async (req, res) => {
  const scope = getScope(req);
  if (!isReviewer(scope.role)) {
    return res
      .status(403)
      .json({ error: { code: 'FORBIDDEN', message: 'Reviewer access required.' } });
  }
  const { components } = componentUpdateSchema.parse(req.body);
  const design = await garmentDesignService.updateComponents(
    scope,
    getRouteParam(req, 'id'),
    components,
  );
  return res.json({ data: design });
});

export const createShare = handle(async (req, res) => {
  const input = createShareSchema.parse(req.body ?? {});
  const { design, share, token } = await garmentDesignService.createShare(
    getScope(req),
    getRouteParam(req, 'id'),
    input,
  );
  res.status(201).json({ data: { design, share, token } });
});

export const revokeShare = handle(async (req, res) => {
  const design = await garmentDesignService.revokeShare(
    getScope(req),
    getRouteParam(req, 'id'),
    getRouteParam(req, 'shareId'),
  );
  res.json({ data: design });
});

export const listActivities = handle(async (req, res) => {
  const query = activityListQuerySchema.parse(req.query);
  res.json({ data: await activityService.list(getScope(req), query) });
});

export const listDesignActivities = handle(async (req, res) => {
  const query = activityListQuerySchema.parse({ ...req.query, designId: getRouteParam(req, 'id') });
  res.json({ data: await activityService.list(getScope(req), query) });
});

export const exportActivities = handle(async (req, res) => {
  const query = activityListQuerySchema.parse(req.query);
  const rows = await activityService.exportRows(getScope(req), query);
  const csv = toCsv(
    ['Time', 'Action', 'Design', 'Design ID', 'Actor type', 'Actor', 'Role', 'Message'],
    rows.map((a) => [
      a.createdAt,
      a.action,
      a.designTitle,
      a.designId,
      a.actorType,
      a.actorId,
      a.actorRole,
      a.message,
    ]),
  );
  sendCsv(res, `activity-${new Date().toISOString().slice(0, 10)}.csv`, csv);
});

// ---- Public share-link endpoints (no account; the token is the credential) ----

export const getSharedDesign = handle(async (req, res) => {
  const resolved = await garmentDesignService.recordShareAccess(getRouteParam(req, 'token'));
  if (!resolved) {
    return res.status(404).json({
      error: { code: 'SHARE_NOT_FOUND', message: 'This link has expired or been revoked.' },
    });
  }
  const { design, share } = resolved;
  const output = design.output!;
  return res.json({
    data: {
      title: design.title,
      garmentType: design.garmentType,
      orderReference: design.orderReference,
      prompt: design.prompt,
      status: design.status,
      review: design.review
        ? { decision: design.review.decision, note: design.review.note, at: design.review.at }
        : undefined,
      output: {
        version: output.version,
        width: output.width,
        height: output.height,
        dpi: output.dpi,
        pieceCount: output.pieceCount,
        layeredPieces: output.layeredPieces,
        generatedAt: output.generatedAt,
      },
      components: design.components.map((c) => ({
        label: c.label,
        kind: c.kind,
        reviewRequired: c.reviewRequired,
      })),
      share: { label: share.label, expiresAt: share.expiresAt, allowPsd: share.allowPsd },
    },
  });
});

export const downloadSharedFile: RequestHandler = (req, res, next) => {
  (async () => {
    const { type, inline } = fileQuerySchema.parse({ ...req.query, type: req.params.type });
    if (type === 'original') {
      return res.status(403).json({
        error: { code: 'NOT_SHARED', message: 'The original upload is not shared.' },
      });
    }
    const file = await garmentDesignService.getSharedFile(
      getRouteParam(req, 'token'),
      type,
      inline,
    );
    if (!file) {
      return res.status(404).json({
        error: { code: 'SHARE_NOT_FOUND', message: 'This link has expired or been revoked.' },
      });
    }
    return sendFile(res, file, inline || type === 'thumbnail', next);
  })().catch(next);
};
