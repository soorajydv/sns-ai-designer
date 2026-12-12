import sharp from 'sharp';

/**
 * Splits an AI-generated cutting sheet into separate cutout pieces.
 *
 * The generator is asked to place every pattern piece apart from the others on a plain white
 * background. Each piece is found from its pixels (not guessed by a model), its outline is
 * closed and its interior filled, so a printer gets one solid, selectable layer per piece.
 * Small detached marks (titles, notes, stray text) are kept together on one annotation layer.
 * The result is deterministic: the same sheet always yields the same pieces in the same order,
 * which lets reviewers rename pieces and rebuild the PSD later.
 */

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface ExtractedPiece {
  index: number;
  box: Box;
  areaRatio: number;
  image: RgbaImage;
}

export interface ExtractionResult {
  width: number;
  height: number;
  sheet: RgbaImage;
  layered: boolean;
  reason?: string;
  pieces: ExtractedPiece[];
  annotations?: { box: Box; image: RgbaImage };
}

const MAX_PIECES = 24;
const MIN_PIECE_AREA_RATIO = 0.012; // ink extent ≥ 1.2% of the sheet counts as a pattern piece
const MIN_PIECE_THICKNESS_RATIO = 0.03; // thinner shapes (a line of text) are annotations
const NOISE_PIXEL_RATIO = 0.00015; // components with fewer ink pixels are ignored as noise
const FRAME_AREA_RATIO = 0.6; // one component spanning most of the sheet means a frame or panel

function estimateBackground(data: Uint8Array, width: number, height: number) {
  const samples: [number[], number[], number[]] = [[], [], []];
  const step = Math.max(1, Math.floor((width + height) / 400));
  const push = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    samples[0].push(data[i]);
    samples[1].push(data[i + 1]);
    samples[2].push(data[i + 2]);
  };
  for (let x = 0; x < width; x += step) {
    push(x, 0);
    push(x, height - 1);
  }
  for (let y = 0; y < height; y += step) {
    push(0, y);
    push(width - 1, y);
  }
  const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
  return { r: median(samples[0]), g: median(samples[1]), b: median(samples[2]) };
}

/** Separable square dilation (op = max) or erosion (op = min) of a binary mask. */
function morph(mask: Uint8Array, width: number, height: number, radius: number, op: 'max' | 'min') {
  const pass = (source: Uint8Array, horizontal: boolean) => {
    const out = new Uint8Array(source.length);
    const outer = horizontal ? height : width;
    const inner = horizontal ? width : height;
    for (let o = 0; o < outer; o += 1) {
      // Running count of set pixels in the window gives O(n) regardless of radius.
      let count = 0;
      const at = (i: number) => (horizontal ? o * width + i : i * width + o);
      for (let i = 0; i < Math.min(radius, inner); i += 1) count += source[at(i)];
      for (let i = 0; i < inner; i += 1) {
        const add = i + radius;
        const remove = i - radius - 1;
        if (add < inner) count += source[at(add)];
        if (remove >= 0) count -= source[at(remove)];
        const windowSize = Math.min(inner - 1, i + radius) - Math.max(0, i - radius) + 1;
        out[at(i)] = op === 'max' ? (count > 0 ? 1 : 0) : count === windowSize ? 1 : 0;
      }
    }
    return out;
  };
  return pass(pass(mask, true), false);
}

function labelComponents(mask: Uint8Array, width: number, height: number) {
  const labels = new Int32Array(mask.length);
  const stack = new Int32Array(mask.length);
  let next = 0;
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || labels[start]) continue;
    next += 1;
    let top = 0;
    stack[top++] = start;
    labels[start] = next;
    while (top) {
      const p = stack[--top];
      const x = p % width;
      const y = (p - x) / width;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const q = ny * width + nx;
          if (mask[q] && !labels[q]) {
            labels[q] = next;
            stack[top++] = q;
          }
        }
      }
    }
  }
  return { labels, count: next };
}

