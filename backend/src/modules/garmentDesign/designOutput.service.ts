import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { drawThingsImageService } from './drawThingsImage.service';
import { ollamaVisionService } from './ollamaVision.service';
import type { ComponentKind } from './garmentDesign.constants';
import type { GarmentDesignDocument, GarmentDesignOutput } from './garmentDesign.model';
import type { ExtractionResult } from './cutoutExtraction.service';
import { cutoutExtractionService } from './cutoutExtraction.service';
import { geminiImageService } from './geminiImage.service';
import type { LogoFile, MockupAnalysis, MockupCutoutResult } from './mockupCutout.service';
import { mockupCutoutService, prepareMarks } from './mockupCutout.service';
import { mockupVisionService } from './mockupVision.service';
import { pdfExportService } from './pdfExport.service';
import type { PieceLayerSpec } from './psdExport.service';
import { psdExportService } from './psdExport.service';
import { loadSizeChart } from './sizeChart';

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

/** The JPG is made from the PNG sheet the first time someone downloads it. */
export async function ensureJpeg(jpegPath: string): Promise<void> {
  const exists = await access(jpegPath).then(
    () => true,
    () => false,
  );
  if (exists) return;
  const pngPath = jpegPath.replace(/\.jpg$/, '');
  if (
    !(await access(pngPath).then(
      () => true,
      () => false,
    ))
  )
    return;
  const temporary = `${jpegPath}.${randomUUID()}.tmp`;
  await sharp(pngPath, { limitInputPixels: false })
    .flatten({ background: '#ffffff' })
    .withMetadata()
    .jpeg({ quality: 95, chromaSubsampling: '4:4:4' })
    .toFile(temporary);
  await rename(temporary, jpegPath);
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
  /** Full pipeline used by the worker: mockup → generated cutout sheet → layered PSD + print PDF. */
  async generate(design: GarmentDesignDocument, report: ProgressReporter = noProgress) {
    const startedAt = Date.now();
    const source = await latestSource(design);
    if (env.imageProvider === 'mockup') return this.generateFromMockup(design, source.path, report);
    await report(15, 'generating', 'Reading the mockup and generating a new cutting sheet.');
    const brief = {
      title: design.title,
      garmentType: design.garmentType ?? 'jersey',
      orderReference: design.orderReference,
      prompt: design.prompt,
      createdBy: design.createdBy,
    };
    const imageSource = {
      path: source.path,
      originalName: source.asset.originalName,
      mimeType: source.asset.mimeType,
    };
    logger.info(
      `Design ${design.id} pipeline: image provider is ${env.imageProvider === 'gemini' ? 'gemini' : 'local Ollama vision + Draw Things text-to-image'}.`,
    );
    design.set('analysis', undefined);
    let generated;
    if (env.imageProvider === 'gemini') {
      generated = await geminiImageService.createCuttingSheet(brief, imageSource);
    } else {
      logger.info(
        `Design ${design.id} pipeline: describing uploaded mockup with ${env.ollamaVisionModel}.`,
      );
      const referenceDescription = await ollamaVisionService.describeReference(imageSource);
      logger.info(
        `Design ${design.id} pipeline: mockup description ready; generating a new image from text with Draw Things.`,
      );
      generated = await drawThingsImageService.createCuttingSheet(brief, referenceDescription);
    }
    logger.info(
      `Design ${design.id} pipeline: cutting sheet received (${generated.imageBuffer.length} bytes, request ${generated.requestId ?? 'unknown'}).`,
    );
    await report(25, 'generating', 'Cutting sheet received. Preparing it for extraction.');
    await mkdir(env.uploadDir, { recursive: true });
    const previewFilename = `${randomUUID()}-cutting-sheet.png`;
    await writeFile(storagePath(previewFilename), generated.imageBuffer);

    const result = await this.assemble(design, {
      sheetPng: generated.imageBuffer,
      previewFilename,
      model: generated.model,
      reason: design.versions.length ? 'regenerated' : 'initial',
      sourcePath: source.path,
      report,
      requestId: generated.requestId,
    });
    logger.info(
      `Design ${design.id} pipeline: generation and assembly finished in ${Date.now() - startedAt}ms.`,
    );
    return result;
  }

  /** Default pipeline: local AI reads the mockup and brief, then the real artwork is cut out. */
  private async generateFromMockup(
    design: GarmentDesignDocument,
    sourcePath: string,
    report: ProgressReporter,
  ) {
    await report(12, 'analyzing', 'AI is finding the logos, names and numbers on the mockup.');
    const sourceId = String(design.assets[design.assets.length - 1].id);
    const previous = design.analysis as MockupAnalysis | undefined;
    // Boxes corrected by a person are worth more than a fresh AI guess on the same mockup.
    const keep = previous?.reviewed && previous.sourceId === sourceId;
    const found = keep ? previous.marks : await mockupVisionService.locateMarks(sourcePath);
    await report(35, 'analyzing', 'AI is reading your instructions.');
    const instructions = await mockupVisionService.readBrief(design.prompt);
    const analysis: MockupAnalysis = { marks: found, instructions, sourceId, reviewed: keep };
    const logo = design.logos[design.logos.length - 1];
    if (!keep) {
      analysis.marks = prepareMarks(analysis).map((mark) => ({ ...mark, id: randomUUID() }));
      // An uploaded logo goes straight onto a "your logo" placeholder.
      const spot = analysis.marks.find((mark) => /(your|team|club)\W*logo/i.test(mark.text));
      if (logo && spot) Object.assign(spot, { action: 'replace', logoId: String(logo.id) });
    }
    await report(48, 'generating', 'Laying the artwork on flat pattern pieces.');
    const cutout = await this.cut(design, sourcePath, analysis);
    if (logo && !analysis.marks.some((mark) => mark.logoId))
      cutout.notes.push('Your uploaded logo is not placed yet. Open "Fix logos & text" to add it.');
    return this.assembleMockup(design, cutout, {
      sourcePath,
      report,
      reason: design.versions.length ? 'regenerated' : 'initial',
    });
  }

  logoFiles(design: GarmentDesignDocument): LogoFile[] {
    return design.logos.map((logo) => ({
      id: String(logo.id),
      name: logo.name,
      path: storagePath(logo.storageName),
    }));
  }

  /** Builds the pieces and stores the tightened boxes, so the correction screen matches them. */
  private async cut(design: GarmentDesignDocument, sourcePath: string, analysis: MockupAnalysis) {
    const prepared = await mockupCutoutService.prepare(
      sourcePath,
      analysis,
      this.logoFiles(design),
    );
    const chart = await loadSizeChart(design.organizationId);
    const cutout = await mockupCutoutService.compose(prepared, chart);
    design.set('analysis', { ...analysis, marks: prepared.marks });
    design.markModified('analysis');
    return cutout;
  }

  private async assembleMockup(
    design: GarmentDesignDocument,
    cutout: MockupCutoutResult,
    options: {
      sourcePath: string;
      report: ProgressReporter;
      reason: 'initial' | 'regenerated' | 'rebuilt';
    },
  ) {
    await mkdir(env.uploadDir, { recursive: true });
    const previewFilename = `${randomUUID()}-cutting-sheet.png`;
    await writeFile(storagePath(previewFilename), cutout.sheetPng);
    return this.assemble(design, {
      sheetPng: cutout.sheetPng,
      previewFilename,
      model: `local:${env.ollamaVisionModel}`,
      reason: options.reason,
      sourcePath: options.sourcePath,
      report: options.report,
      reuseComponents: options.reason === 'rebuilt',
      cutout,
    });
  }

  /** Rebuilds the PSD/PDF from the current sheet with the reviewer's piece names. No AI call. */
  async rebuild(design: GarmentDesignDocument, report: ProgressReporter = noProgress) {
    if (!design.output) throw new Error('This design has no generated sheet to rebuild.');
    const source = await latestSource(design);
    if (design.analysis) {
      await report(30, 'generating', 'Applying your corrections to the pattern pieces.');
      const cutout = await this.cut(design, source.path, design.analysis as MockupAnalysis);
      return this.assembleMockup(design, cutout, {
        sourcePath: source.path,
        report,
        reason: 'rebuilt',
      });
    }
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
      cutout?: MockupCutoutResult;
    },
  ) {
    const { cutout } = options;
    const { report } = options;
    await report(62, 'extracting', 'Cutting the sheet into separate pattern pieces.');
    const extractionStartedAt = Date.now();
    const extraction: ExtractionResult =
      cutout?.extraction ?? (await cutoutExtractionService.extract(options.sheetPng));
    const boxes = extraction.pieces.map((piece) => piece.box);
    logger.info(
      `Design ${design.id} pipeline: extracted ${boxes.length} piece(s)${extraction.layered ? '' : `; using single-layer fallback${extraction.reason ? ` (${extraction.reason})` : ''}`} in ${Date.now() - extractionStartedAt}ms.`,
    );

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
    } else if (cutout) {
      components = extraction.pieces.map((piece, i) => ({
        label: cutout.pieces[i].label,
        kind: cutout.pieces[i].kind,
        reviewRequired: true,
        box: piece.box,
        areaRatio: piece.areaRatio,
        labelSource: 'auto',
      }));
    } else {
      await report(70, 'extracting', `Found ${boxes.length} pieces. Naming each piece.`);
      logger.info(`Design ${design.id} pipeline: requesting labels for ${boxes.length} piece(s).`);
      const labels =
        env.imageProvider === 'gemini'
          ? await geminiImageService.labelPieces(options.sheetPng, boxes)
          : boxes.map(() => undefined);
      if (env.imageProvider !== 'gemini') {
        logger.info(`Design ${design.id} pipeline: using generic labels for local generation.`);
      }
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
    const exportStartedAt = Date.now();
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
        artwork: cutout && {
          layers: cutout.pieces.map((piece) => piece.layers),
          cutLines: cutout.cutLines,
        },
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
        sharp(options.sheetPng, { limitInputPixels: false })
          .resize({ width: 480, withoutEnlargement: true })
          .webp({ quality: 80 })
          .toFile(storagePath(thumbnailFilename))
          .then(() => undefined),
      );
    }
    await Promise.all(writes);
    await report(98, 'assembling-psd', 'Finalizing generated files.');
    logger.info(
      `Design ${design.id} pipeline: PSD/PDF and preview files written in ${Date.now() - exportStartedAt}ms (${psd.length} byte PSD, ${pdf.length} byte PDF).`,
    );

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
      notes: cutout?.notes,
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
