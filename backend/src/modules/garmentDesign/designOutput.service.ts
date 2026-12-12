import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { env } from '../../config/env';
import type { ComponentKind } from './garmentDesign.constants';
import type { GarmentDesignDocument, GarmentDesignOutput } from './garmentDesign.model';
import { cutoutExtractionService } from './cutoutExtraction.service';
import { openAIImageService } from './openaiImage.service';
import { pdfExportService } from './pdfExport.service';
import type { PieceLayerSpec } from './psdExport.service';
import { psdExportService } from './psdExport.service';

type ProgressReporter = (
  percent: number,
  stage: 'analyzing' | 'generating' | 'extracting' | 'assembling-psd',
  message: string,
) => Promise<void>;

const noProgress: ProgressReporter = async () => undefined;

export function storagePath(filename: string): string {
  if (!filename || path.basename(filename) !== filename) {
    throw new Error('Stored file name is invalid.');
  }
  return path.resolve(env.uploadDir, filename);
}

/** The newest uploaded reference is the one a (re)generation follows. */
export async function latestSource(design: GarmentDesignDocument) {
  const asset = design.assets[design.assets.length - 1];
  if (!asset) throw new Error('No reference image is attached to this design.');
  const sourcePath = storagePath(asset.storageName);
  await access(sourcePath);
  return { asset, path: sourcePath };
}

interface ComponentRecord {
  label: string;
  kind: ComponentKind;
  reviewRequired: boolean;
  box: { left: number; top: number; width: number; height: number };
  areaRatio: number;
  confidence?: number;
  labelSource: 'ai' | 'auto' | 'reviewer';
}

export class DesignOutputService {
  /** Full pipeline used by the worker: mockup → OpenAI cutout sheet → layered PSD + print PDF. */
  async generate(design: GarmentDesignDocument, report: ProgressReporter = noProgress) {
    const source = await latestSource(design);
    await report(15, 'generating', 'Converting the mockup into a cutout sheet with OpenAI.');
    const generated = await openAIImageService.createCuttingSheet(
      {
        title: design.title,
        garmentType: design.garmentType ?? 'jersey',
        orderReference: design.orderReference,
        prompt: design.prompt,
        createdBy: design.createdBy,
      },
      {
        path: source.path,
        originalName: source.asset.originalName,
        mimeType: source.asset.mimeType,
      },
    );
    await mkdir(env.uploadDir, { recursive: true });
    const previewFilename = `${randomUUID()}-cutting-sheet.png`;
    await writeFile(storagePath(previewFilename), generated.imageBuffer);

    return this.assemble(design, {
      sheetPng: generated.imageBuffer,
      previewFilename,
      model: generated.model,
      reason: design.versions.length ? 'regenerated' : 'initial',
      sourcePath: source.path,
      report,
      requestId: generated.requestId,
    });
  }

  /** Rebuilds the PSD/PDF from the current sheet with the reviewer's piece names. No AI call. */
  async rebuild(design: GarmentDesignDocument) {
    if (!design.output) throw new Error('This design has no generated sheet to rebuild.');
    const source = await latestSource(design);
    const sheetPng = await readFile(storagePath(design.output.previewFilename));
    return this.assemble(design, {
      sheetPng,
      previewFilename: design.output.previewFilename,
      thumbnailFilename: design.output.thumbnailFilename ?? undefined,
      model: design.output.model,
      reason: 'rebuilt',
      sourcePath: source.path,
      report: noProgress,
      reuseComponents: true,
    });
  }

