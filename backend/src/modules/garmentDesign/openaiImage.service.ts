import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import OpenAI, { toFile } from 'openai';
import sharp from 'sharp';
import { z } from 'zod';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import type { ComponentKind } from './garmentDesign.constants';
import { COMPONENT_KINDS } from './garmentDesign.constants';
import type { Box } from './cutoutExtraction.service';

let openaiClient: OpenAI | undefined;

function getClient(): OpenAI {
  if (!env.openaiApiKey) {
    throw Object.assign(new Error('OPENAI_API_KEY is missing from backend/.env.'), {
      code: 'OPENAI_KEY_MISSING',
    });
  }
  openaiClient ??= new OpenAI({ apiKey: env.openaiApiKey });
  return openaiClient;
}

export interface CuttingSheetBrief {
  title: string;
  garmentType: string;
  orderReference?: string | null;
  prompt: string;
  createdBy: string;
}

export interface CuttingSheetSource {
  path: string;
  originalName: string;
  mimeType: string;
}

/**
 * The layout rules matter as much as the artwork rules: the PSD builder separates pieces by
 * looking for white space between them, so the sheet must keep every piece apart and unframed.
 */
export function buildCuttingSheetPrompt(brief: CuttingSheetBrief): string {
  return [
    `Convert the supplied ${brief.garmentType} mockup into a flat, print-ready cutout sheet of its sewing pattern pieces, as used for sublimation printing and cutting.`,
    '',
    'PIECES',
    '- Draw each pattern piece flat and laid out separately: front body, back body, left sleeve, right sleeve, collar, cuffs, and side panels or other parts only when the garment has them.',
    '- Fill every piece edge to edge with the artwork that belongs on it: colours, gradients, stripes, patterns, logos, sponsor marks, and the requested player name and number in their positions from the mockup.',
    '- Keep the mockup artwork recognisable. Change only what the brief below asks to change.',
    '- Show each piece as its true flat pattern shape (for example necklines and armholes cut out of the body pieces), not as a folded or 3D garment.',
    '- Add a small finished-garment overview (front and back) in one corner.',
    '',
    'LAYOUT (strict, so the pieces can be cut out automatically)',
    '- Plain pure white background across the whole sheet. No frames, borders, panels, tables, boxes, shadows, grid or texture.',
    '- Leave clear white space of at least 3% of the sheet width between every piece; pieces must never touch or overlap.',
    '- Put each piece name as short plain text directly under its piece (for example FRONT, BACK, LEFT SLEEVE).',
    '- Keep any text notes small and in one corner.',
    '',
    'ACCURACY',
    '- Use only measurements, sizes, fabric, seam allowance and construction details given in the brief. Do not invent any value; if one is missing, leave it out.',
    '- Do not present the sheet as a certified sewing pattern.',
    '',
    'BRIEF',
    `Design title: ${brief.title}`,
    `Garment type: ${brief.garmentType}`,
    brief.orderReference ? `Order reference: ${brief.orderReference}` : null,
    `Customer brief: ${brief.prompt}`,
  ]
    .filter((line) => line !== null)
    .join('\n');
}

const labelResponseSchema = z.object({
  pieces: z
    .array(
      z.object({
        n: z.coerce.number().int(),
        label: z.string().trim().min(1).max(60),
        kind: z.string(),
        confidence: z.coerce.number().min(0).max(1).optional(),
      }),
    )
    .max(60),
});

export interface PieceLabel {
  label: string;
  kind: ComponentKind;
  confidence?: number;
}