/** Pixels of `shape` plus every enclosed hole, i.e. everything the border flood fill cannot reach. */
function fillHoles(shape: Uint8Array, width: number, height: number) {
  const outside = new Uint8Array(shape.length);
  const stack = new Int32Array(shape.length);
  let top = 0;
  const seed = (p: number) => {
    if (!shape[p] && !outside[p]) {
      outside[p] = 1;
      stack[top++] = p;
    }
  };
  for (let x = 0; x < width; x += 1) {
    seed(x);
    seed((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    seed(y * width);
    seed(y * width + width - 1);
  }
  while (top) {
    const p = stack[--top];
    const x = p % width;
    if (x > 0) seed(p - 1);
    if (x < width - 1) seed(p + 1);
    if (p >= width) seed(p - width);
    if (p < shape.length - width) seed(p + width);
  }
  const filled = new Uint8Array(shape.length);
  for (let i = 0; i < shape.length; i += 1) filled[i] = outside[i] ? 0 : 1;
  return filled;
}

function cropRgba(
  source: Uint8Array,
  sourceWidth: number,
  box: Box,
  include: (x: number, y: number) => boolean,
): RgbaImage {
  const data = new Uint8ClampedArray(box.width * box.height * 4);
  for (let y = 0; y < box.height; y += 1) {
    for (let x = 0; x < box.width; x += 1) {
      if (!include(x, y)) continue;
      const s = ((box.top + y) * sourceWidth + box.left + x) * 4;
      const d = (y * box.width + x) * 4;
      data[d] = source[s];
      data[d + 1] = source[s + 1];
      data[d + 2] = source[s + 2];
      data[d + 3] = 255;
    }
  }
  return { width: box.width, height: box.height, data };
}

export class CutoutExtractionService {
  async extract(sheetPng: Buffer): Promise<ExtractionResult> {
    const { data, info } = await sharp(sheetPng)
      .flatten({ background: '#ffffff' })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const { width, height } = info;
    const pixels = new Uint8Array(data.buffer, data.byteOffset, data.length);
    const sheet: RgbaImage = { width, height, data: new Uint8ClampedArray(pixels) };
    const total = width * height;

    // 1. Ink mask: anything that differs clearly from the sheet's background colour.
    const bg = estimateBackground(pixels, width, height);
    const ink = new Uint8Array(total);
    for (let p = 0, i = 0; p < total; p += 1, i += 4) {
      const distance = Math.max(
        Math.abs(pixels[i] - bg.r),
        Math.abs(pixels[i + 1] - bg.g),
        Math.abs(pixels[i + 2] - bg.b),
      );
      ink[p] = distance > 32 ? 1 : 0;
    }

    // 2. Group ink that belongs together (outline gaps, labels touching a piece).
    const radius = Math.max(3, Math.round(Math.max(width, height) * 0.006));
    const grouped = morph(ink, width, height, radius, 'max');
    const { labels, count } = labelComponents(grouped, width, height);

    type Stats = {
      minX: number;
      minY: number;
      maxX: number;
      maxY: number;
      inkPixels: number;
      ink: { minX: number; minY: number; maxX: number; maxY: number };
    };
    const stats: Stats[] = Array.from({ length: count + 1 }, () => ({
      minX: width,
      minY: height,
      maxX: -1,
      maxY: -1,
      inkPixels: 0,
      ink: { minX: width, minY: height, maxX: -1, maxY: -1 },
    }));
    for (let p = 0; p < total; p += 1) {
      const id = labels[p];
      if (!id) continue;
      const s = stats[id];
      const x = p % width;
      const y = (p - x) / width;
      if (x < s.minX) s.minX = x;
      if (x > s.maxX) s.maxX = x;
      if (y < s.minY) s.minY = y;
      if (y > s.maxY) s.maxY = y;
      if (!ink[p]) continue;
      s.inkPixels += 1;
      if (x < s.ink.minX) s.ink.minX = x;
      if (x > s.ink.maxX) s.ink.maxX = x;
      if (y < s.ink.minY) s.ink.minY = y;
      if (y > s.ink.maxY) s.ink.maxY = y;
    }

    const components = stats
      .map((s, id) => ({
        id,
        ...s,
        box: { left: s.minX, top: s.minY, width: s.maxX - s.minX + 1, height: s.maxY - s.minY + 1 },
        inkWidth: s.ink.maxX - s.ink.minX + 1,
        inkHeight: s.ink.maxY - s.ink.minY + 1,
      }))
      .filter((c) => c.id > 0 && c.maxX >= 0 && c.inkPixels >= total * NOISE_PIXEL_RATIO);

    const flat = (reason: string): ExtractionResult => ({
      width,
      height,
      sheet,
      layered: false,
      reason,
      pieces: [],
    });
    if (!components.length) return flat('No garment pieces were found on the generated sheet.');

    const boxArea = (c: (typeof components)[number]) => c.inkWidth * c.inkHeight;
    const minThickness = Math.min(width, height) * MIN_PIECE_THICKNESS_RATIO;
    if (components.some((c) => boxArea(c) > total * FRAME_AREA_RATIO)) {
      return flat(
        'The generated sheet uses a frame or overlapping panels, so pieces could not be separated automatically.',
      );
    }

    const large = components
      .filter(
        (c) =>
          boxArea(c) >= total * MIN_PIECE_AREA_RATIO &&
          Math.min(c.inkWidth, c.inkHeight) >= minThickness,
      )
      .sort((a, b) => boxArea(b) - boxArea(a));
    const pieceComponents = large.slice(0, MAX_PIECES);
    const annotationComponents = components.filter((c) => !pieceComponents.includes(c));
    if (!pieceComponents.length) {
      return flat('The generated sheet has no clearly separated pattern pieces.');
    }

    // Reading order: rows from top to bottom, then left to right inside a row.
    const rowSize = height * 0.18;
    pieceComponents.sort((a, b) => {
      const rowA = Math.floor((a.box.top + a.box.height / 2) / rowSize);
      const rowB = Math.floor((b.box.top + b.box.height / 2) / rowSize);
      return rowA - rowB || a.box.left - b.box.left;
    });

    // 3. Solid silhouette for each piece: close the grouped mask, then fill enclosed holes.
    const pieces: ExtractedPiece[] = pieceComponents.map((component, index) => {
      const pad = radius + 2;
      const region: Box = {
        left: Math.max(0, component.box.left - pad),
        top: Math.max(0, component.box.top - pad),
        width: 0,
        height: 0,
      };
      region.width = Math.min(width, component.box.left + component.box.width + pad) - region.left;
      region.height = Math.min(height, component.box.top + component.box.height + pad) - region.top;

      const local = new Uint8Array(region.width * region.height);
      for (let y = 0; y < region.height; y += 1) {
        for (let x = 0; x < region.width; x += 1) {
          const p = (region.top + y) * width + region.left + x;
          local[y * region.width + x] = labels[p] === component.id ? 1 : 0;
        }
      }
      const closed = morph(local, region.width, region.height, radius, 'min');
      const solid = fillHoles(closed, region.width, region.height);

      // Trim the region to the solid silhouette.
      let minX = region.width;
      let minY = region.height;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < region.height; y += 1) {
        for (let x = 0; x < region.width; x += 1) {
          if (!solid[y * region.width + x]) continue;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
      if (maxX < 0) {
        minX = 0;
        minY = 0;
        maxX = region.width - 1;
        maxY = region.height - 1;
      }
      const box: Box = {
        left: region.left + minX,
        top: region.top + minY,
        width: maxX - minX + 1,
        height: maxY - minY + 1,
      };
      const image = cropRgba(
        pixels,
        width,
        box,
        (x, y) => solid[(y + minY) * region.width + x + minX] === 1,
      );
      return { index, box, areaRatio: (box.width * box.height) / total, image };
    });

    // 4. Everything else (titles, notes, small marks) goes onto one annotation layer.
    let annotations: ExtractionResult['annotations'];
    if (annotationComponents.length) {
      const ids = new Set(annotationComponents.map((c) => c.id));
      const box: Box = {
        left: Math.min(...annotationComponents.map((c) => c.box.left)),
        top: Math.min(...annotationComponents.map((c) => c.box.top)),
        width: 0,
        height: 0,
      };
      box.width = Math.max(...annotationComponents.map((c) => c.box.left + c.box.width)) - box.left;
      box.height = Math.max(...annotationComponents.map((c) => c.box.top + c.box.height)) - box.top;
      const image = cropRgba(pixels, width, box, (x, y) => {
        const p = (box.top + y) * width + box.left + x;
        return ink[p] === 1 && ids.has(labels[p]);
      });
      annotations = { box, image };
    }

    return { width, height, sheet, layered: true, pieces, annotations };
  }
}

export const cutoutExtractionService = new CutoutExtractionService();