  private async assemble(
    design: GarmentDesignDocument,
    options: {
      sheetPng: Buffer;
      previewFilename: string;
      thumbnailFilename?: string;
      model: string;
      reason: 'initial' | 'regenerated' | 'rebuilt';
      sourcePath: string;
      report: ProgressReporter;
      reuseComponents?: boolean;
      requestId?: string | null;
    },
  ) {
    const { report } = options;
    await report(62, 'extracting', 'Cutting the sheet into separate pattern pieces.');
    const extraction = await cutoutExtractionService.extract(options.sheetPng);
    const boxes = extraction.pieces.map((piece) => piece.box);

    let components: ComponentRecord[];
    if (options.reuseComponents) {
      const existing = design.components;
      components = extraction.pieces.map((piece, i) => ({
        label: existing[i]?.label ?? `Piece ${String(i + 1).padStart(2, '0')}`,
        kind: (existing[i]?.kind as ComponentKind | undefined) ?? 'other',
        reviewRequired: existing[i]?.reviewRequired ?? true,
        box: piece.box,
        areaRatio: piece.areaRatio,
        confidence: existing[i]?.confidence ?? undefined,
        labelSource: (existing[i]?.labelSource as ComponentRecord['labelSource']) ?? 'auto',
      }));
    } else {
      await report(70, 'extracting', `Found ${boxes.length} pieces. Naming each piece.`);
      const labels = await openAIImageService.labelPieces(options.sheetPng, boxes);
      components = extraction.pieces.map((piece, i) => ({
        label: labels[i]?.label ?? `Piece ${String(i + 1).padStart(2, '0')}`,
        kind: labels[i]?.kind ?? 'other',
        // AI-proposed pieces stay flagged until a reviewer confirms them.
        reviewRequired: true,
        box: piece.box,
        areaRatio: piece.areaRatio,
        confidence: labels[i]?.confidence,
        labelSource: labels[i] ? 'ai' : 'auto',
      }));
    }

    await report(82, 'assembling-psd', 'Building the layered Photoshop file and print PDF.');
    const version = design.versions.length + 1;
    const generatedAt = new Date();
    const specs: PieceLayerSpec[] = components.map(({ label, kind, reviewRequired }) => ({
      label,
      kind,
      reviewRequired,
    }));
    const [psd, pdf] = await Promise.all([
      psdExportService.build({
        title: design.title,
        version,
        dpi: env.printDpi,
        extraction,
        pieces: specs,
        originalImagePath: options.sourcePath,
      }),
      pdfExportService.build({
        title: design.title,
        garmentType: design.garmentType ?? 'jersey',
        orderReference: design.orderReference,
        prompt: design.prompt,
        version,
        generatedAt,
        extraction,
        pieces: specs,
        sheetPng: options.sheetPng,
        originalImagePath: options.sourcePath,
      }),
    ]);

    const psdFilename = `${randomUUID()}-v${version}.psd`;
    const pdfFilename = `${randomUUID()}-v${version}.pdf`;
    let thumbnailFilename = options.thumbnailFilename;
    const writes = [
      writeFile(storagePath(psdFilename), psd),
      writeFile(storagePath(pdfFilename), pdf),
    ];
    if (!thumbnailFilename) {
      thumbnailFilename = `${randomUUID()}-thumb.webp`;
      writes.push(
        sharp(options.sheetPng)
          .resize({ width: 480, withoutEnlargement: true })
          .webp({ quality: 80 })
          .toFile(storagePath(thumbnailFilename))
          .then(() => undefined),
      );
    }
    await Promise.all(writes);

    const output: GarmentDesignOutput = {
      version,
      previewFilename: options.previewFilename,
      psdFilename,
      pdfFilename,
      thumbnailFilename,
      width: extraction.width,
      height: extraction.height,
      dpi: env.printDpi,
      pieceCount: extraction.pieces.length,
      layeredPieces: extraction.layered,
      model: options.model,
      prompt: design.prompt,
      reason: options.reason,
      generatedAt,
    };
    design.output = output as never;
    design.versions.push(output as never);
    design.set('components', components);
    return {
      output,
      layered: extraction.layered,
      extractionNote: extraction.reason,
      pieceCount: extraction.pieces.length,
      requestId: options.requestId,
    };
  }
}

export const designOutputService = new DesignOutputService();
