import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import OpenAI, { toFile } from 'openai';
import type { GarmentDesignDocument } from './garmentDesign.model';
import { env } from '../../config/env';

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

function buildCuttingSheetPrompt(design: GarmentDesignDocument): string {
  return [
    'Create one clean, tailor-friendly sports jersey cutting-sheet infographic using the supplied jersey mockup as the visual reference.',
    'Show an overview of the finished jersey and clearly separated labeled pattern-piece illustrations for front body, back body, left/right sleeves, collar, cuffs, and side panels only when relevant.',
    'Keep the reference jersey colors, artwork placement, logos, and requested player name/number recognizable. Preserve supplied wording as closely as possible.',
    'Include only design and production details supplied below. Do not invent garment measurements, size values, seam allowance, fabric, or construction. If a value is absent, omit it or mark it as not provided.',
    'Use a white background, clear high-contrast labels, simple dimension arrows only for supplied measurements, and a compact cutting-notes area. Do not present the result as a certified sewing pattern.',
    `Design title: ${design.title}`,
    `Garment type: ${design.garmentType}`,
    design.orderReference ? `Order reference: ${design.orderReference}` : '',
    `Customer design brief: ${design.prompt}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export class OpenAIImageService {
  async createCuttingSheet(design: GarmentDesignDocument, inputPath: string) {
    const source = design.assets[0];
    if (!source) throw new Error('No reference image is attached to this design.');
    const fileName = path.basename(source.originalName).replace(/[^a-z0-9._-]/gi, '_');
    const inputImage = await toFile(createReadStream(inputPath), fileName, {
      type: source.mimeType,
    });
    const safetyIdentifier = createHash('sha256')
      .update(design.createdBy)
      .digest('hex')
      .slice(0, 32);
    const response = await getClient().images.edit({
      model: env.openaiImageModel,
      image: inputImage,
      prompt: buildCuttingSheetPrompt(design),
      size: '1536x1024',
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
}

export const openAIImageService = new OpenAIImageService();