export class OpenAIImageService {
  async createCuttingSheet(brief: CuttingSheetBrief, source: CuttingSheetSource) {
    const fileName = path.basename(source.originalName).replace(/[^a-z0-9._-]/gi, '_');
    const inputImage = await toFile(createReadStream(source.path), fileName, {
      type: source.mimeType,
    });
    const safetyIdentifier = createHash('sha256')
      .update(brief.createdBy)
      .digest('hex')
      .slice(0, 32);
    const response = await getClient().images.edit({
      model: env.openaiImageModel,
      image: inputImage,
      prompt: buildCuttingSheetPrompt(brief),
      size: env.openaiImageSize,
      quality: 'high',
      output_format: 'png',
      safety_identifier: safetyIdentifier,
    });

    const imageBase64 = response.data?.[0]?.b64_json;
    if (!imageBase64) {
      throw Object.assign(new Error('OpenAI returned no cutting-sheet image.'), {
        code: 'OPENAI_EMPTY_IMAGE',
      });
    }
    return {
      imageBuffer: Buffer.from(imageBase64, 'base64'),
      requestId: response._request_id,
      model: response.model || env.openaiImageModel,
    };
  }

  /**
   * Names detected pieces by showing a vision model the sheet with numbered boxes.
   * Never throws: on any problem the caller keeps generic names and flags pieces for review.
   */
  async labelPieces(sheetPng: Buffer, boxes: Box[]): Promise<Array<PieceLabel | undefined>> {
    if (!boxes.length || !env.openaiVisionModel || env.openaiVisionModel === 'off') {
      return boxes.map(() => undefined);
    }
    try {
      const meta = await sharp(sheetPng).metadata();
      const width = meta.width ?? 1;
      const height = meta.height ?? 1;
      const stroke = Math.max(3, Math.round(width / 400));
      const font = Math.max(18, Math.round(width / 45));
      const overlay = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${boxes
        .map(
          (b, i) =>
            `<rect x="${b.left}" y="${b.top}" width="${b.width}" height="${b.height}" fill="none" stroke="#e0002a" stroke-width="${stroke}"/>` +
            `<rect x="${b.left}" y="${b.top}" width="${font * 1.6}" height="${font * 1.3}" fill="#e0002a"/>` +
            `<text x="${b.left + font * 0.25}" y="${b.top + font * 1.05}" font-family="Arial" font-weight="700" font-size="${font}" fill="#ffffff">${i + 1}</text>`,
        )
        .join('')}</svg>`;
      const annotated = await sharp(sheetPng)
        .composite([{ input: Buffer.from(overlay) }])
        .resize({ width: Math.min(width, 1280), withoutEnlargement: true })
        .jpeg({ quality: 82 })
        .toBuffer();

      const response = await getClient().chat.completions.create({
        model: env.openaiVisionModel,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You label garment cutting sheets for tailors and print shops. Answer with JSON only.',
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: [
                  `The image is a garment cutting sheet. ${boxes.length} regions are outlined with numbered red boxes.`,
                  'For every number, say what the boxed region shows.',
                  'Respond as {"pieces":[{"n":1,"label":"Front Body","kind":"front","confidence":0.9}]}.',
                  `kind must be one of: ${COMPONENT_KINDS.join(', ')}.`,
                  'Use "overview" for the finished-garment illustration and "notes" for text or tables.',
                  'label is a short plain name a tailor understands (max 40 characters), e.g. Front Body, Back Body, Left Sleeve, Collar Rib, Sleeve Cuff.',
                  'confidence is 0 to 1; use below 0.6 when unsure.',
                ].join('\n'),
              },
              {
                type: 'image_url',
                image_url: {
                  url: `data:image/jpeg;base64,${annotated.toString('base64')}`,
                  detail: 'high',
                },
              },
            ],
          },
        ],
      });
      const text = response.choices[0]?.message?.content ?? '';
      const parsed = labelResponseSchema.parse(JSON.parse(text));
      return boxes.map((_box, i) => {
        const match = parsed.pieces.find((piece) => piece.n === i + 1);
        if (!match) return undefined;
        const kind = (COMPONENT_KINDS as readonly string[]).includes(match.kind)
          ? (match.kind as ComponentKind)
          : 'other';
        return { label: match.label, kind, confidence: match.confidence };
      });
    } catch (error) {
      logger.warn(
        `Piece labelling skipped: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return boxes.map(() => undefined);
    }
  }
}

export const openAIImageService = new OpenAIImageService();
