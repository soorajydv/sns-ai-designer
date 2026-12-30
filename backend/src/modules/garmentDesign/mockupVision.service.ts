import type { Sharp } from 'sharp';
import sharp from 'sharp';
import { z } from 'zod';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';

export const MARK_ROLES = [
  'player-name',
  'player-number',
  'logo',
  'sponsor',
  'size-label',
  'other',
] as const;
export type MarkRole = (typeof MARK_ROLES)[number];

/** keep: own layer; remove: erase; replace: erase and use a logo; place: only add a logo. */
export const MARK_ACTIONS = ['keep', 'remove', 'replace', 'place'] as const;
export type MarkAction = (typeof MARK_ACTIONS)[number];

/** A logo, word or number found on the mockup. The box uses 0–1 fractions of the image. */
export interface MockupMark {
  id?: string;
  /** What to do with it. Missing until the AI result has been prepared or corrected. */
  action?: MarkAction;
  /** Uploaded logo used by `replace` and `place`. */
  logoId?: string;
  text: string;
  role: MarkRole;
  box: { x1: number; y1: number; x2: number; y2: number };
}

export interface BriefInstructions {
  size?: string;
  playerName?: string;
  playerNumber?: string;
  /** Hex colours: `from` is matched to the closest colour in the artwork. */
  colorChanges: Array<{ from: string; to: string }>;
  /** Text or roles the customer asked to take off the garment. */
  remove: string[];
}

