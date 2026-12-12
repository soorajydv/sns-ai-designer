import sharp from 'sharp';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import type { CuttingSheetBrief, CuttingSheetSource } from './geminiImage.service';

async function ollamaRequest(path: string, payload: unknown) {
  try {
    const response = await fetch(`${env.ollamaUrl.replace(/\/$/, '')}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15 * 60 * 1000),
    });
    const body = await response.text();
    let result: { error?: unknown; [key: string]: unknown } = {};
    try {
      result = JSON.parse(body || '{}') as typeof result;
    } catch {
      // Keep plain-text server errors visible in the job failure message.
    }
    if (!response.ok) {
      const detail =
        typeof result.error === 'string' ? result.error : body || `HTTP ${response.status}`;
      if (response.status === 404 && path === '/api/generate') {
        throw new Error(
          `Ollama image-generation model was not found (${detail}). Pull ${env.ollamaImageModel}, then retry.`,
        );
      }
      throw new Error(`Ollama request failed (${response.status}): ${detail}`);
    }
    if (!body) return {};
    if (Object.keys(result).length) return result;
    return JSON.parse(body) as Record<string, unknown>;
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
    const tagsResponse = await fetch(`${env.ollamaUrl.replace(/\/$/, '')}/api/tags`, {
      signal: AbortSignal.timeout(5000),
    }).catch(() => {
      throw new Error(`Ollama is not reachable at ${env.ollamaUrl}. Start Ollama and retry.`);
    });
    if (!tagsResponse.ok) {
      throw new Error(
        `Ollama model list failed (${tagsResponse.status}). Update Ollama and retry.`,
      );
    }
    const tags = (await tagsResponse.json()) as { models?: Array<{ name?: string }> };
    const availableModels = new Set((tags.models ?? []).map((model) => model.name));
    const missingModels = [env.ollamaVisionModel, env.ollamaImageModel].filter(
      (model) => !availableModels.has(model),
    );
    if (missingModels.length) {
      throw new Error(
        `Missing local Ollama model(s): ${missingModels.join(', ')}. Pull them, then retry.`,
      );
    }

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

    const [width, height] = env.ollamaImageSize.split('x').map(Number);
    const imageResult = await ollamaRequest('/api/generate', {
      model: env.ollamaImageModel,
      prompt,
      stream: false,
      keep_alive: 0,
      width,
      height,
    });
    const imageBase64 = imageResult.image as string | undefined;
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
