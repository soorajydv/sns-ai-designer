import sharp from 'sharp';
import { env } from '../../config/env';
import type { CuttingSheetSource } from './geminiImage.service';

export class OllamaVisionService {
  async describeReference(source: CuttingSheetSource): Promise<string> {
    const baseUrl = env.ollamaUrl.replace(/\/$/, '');
    let tagsResponse: Response;
    try {
      tagsResponse = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(5000) });
    } catch {
      throw new Error(`Ollama is not reachable at ${env.ollamaUrl}. Start Ollama and retry.`);
    }
    if (!tagsResponse.ok) throw new Error(`Ollama model list failed (${tagsResponse.status}).`);
    const tags = (await tagsResponse.json()) as { models?: Array<{ name?: string }> };
    if (!(tags.models ?? []).some((model) => model.name === env.ollamaVisionModel)) {
      throw new Error(
        `Missing local Ollama vision model ${env.ollamaVisionModel}. Pull it, then retry.`,
      );
    }

    const reference = await sharp(source.path)
      .rotate()
      .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer();
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: env.ollamaVisionModel,
          stream: false,
          keep_alive: 0,
          messages: [
            {
              role: 'user',
              content:
                'Describe this garment mockup so a new image can recreate its design. Report garment type, colors, patterns, logos and readable text, and where each appears on front, back, sleeves, collar, and panels. Do not guess unreadable details.',
              images: [reference.toString('base64')],
            },
          ],
        }),
        signal: AbortSignal.timeout(15 * 60 * 1000),
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError')
        throw new Error('Ollama mockup analysis timed out.');
      if (error instanceof TypeError)
        throw new Error(`Ollama is not reachable at ${env.ollamaUrl}. Start Ollama and retry.`);
      throw error;
    }
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
      message?: { content?: string };
    };
    if (!response.ok)
      throw new Error(
        `Ollama vision request failed (${response.status}): ${body.error ?? 'unknown error'}`,
      );
    const description = body.message?.content?.trim();
    if (!description) throw new Error('Ollama vision model returned no reference description.');
    return description;
  }
}

export const ollamaVisionService = new OllamaVisionService();
