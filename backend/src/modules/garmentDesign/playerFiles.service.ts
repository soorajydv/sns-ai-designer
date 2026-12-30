import { randomUUID } from 'node:crypto';
import { access, mkdir, unlink, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import yazl from 'yazl';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { activityService, systemActor, userActor } from './activity.service';
import { designOutputService, latestSource, storagePath } from './designOutput.service';
import { findSize } from './flatPattern';
import type { Scope } from './garmentDesign.helpers';
import { httpError, safeFileStem } from './garmentDesign.helpers';
import type { GarmentDesignDocument } from './garmentDesign.model';
import { GarmentDesign } from './garmentDesign.model';
import { garmentDesignService } from './garmentDesign.service';
import { mockupCutoutService } from './mockupCutout.service';
import { psdExportService } from './psdExport.service';
import { loadSizeChart } from './sizeChart';

export const PLAYER_FORMATS = ['png', 'psd'] as const;
export type PlayerFormat = (typeof PLAYER_FORMATS)[number];

export const playersInput = z.object({
  players: z
    .array(
      z
        .object({
          name: z.string().trim().max(40).default(''),
          number: z.string().trim().max(6).default(''),
          size: z.string().trim().min(1).max(12),
          quantity: z.coerce.number().int().min(1).max(500).default(1),
        })
        .refine((p) => p.name || p.number, { message: 'Each player needs a name or a number.' }),
    )
    .max(100),
});
export const playerRunInput = z.object({
  formats: z.array(z.enum(PLAYER_FORMATS)).min(1).max(2),
});

const ref = (design: GarmentDesignDocument) => ({
  id: design.id as string,
  organizationId: design.organizationId,
  customerId: design.customerId,
  title: design.title,
});

/** Like safeFileStem, but keeps letters of every script so Nepali names stay readable. */
const fileWord = (value: string) =>
  value.replace(/[^\p{L}\p{M}\p{N}-]+/gu, '-').replace(/^-+|-+$/g, '') || 'player';

interface PlayerFile {
  index: number;
  label: string;
  stem: string;
  png?: string;
  psd?: string;
  error?: string;
}

export class PlayerFilesService {
  private async require(scope: Scope, id: string) {
    const design = await garmentDesignService.get(scope, id);
    if (!design) throw httpError(404, 'DESIGN_NOT_FOUND', 'Design not found.');
    return design;
  }

  private async isRunning(design: GarmentDesignDocument) {
    const run = design.playerRun;
    if (!run || !['queued', 'running'].includes(run.status)) return false;
    const { garmentDesignQueue } = await import('../../queues/garmentDesign.queue');
    const job = run.jobId ? await garmentDesignQueue.getJob(run.jobId) : null;
    return Boolean(job && ['waiting', 'active', 'delayed'].includes(await job.getState()));
  }

  async savePlayers(scope: Scope, id: string, input: z.infer<typeof playersInput>) {
    const design = await this.require(scope, id);
    if (await this.isRunning(design))
      throw httpError(409, 'PLAYERS_BUSY', 'Wait for the player files to finish, or stop them.');
    const chart = await loadSizeChart(design.organizationId);
    const unknown = [
      ...new Set(input.players.filter((p) => !findSize(chart, p.size)).map((p) => p.size)),
    ];
    if (unknown.length)
      throw httpError(
        400,
        'UNKNOWN_SIZE',
        `Not in the size chart: ${unknown.join(', ')}. Available sizes: ${chart.sizes.map((s) => s.label).join(', ')}.`,
      );
    design.set('players', input.players);
    await design.save();
    return design;
  }

  async start(scope: Scope, id: string, formats: PlayerFormat[]) {
    const design = await this.require(scope, id);
    garmentDesignService.assertIdle(design);
    if (!design.analysis || !design.output)
      throw httpError(409, 'OUTPUT_NOT_READY', 'Generate the cutouts before making player files.');
    if (!design.players.length)
      throw httpError(409, 'NO_PLAYERS', 'Add at least one player first.');
    if (await this.isRunning(design))
      throw httpError(409, 'PLAYERS_BUSY', 'Player files are already being made.');
    const runId = randomUUID();
    const jobId = `${design.id}-players-${Date.now()}`;
    const previous = this.storedFiles(design);
    design.set('playerRun', {
      id: runId,
      jobId,
      status: 'queued',
      formats,
      version: design.output.version,
      done: 0,
      total: design.players.length,
      message: 'Waiting for the worker.',
      startedAt: new Date(),
      files: [],
    });
    await design.save();
    const { enqueueGarmentDesign } = await import('../../queues/garmentDesign.queue');
    try {
      await enqueueGarmentDesign(
        {
          designId: design.id,
          organizationId: design.organizationId,
          requestedBy: scope.userId,
          kind: 'players',
          runId,
        },
        jobId,
      );
    } catch (error) {
      await this.update(design.id, runId, {
        status: 'failed',
        message: 'Could not add the player files to the queue.',
      });
      throw error;
    }
    // A new set replaces the old one, which can be several gigabytes for a large team.
    await Promise.all(previous.map((name) => unlink(storagePath(name)).catch(() => undefined)));
    await activityService.record(
      ref(design),
      'players.requested',
      userActor(scope),
      `Requested files for ${design.players.length} player(s).`,
      { formats },
    );
    return design;
  }

  async stop(scope: Scope, id: string) {
    const design = await this.require(scope, id);
    if (design.playerRun && ['queued', 'running'].includes(design.playerRun.status))
      await this.update(design.id, design.playerRun.id, {
        status: 'cancelled',
        message: 'Stopped. Files made so far can be downloaded.',
      });
    return this.require(scope, id);
  }

  private storedFiles(design: GarmentDesignDocument): string[] {
    return (design.playerRun?.files ?? [])
      .flatMap((file) => [file.png, file.psd])
      .filter((name): name is string => Boolean(name));
  }

  /** Touches only this run, so parallel edits to the design are never overwritten. */
  private update(designId: string, runId: string, fields: Record<string, unknown>) {
    return GarmentDesign.updateOne(
      { _id: designId, 'playerRun.id': runId },
      {
        $set: Object.fromEntries(
          Object.entries(fields).map(([key, value]) => [`playerRun.${key}`, value]),
        ),
      },
    );
  }

  /** Worker entry point: the mockup is read once, then each player is laid out and saved. */
  async run(designId: string, runId: string) {
    const design = await GarmentDesign.findOne({ _id: designId, 'playerRun.id': runId });
    if (!design?.playerRun || design.playerRun.status !== 'queued') return;
    try {
      const formats = design.playerRun.formats as PlayerFormat[];
      await this.update(designId, runId, { status: 'running', message: 'Reading the artwork.' });
      await mkdir(env.uploadDir, { recursive: true });
      const source = await latestSource(design);
      const chart = await loadSizeChart(design.organizationId);
      const prepared = await mockupCutoutService.prepare(
        source.path,
        design.analysis as never,
        designOutputService.logoFiles(design),
      );
      const stems = new Map<string, number>();
      // Players of one size share their pieces, so they are made together.
      const order = design.players
        .map((player, index) => ({ player, index }))
        .sort((a, b) => a.player.size.localeCompare(b.player.size) || a.index - b.index);
      let done = 0;
      let failed = 0;
      for (const { player, index } of order) {
        const current = await GarmentDesign.findById(designId).select(
          'playerRun.id playerRun.status',
        );
        if (current?.playerRun?.id !== runId || current.playerRun.status !== 'running') {
          logger.info(`Player files for design ${designId} stopped after ${done}.`);
          return;
        }
        const label = [player.name, player.number && `#${player.number}`].filter(Boolean).join(' ');
        await this.update(designId, runId, {
          message: `Making ${label}, size ${player.size} (${done + 1} of ${order.length}).`,
        });
        const base = [
          design.orderReference,
          player.name,
          player.number,
          player.size,
          player.quantity > 1 ? `x${player.quantity}` : '',
        ]
          .filter((part): part is string => Boolean(part))
          .map(fileWord)
          .join('_');
        const repeat = (stems.get(base) ?? 0) + 1;
        stems.set(base, repeat);
        const file: PlayerFile = {
          index,
          label: `${label} · ${player.size}`,
          stem: repeat > 1 ? `${base}_${repeat}` : base,
        };
        try {
          const cutout = await mockupCutoutService.compose(prepared, chart, {
            size: player.size,
            playerName: player.name || undefined,
            playerNumber: player.number || undefined,
            forPlayer: true,
            heading: `${label}${player.quantity > 1 ? ` x${player.quantity}` : ''}`,
          });
          if (formats.includes('png')) {
            const name = `${randomUUID()}-player.png`;
            await writeFile(storagePath(name), cutout.sheetPng);
            file.png = name;
          }
          if (formats.includes('psd')) {
            const name = `${randomUUID()}-player.psd`;
            const psd = await psdExportService.build({
              title: `${design.title} ${label}`,
              version: design.playerRun.version,
              dpi: env.printDpi,
              extraction: cutout.extraction,
              pieces: cutout.pieces.map((piece) => {
                const checked = design.components.find((c) => c.kind === piece.kind);
                return {
                  label: checked?.label ?? piece.label,
                  kind: piece.kind,
                  reviewRequired: checked?.reviewRequired ?? true,
                };
              }),
              originalImagePath: source.path,
              artwork: {
                layers: cutout.pieces.map((piece) => piece.layers),
                cutLines: cutout.cutLines,
              },
            });
            await writeFile(storagePath(name), psd);
            file.psd = name;
          }
        } catch (error) {
          failed += 1;
          file.error = error instanceof Error ? error.message.slice(0, 200) : 'Unknown error.';
          logger.error(`Player ${index + 1} of design ${designId} failed: ${file.error}`);
        }
        done += 1;
        const saved = await GarmentDesign.updateOne(
          { _id: designId, 'playerRun.id': runId },
          { $push: { 'playerRun.files': file }, $set: { 'playerRun.done': done } },
        );
        if (!saved.matchedCount)
          for (const name of [file.png, file.psd])
            if (name) await unlink(storagePath(name)).catch(() => undefined);
      }
      const message = failed
        ? `${done - failed} of ${done} players are ready; ${failed} failed.`
        : `All ${done} player files are ready.`;
      await GarmentDesign.updateOne(
        { _id: designId, 'playerRun.id': runId, 'playerRun.status': 'running' },
        {
          $set: {
            'playerRun.status': failed === done ? 'failed' : 'done',
            'playerRun.message': message,
          },
        },
      );
      await activityService.record(ref(design), 'players.generated', systemActor, message, {
        failed,
      });
    } catch (error) {
      await this.update(designId, runId, {
        status: 'failed',
        message: error instanceof Error ? error.message.slice(0, 300) : 'Unknown error.',
      });
      throw error;
    }
  }

  async file(scope: Scope, id: string, index: number, format: PlayerFormat) {
    const design = await this.require(scope, id);
    const entry = design.playerRun?.files.find((file) => file.index === index);
    const name = entry?.[format];
    if (!entry || !name) throw httpError(404, 'FILE_NOT_FOUND', 'This player file is not ready.');
    const path = storagePath(name);
    await access(path).catch(() => {
      throw httpError(410, 'FILE_MISSING', 'This file is no longer available on the server.');
    });
    await activityService.record(
      ref(design),
      'file.downloaded',
      userActor(scope),
      `Downloaded ${entry.stem}.${format}.`,
    );
    return {
      path,
      downloadName: `${entry.stem}.${format}`,
      mimeType: format === 'psd' ? 'image/vnd.adobe.photoshop' : 'image/png',
    };
  }

  /** Streams every finished player file as one ZIP, without building it in memory. */
  async zip(scope: Scope, id: string, format?: PlayerFormat) {
    const design = await this.require(scope, id);
    const archive = new yazl.ZipFile();
    let count = 0;
    for (const file of design.playerRun?.files ?? []) {
      for (const type of PLAYER_FORMATS) {
        const name = file[type];
        if (!name || (format && format !== type)) continue;
        const path = storagePath(name);
        const exists = await access(path).then(
          () => true,
          () => false,
        );
        if (!exists) continue;
        archive.addFile(path, `${type.toUpperCase()}/${file.stem}.${type}`, { compress: false });
        count += 1;
      }
    }
    if (!count) throw httpError(404, 'FILE_NOT_FOUND', 'No player files are ready yet.');
    archive.end();
    await activityService.record(
      ref(design),
      'file.downloaded',
      userActor(scope),
      `Downloaded ${count} player file(s) as a ZIP.`,
    );
    return { archive, downloadName: `${safeFileStem(design.title)}-players.zip` };
  }
}

export const playerFilesService = new PlayerFilesService();
