import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import sharp from 'sharp';
import { z } from 'zod';
import { activityService, userActor } from './activity.service';
import { storagePath } from './designOutput.service';
import type { Scope } from './garmentDesign.helpers';
import { httpError } from './garmentDesign.helpers';
import type { GarmentDesignDocument } from './garmentDesign.model';
import { garmentDesignService } from './garmentDesign.service';
import type { MockupAnalysis } from './mockupCutout.service';
import { prepareMarks } from './mockupCutout.service';
import { MARK_ACTIONS, MARK_ROLES } from './mockupVision.service';

const MAX_LOGOS = 20;
const fraction = z.number().min(0).max(1);

export const marksInput = z.object({
  marks: z
    .array(
      z
        .object({
          id: z.string().max(60).optional(),
          text: z.string().trim().max(80).default(''),
          role: z.enum(MARK_ROLES),
          action: z.enum(MARK_ACTIONS),
          logoId: z.string().max(60).optional(),
          box: z.object({ x1: fraction, y1: fraction, x2: fraction, y2: fraction }),
        })
        .refine((m) => m.box.x2 - m.box.x1 > 0.003 && m.box.y2 - m.box.y1 > 0.003, {
          message: 'A box is too small.',
        }),
    )
    .max(60),
});

const ref = (design: GarmentDesignDocument) => ({
  id: design.id as string,
  organizationId: design.organizationId,
  customerId: design.customerId,
  title: design.title,
});

/** Turns a plain light background into transparency, starting from the image border only. */
async function withoutBackground(input: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(input)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const seen = new Uint8Array(width * height);
  const stack: number[] = [];
  const bg = [data[0], data[1], data[2]];
  const visit = (p: number) => {
    if (seen[p]) return;
    const i = p * 4;
    if (data[i + 3] > 10)
      for (let c = 0; c < 3; c += 1) if (Math.abs(data[i + c] - bg[c]) > 28) return;
    seen[p] = 1;
    data[i + 3] = 0;
    stack.push(p);
  };
  for (let x = 0; x < width; x += 1) {
    visit(x);
    visit((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    visit(y * width);
    visit(y * width + width - 1);
  }
  while (stack.length) {
    const p = stack.pop()!;
    const x = p % width;
    if (x > 0) visit(p - 1);
    if (x < width - 1) visit(p + 1);
    if (p >= width) visit(p - width);
    if (p < width * (height - 1)) visit(p + width);
  }
  return sharp(data, { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();
}

export class DesignAssetsService {
  private async require(scope: Scope, id: string) {
    const design = await garmentDesignService.get(scope, id);
    if (!design) throw httpError(404, 'DESIGN_NOT_FOUND', 'Design not found.');
    return design;
  }

  /** Stores a logo as PNG. SVG logos are drawn large, so they stay sharp at print size. */
  async addLogo(
    scope: Scope,
    id: string,
    file: { path: string; originalname: string; mimetype: string },
    removeBackground: boolean,
  ) {
    const design = await this.require(scope, id);
    if (design.logos.length >= MAX_LOGOS)
      throw httpError(409, 'TOO_MANY_LOGOS', `A design can hold up to ${MAX_LOGOS} logos.`);
    const storageName = `${randomUUID()}-logo.png`;
    let size: { width: number; height: number };
    try {
      const vector = file.mimetype === 'image/svg+xml';
      const { width = 0, height = 0 } = await sharp(file.path).metadata();
      const density = vector
        ? Math.min(2400, Math.max(72, (72 * 2400) / Math.max(width, height, 1)))
        : 72;
      let png: Buffer = await sharp(file.path, vector ? { density } : {})
        .rotate()
        .resize({ width: 3000, height: 3000, fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer();
      if (removeBackground) png = await withoutBackground(png);
      // Trim empty margins so the logo fills the box drawn for it.
      const saved = await sharp(png)
        .ensureAlpha()
        .trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 1 })
        .png()
        .toFile(storagePath(storageName));
      size = { width: saved.width, height: saved.height };
    } catch {
      throw httpError(400, 'INVALID_IMAGE', 'The logo could not be read as an image.');
    }
    design.logos.push({
      name: file.originalname.replace(/\.[a-z0-9]+$/i, '').slice(0, 60) || 'Logo',
      storageName,
      ...size,
    } as never);
    await design.save();
    await activityService.record(
      ref(design),
      'design.logo-uploaded',
      userActor(scope),
      `Uploaded logo ${file.originalname}.`,
      size,
    );
    return design;
  }

  async logoPath(scope: Scope, id: string, logoId: string) {
    const design = await this.require(scope, id);
    const logo = design.logos.id(logoId);
    if (!logo) throw httpError(404, 'LOGO_NOT_FOUND', 'Logo not found.');
    return storagePath(logo.storageName);
  }

  async removeLogo(scope: Scope, id: string, logoId: string) {
    const design = await this.require(scope, id);
    const logo = design.logos.id(logoId);
    if (!logo) throw httpError(404, 'LOGO_NOT_FOUND', 'Logo not found.');
    const used = (design.analysis as MockupAnalysis | undefined)?.marks.some(
      (mark) => mark.logoId === logoId,
    );
    if (used)
      throw httpError(409, 'LOGO_IN_USE', 'This logo is placed on the design. Unlink it first.');
    const file = storagePath(logo.storageName);
    logo.deleteOne();
    await design.save();
    await unlink(file).catch(() => undefined);
    return design;
  }

  /** The boxes a person can correct; null when this version was not made from the mockup. */
  async getMarks(scope: Scope, id: string) {
    const design = await this.require(scope, id);
    const analysis = design.analysis as MockupAnalysis | undefined;
    if (!analysis) return { marks: null, reviewed: false };
    return {
      marks: prepareMarks(analysis).map((mark, i) => ({ ...mark, id: mark.id ?? `mark-${i + 1}` })),
      reviewed: Boolean(analysis.reviewed),
    };
  }

  /** Saves corrected boxes, then rebuilds the files in the worker without asking the AI again. */
  async saveMarks(scope: Scope, id: string, input: z.infer<typeof marksInput>) {
    const design = await this.require(scope, id);
    garmentDesignService.assertIdle(design);
    const analysis = design.analysis as MockupAnalysis | undefined;
    if (!analysis || !design.output)
      throw httpError(409, 'OUTPUT_NOT_READY', 'Generate the cutouts before correcting the boxes.');
    for (const mark of input.marks) {
      const needsLogo = mark.action === 'replace' || mark.action === 'place';
      if (needsLogo && !(mark.logoId && design.logos.id(mark.logoId)))
        throw httpError(
          400,
          'LOGO_REQUIRED',
          `Choose an uploaded logo for "${mark.text || 'Logo'}".`,
        );
      if (!needsLogo) delete mark.logoId;
    }
    design.set('analysis', {
      ...analysis,
      reviewed: true,
      marks: input.marks.map((mark) => ({ ...mark, id: mark.id ?? randomUUID() })),
    });
    design.markModified('analysis');
    await design.save();
    await activityService.record(
      ref(design),
      'design.marks-updated',
      userActor(scope),
      `Corrected the logo and text boxes (${input.marks.length}).`,
    );
    return garmentDesignService.queueProcessing(scope, id, {
      allowReprocess: true,
      kind: 'rebuild',
    });
  }
}

export const designAssetsService = new DesignAssetsService();