const hex = z.string().regex(/^#[0-9a-f]{6}$/i);
const markSchema = z.object({
  text: z.string().default(''),
  role: z.enum(MARK_ROLES).catch('other'),
  bbox_2d: z.array(z.number()).length(4),
});
const optionalText = z
  .string()
  .nullish()
  .transform((value) => value?.trim() || undefined);
const briefSchema = z.object({
  playerName: optionalText,
  playerNumber: z
    .union([z.string(), z.number()])
    .nullish()
    .transform((value) => (value == null ? undefined : String(value).trim() || undefined)),
  colorChanges: z.array(z.unknown()).catch([]),
  remove: z.array(z.string()).catch([]),
});

/** `Label: value` lines are written by the order form, so they are read without a model. */
function field(prompt: string, label: string): string | undefined {
  return new RegExp(`^\\s*${label}\\s*[:=]\\s*(.+?)\\s*$`, 'im').exec(prompt)?.[1];
}

export class MockupVisionService {
  /**
   * Continues a prefilled answer. qwen3-vl otherwise spends minutes reasoning before it replies,
   * even with thinking turned off.
   */
  private async complete(user: string, prefill: string, maxTokens: number, image?: Buffer) {
    const baseUrl = env.ollamaUrl.replace(/\/$/, '');
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: env.ollamaVisionModel,
          stream: false,
          raw: true,
          keep_alive: '2m',
          options: {
            temperature: 0,
            num_predict: maxTokens,
            num_ctx: 8192,
            stop: ['<|im_end|>'],
          },
          ...(image ? { images: [image.toString('base64')] } : {}),
          prompt: `<|im_start|>user\n${image ? '[img-0]' : ''}${user}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n${prefill}`,
        }),
        signal: AbortSignal.timeout(5 * 60 * 1000),
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError')
        throw new Error('The local AI took too long to read the mockup. Retry in a moment.');
      throw new Error(`Ollama is not reachable at ${env.ollamaUrl}. Start Ollama and retry.`);
    }
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
      response?: string;
    };
    if (!response.ok) {
      throw new Error(
        response.status === 404
          ? `Missing local AI model. Run "ollama pull ${env.ollamaVisionModel}", then retry.`
          : `Ollama request failed (${response.status}): ${body.error ?? 'unknown error'}`,
      );
    }
    return prefill + (body.response ?? '');
  }

  async locateMarks(imagePath: string): Promise<MockupMark[]> {
    const upright = await sharp(imagePath)
      .rotate()
      .flatten({ background: '#ffffff' })
      .png()
      .toBuffer({ resolveWithObject: true });
    const { width, height } = upright.info;
    const shrink = (input: Sharp) =>
      input
        .resize({ width: 896, height: 896, fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer();
    const answer = await this.complete(
      'Locate every printed emblem, badge, logo, word and number on this garment mockup. Include picture-only emblems. Do not list the main background artwork. Output a JSON array only: [{"text":"...","role":"player-name|player-number|logo|sponsor|size-label","bbox_2d":[x1,y1,x2,y2]}]',
      '[{"text":"',
      900,
      await shrink(sharp(upright.data)),
    );
    const marks = this.parseMarks(answer);

    // Small chest badges are often missed at full size, so look at the front again up close.
    const sideBySide = width / height > 1.2;
    const back = marks.find((m) => m.role === 'player-name' || m.role === 'player-number');
    const offset = sideBySide && back && back.box.x1 < 0.45 ? 0.5 : 0;
    const share = sideBySide ? 0.5 : 1;
    const closeUp = await this.complete(
      'Locate the small chest badges, crests and brand emblems on this shirt. Include any small text that belongs to the badge. Output a JSON array only: [{"text":"short description","role":"logo","bbox_2d":[x1,y1,x2,y2]}]',
      '[{"text":"',
      300,
      await shrink(
        sharp(upright.data).extract({
          left: Math.floor(offset * width),
          top: 0,
          width: Math.floor(share * width),
          height,
        }),
      ),
    );
    for (const mark of this.parseMarks(closeUp)) {
      mark.box.x1 = offset + mark.box.x1 * share;
      mark.box.x2 = offset + mark.box.x2 * share;
      const overlaps = marks.some(
        ({ box }) =>
          Math.min(box.x2, mark.box.x2) > Math.max(box.x1, mark.box.x1) &&
          Math.min(box.y2, mark.box.y2) > Math.max(box.y1, mark.box.y1),
      );
      if (!overlaps) marks.push(mark);
    }
    logger.info(`Local vision AI found ${marks.length} logo/text mark(s) on the mockup.`);
    return marks;
  }

  private parseMarks(answer: string): MockupMark[] {
    // Read object by object so one malformed or cut-off entry does not lose the rest.
    const marks: MockupMark[] = [];
    for (const match of answer.matchAll(/\{[^{}]*\}/g)) {
      let raw: unknown;
      try {
        raw = JSON.parse(match[0]);
      } catch {
        continue;
      }
      const parsed = markSchema.safeParse(raw);
      if (!parsed.success) continue;
      const [x1, y1, x2, y2] = parsed.data.bbox_2d.map((v) => Math.min(1, Math.max(0, v / 1000)));
      if (x2 - x1 < 0.004 || y2 - y1 < 0.004 || (x2 - x1) * (y2 - y1) > 0.2) continue;
      marks.push({ text: parsed.data.text, role: parsed.data.role, box: { x1, y1, x2, y2 } });
    }
    return marks;
  }

  async readBrief(prompt: string): Promise<BriefInstructions> {
    const size = field(prompt, 'size');
    const playerName = field(prompt, 'player name');
    const playerNumber = field(prompt, 'player number');
    const notes = prompt
      .split('\n')
      .filter((line) => !/^\s*(size|player name|player number|seam allowance)\s*[:=]/i.test(line))
      .join('\n')
      .trim();
    const result: BriefInstructions = {
      size,
      playerName,
      playerNumber,
      colorChanges: [],
      remove: [],
    };
    if (!notes) return result;

    const answer = await this.complete(
      `Extract the requested changes from this jersey order. Use null or [] when something is not requested. Colours are #rrggbb. "colorChanges" is only for replacing an existing artwork colour with a different one; describing the colours the design already has is not a change. "remove" lists only texts or logos the customer wants deleted.\nOutput JSON only: {"playerName":string|null,"playerNumber":string|null,"colorChanges":[{"from":"#rrggbb","to":"#rrggbb"}],"remove":[string]}\n\nOrder:\n"""${notes.slice(0, 3800)}"""`,
      '{"playerName":',
      400,
    );
    const end = answer.lastIndexOf('}');
    try {
      const parsed = briefSchema.parse(JSON.parse(answer.slice(0, end + 1)));
      result.playerName ??= parsed.playerName;
      result.playerNumber ??= parsed.playerNumber;
      result.remove = parsed.remove.filter((entry) => entry.trim());
      result.colorChanges = parsed.colorChanges.flatMap((change) => {
        const checked = z.object({ from: hex, to: hex }).safeParse(change);
        return checked.success && checked.data.from !== checked.data.to ? [checked.data] : [];
      });
    } catch {
      throw new Error(
        'The AI could not understand the requested changes. Simplify the notes and retry.',
      );
    }
    result.size ??= /\bsize\s*[:-]?\s*(kids|xs|s|m|l|xl|xxl|2xl|3xl)\b/i.exec(notes)?.[1];
    return result;
  }
}

export const mockupVisionService = new MockupVisionService();
