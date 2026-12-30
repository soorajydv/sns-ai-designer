import { randomUUID } from 'node:crypto';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import type { CuttingSheetBrief } from './geminiImage.service';

export class DrawThingsImageService {
  async createCuttingSheet(brief: CuttingSheetBrief, referenceDescription: string) {
    const baseUrl = env.drawThingsUrl.replace(/\/$/, '');
    const prompt = [
      `Create a completely new flat 2D sublimation cutting sheet for a ${brief.garmentType}.`,
      `Recreate this visual design from the customer's mockup description: ${referenceDescription}`,
      `Customer's requested design and changes: ${brief.prompt}`,
      brief.orderReference ? `Order reference: ${brief.orderReference}.` : '',
      'Arrange separate flat pattern shapes for front body, back body, left and right sleeves, collar, cuffs, and relevant side panels. Fill each piece with the described artwork, keep every piece apart with clear pure-white gaps, and show a small front/back garment overview in one corner.',
      'Plain pure-white background. No people, mannequin, 3D garment, shadows, frame, border, grid, table, or overlapping pieces. Do not invent measurements or exact readable text that was not supplied.',
    ]
      .filter(Boolean)
      .join('\n\n');
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/sdapi/v1/txt2img`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt,
          negative_prompt:
            'photorealistic person, mannequin, 3D clothing, folded fabric, overlapping pattern pieces, touching pieces, shadows, frame, border, grid, colored background, distorted garment shapes',
          width: 768,
          height: 768,
          steps: 24,
          cfg_scale: 7,
          seed: -1,
        }),
        signal: AbortSignal.timeout(env.drawThingsTimeoutMs),
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new Error('Draw Things image generation timed out.');
      }
      if (error instanceof TypeError) {
        throw new Error(
          `Draw Things API is not reachable at ${env.drawThingsUrl}. Open Draw Things and enable its API server.`,
        );
      }
      throw error;
    }
    const body = (await response.json().catch(() => ({}))) as {
      images?: string[];
      error?: string;
      detail?: string;
    };
    if (!response.ok) {
      throw new Error(
        `Draw Things generation failed (${response.status}): ${body.error ?? body.detail ?? 'check the model selected in Draw Things.'}`,
      );
    }
    const encoded = body.images?.[0]?.replace(/^data:image\/\w+;base64,/, '');
    if (!encoded)
      throw new Error(
        'Draw Things returned no generated image. Check that a text-to-image model is loaded.',
      );
    const imageBuffer = Buffer.from(encoded, 'base64');
    const requestId = randomUUID();
    logger.info(`Draw Things generated a new cutting sheet (${imageBuffer.length} bytes).`);
    return { imageBuffer, requestId, model: 'local:draw-things' };
  }
}

export const drawThingsImageService = new DrawThingsImageService();
