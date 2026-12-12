import sharp from 'sharp';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import type { CuttingSheetBrief, CuttingSheetSource } from './geminiImage.service';

async function ollamaRequest(path: string, body: unknown) {
  try {
    const response = await fetch(`${env.ollamaUrl.replace(/\/$/, '')}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15 * 60 * 1000),
    });
    const result = (await response.json().catch(() => ({}))) as {
      error?: string;
      [key: string]: unknown;
    };
    if (!response.ok)
      throw new Error(result.error ?? `Ollama request failed (${response.status}).`);
    return result;
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new Error('Ollama image generation timed out.');
    }
    if (error instanceof TypeError) {
      throw new Error(
        `Ollama is not reachable at ${env.ollamaUrl}. Start or update Ollama, then retry.`,
      );
    }
    throw error;
  }
}

export class OllamaImageService {
  async createCuttingSheet(brief: CuttingSheetBrief, source: CuttingSheetSource) {
    const reference = await sharp(source.path)
      .rotate()
      .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer();
    const visionResult = await ollamaRequest('/api/chat', {
      model: env.ollamaVisionModel,
      stream: false,
      keep_alive: 0,
      messages: [
        {
          role: 'user',
          content:
            'Describe this garment mockup for recreating its visual design. Report garment type, base and accent colors, patterns, logos or sponsor text, and where each mark appears on the front, back, sleeves, collar, and panels. Quote readable text exactly. Do not guess unreadable details or propose edits.',
          images: [reference.toString('base64')],
        },
      ],
    });
    const message = visionResult.message as { content?: string } | undefined;
    const referenceDescription = message?.content?.trim();
    if (!referenceDescription)
      throw new Error('Ollama vision model returned no reference description.');

    const prompt = [
      `Create a new flat, print-ready sublimation cutting sheet for a ${brief.garmentType}.`,
      `Visual design to recreate from the uploaded mockup: ${referenceDescription}`,
      `Customer brief and requested changes: ${brief.prompt}`,
      brief.orderReference ? `Order reference: ${brief.orderReference}.` : '',
      'Show separate 2D flat pattern silhouettes for front body, back body, left and right sleeves, collar, cuffs, and relevant side panels. Fill each piece with the described artwork and keep pieces clearly separated by broad pure-white gaps. Add one small finished-garment front/back overview in a corner.',
      'Use a plain pure-white background. No people, mannequins, 3D clothing, shadows, frames, borders, grids, tables, or overlapping pieces. Do not invent measurements or readable text that was not supplied.',
    ]
      .filter(Boolean)
      .join('\n\n');

    const imageResult = await ollamaRequest('/v1/images/generations', {
      model: env.ollamaImageModel,
      prompt,
      size: env.ollamaImageSize,
      n: 1,
      response_format: 'b64_json',
    });
    const data = imageResult.data as Array<{ b64_json?: string }> | undefined;
    const imageBase64 = data?.[0]?.b64_json;
    if (!imageBase64) throw new Error('Ollama image model returned no cutting-sheet image.');
    logger.info(`Ollama vision read the mockup; ${env.ollamaImageModel} generated a new sheet.`);
    return {
      imageBuffer: Buffer.from(imageBase64, 'base64'),
      requestId: null,
      model: `ollama:${env.ollamaImageModel}`,
    };
  }
}

export const ollamaImageService = new OllamaImageService();
