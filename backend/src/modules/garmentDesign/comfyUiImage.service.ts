import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import type { CuttingSheetBrief, CuttingSheetSource } from './geminiImage.service';
import { buildCuttingSheetPrompt } from './geminiImage.service';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function comfyFetch(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new Error(
      `Local ComfyUI is not reachable at ${env.comfyUiUrl}. Start ComfyUI and retry.`,
    );
  }
}

async function readJson(response: Response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message =
      (body as { error?: string; message?: string }).error ??
      (body as { message?: string }).message ??
      `ComfyUI request failed (${response.status}).`;
    throw new Error(message);
  }
  return body as Record<string, unknown>;
}

export class ComfyUiImageService {
  async createCuttingSheet(brief: CuttingSheetBrief, source: CuttingSheetSource) {
    const baseUrl = env.comfyUiUrl.replace(/\/$/, '');
    const image = await sharp(source.path)
      .rotate()
      .resize({ width: 768, height: 768, fit: 'inside', withoutEnlargement: true })
      .png()
      .toBuffer();
    const form = new FormData();
    form.append(
      'image',
      new Blob([Uint8Array.from(image)], { type: 'image/png' }),
      'garment-reference.png',
    );
    form.append('type', 'input');
    form.append('overwrite', 'true');
    const uploaded = await readJson(
      await comfyFetch(`${baseUrl}/upload/image`, { method: 'POST', body: form }),
    );
    const uploadName = uploaded.name;
    if (typeof uploadName !== 'string')
      throw new Error('ComfyUI did not return the uploaded image name.');

    const promptText = [
      `Transform this ${brief.garmentType} mockup into a flat 2D sublimation sewing pattern sheet.`,
      'Preserve its original colors, logos and artwork on separated front body, back body, left and right sleeves, collar and cuffs.',
      'Pure white background with clear gaps. No person, mannequin, 3D clothing, overlap, shadows, frames or borders.',
      `Customer notes: ${brief.prompt.slice(0, 100)}`,
    ].join(' ');
    const graph = {
      '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: env.comfyUiCheckpoint } },
      '2': { class_type: 'LoadImage', inputs: { image: uploadName } },
      '3': { class_type: 'CLIPTextEncode', inputs: { text: promptText, clip: ['1', 1] } },
      '4': {
        class_type: 'CLIPTextEncode',
        inputs: {
          text: 'photorealistic 3D garment, person wearing clothing, mannequin, folded fabric, overlapping pieces, touching pieces, shadows, frames, borders, grid, colored background, unreadable labels',
          clip: ['1', 1],
        },
      },
      '5': {
        class_type: 'InstructPixToPixConditioning',
        inputs: { positive: ['3', 0], negative: ['4', 0], vae: ['1', 2], pixels: ['2', 0] },
      },
      '6': {
        class_type: 'KSampler',
        inputs: {
          seed: Math.floor(Math.random() * 2 ** 32),
          steps: 20,
          cfg: 7.5,
          sampler_name: 'euler',
          scheduler: 'normal',
          denoise: 1,
          model: ['1', 0],
          positive: ['5', 0],
          negative: ['5', 1],
          latent_image: ['5', 2],
        },
      },
      '7': { class_type: 'VAEDecode', inputs: { samples: ['6', 0], vae: ['1', 2] } },
      '8': {
        class_type: 'SaveImage',
        inputs: { filename_prefix: 'garment-cutting-sheet', images: ['7', 0] },
      },
    };
    const submitted = await readJson(
      await comfyFetch(`${baseUrl}/prompt`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: graph, client_id: randomUUID() }),
      }),
    );
    const promptId = submitted.prompt_id;
    if (typeof promptId !== 'string') throw new Error('ComfyUI did not accept the image workflow.');

    const startedAt = Date.now();
    let output: { filename: string; subfolder?: string; type?: string } | undefined;
    while (Date.now() - startedAt < env.comfyUiTimeoutMs) {
      await wait(1500);
      const historyResponse = await comfyFetch(
        `${baseUrl}/history/${encodeURIComponent(promptId)}`,
      );
      const history = (await readJson(historyResponse)) as Record<
        string,
        {
          outputs?: Record<
            string,
            { images?: Array<{ filename: string; subfolder?: string; type?: string }> }
          >;
        }
      >;
      const outputs = history[promptId]?.outputs;
      output = Object.values(outputs ?? {}).flatMap((node) => node.images ?? [])[0];
      if (output) break;
    }
    if (!output) throw new Error('ComfyUI image generation timed out.');

    const params = new URLSearchParams({
      filename: output.filename,
      subfolder: output.subfolder ?? '',
      type: output.type ?? 'output',
    });
    const imageResponse = await comfyFetch(`${baseUrl}/view?${params}`);
    if (!imageResponse.ok)
      throw new Error(`Could not retrieve ComfyUI output (${imageResponse.status}).`);
    const imageBuffer = Buffer.from(await imageResponse.arrayBuffer());
    logger.info(
      `ComfyUI generated cutting sheet with ${env.comfyUiCheckpoint} in ${Date.now() - startedAt}ms.`,
    );
    return { imageBuffer, requestId: promptId, model: `local:${env.comfyUiCheckpoint}` };
  }
}

export const comfyUiImageService = new ComfyUiImageService();
