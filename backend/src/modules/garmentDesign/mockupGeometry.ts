import type { PatternPiece } from './flatPattern';

/** Finds the garment views on a mockup and maps flat pattern coordinates back onto them. */

export interface SourceImage {
  width: number;
  height: number;
  rgb: Uint8Array;
}

export interface Point {
  x: number;
  y: number;
}

export interface SleeveQuad {
  shoulder: Point;
  outerHem: Point;
  innerHem: Point;
  armpit: Point;
  overlapped: boolean;
}

export interface GarmentView {
  x0: number;
  x1: number;
  cx: number;
  top: number; // where shoulder meets collar
  bottom: number;
  left: Float32Array; // body side edges per image row
  right: Float32Array;
  hem: Float32Array; // lowest garment row per image column
  roof: Float32Array; // highest garment row per image column
  collar: { rx: number; ry: number; color: [number, number, number] };
  sleeves: { left?: SleeveQuad; right?: SleeveQuad };
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

/** Garment pixels = everything a flood fill from the image border cannot reach. */
export function garmentMask({ width, height, rgb }: SourceImage): Uint8Array {
  const border: [number[], number[], number[]] = [[], [], []];
  const sample = (x: number, y: number) => {
    const i = (y * width + x) * 3;
    for (let c = 0; c < 3; c += 1) border[c].push(rgb[i + c]);
  };
  for (let x = 0; x < width; x += 4) {
    sample(x, 1);
    sample(x, height - 2);
  }
  for (let y = 0; y < height; y += 4) {
    sample(1, y);
    sample(width - 2, y);
  }
  const bg = border.map(median);
  const outside = new Uint8Array(width * height);
  const stack: number[] = [];
  const visit = (p: number) => {
    if (outside[p]) return;
    const i = p * 3;
    if (
      Math.abs(rgb[i] - bg[0]) > 18 ||
      Math.abs(rgb[i + 1] - bg[1]) > 18 ||
      Math.abs(rgb[i + 2] - bg[2]) > 18
    )
      return;
    outside[p] = 1;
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
    if (p < outside.length - width) visit(p + width);
  }

  // Keep only large shapes; image corners and stray marks are not garments.
  const mask = new Uint8Array(outside.length);
  const seen = new Uint8Array(outside.length);
  for (let start = 0; start < outside.length; start += 1) {
    if (outside[start] || seen[start]) continue;
    const members = [start];
    seen[start] = 1;
    for (let k = 0; k < members.length; k += 1) {
      const p = members[k];
      const x = p % width;
      const near = [
        x > 0 ? p - 1 : -1,
        x < width - 1 ? p + 1 : -1,
        p - width,
        p + width < outside.length ? p + width : -1,
      ];
      for (const q of near) {
        if (q >= 0 && !outside[q] && !seen[q]) {
          seen[q] = 1;
          members.push(q);
        }
      }
    }
    if (members.length > outside.length * 0.04) for (const p of members) mask[p] = 1;
  }
  return mask;
}

/** Front and back shown side by side are split at the thinnest column between them. */
export function splitViews(
  mask: Uint8Array,
  width: number,
  height: number,
): Array<[number, number]> {
  const columns = new Int32Array(width);
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  for (let p = 0; p < mask.length; p += 1) {
    if (!mask[p]) continue;
    const x = p % width;
    const y = (p - x) / width;
    columns[x] += 1;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  if (maxX < 0) return [];
  const span = maxX - minX + 1;
  if (span / (maxY - minY + 1) < 1.2) return [[minX, maxX + 1]];
  let split = -1;
  for (let x = Math.round(minX + span * 0.35); x < minX + span * 0.65; x += 1)
    if (split < 0 || columns[x] < columns[split]) split = x;
  if (columns[split] > (maxY - minY) * 0.45) return [[minX, maxX + 1]];
  return [
    [minX, split],
    [split, maxX + 1],
  ];
}

export function measureView(
  source: SourceImage,
  mask: Uint8Array,
  [x0, x1]: [number, number],
): GarmentView {
  const { width, height, rgb } = source;
  const on = (x: number, y: number) =>
    x >= x0 && x < x1 && y >= 0 && y < height && mask[y * width + x] === 1;
  const roof = new Float32Array(width).fill(height);
  const hem = new Float32Array(width).fill(-1);
  let minY = height;
  let maxY = -1;
  for (let x = x0; x < x1; x += 1) {
    for (let y = 0; y < height; y += 1) {
      if (!on(x, y)) continue;
      if (roof[x] === height) roof[x] = y;
      hem[x] = y;
    }
    minY = Math.min(minY, roof[x]);
    maxY = Math.max(maxY, hem[x]);
  }
  const tall = maxY - minY;
  let cx = Math.round((x0 + x1) / 2);
  const run = (y: number): [number, number] | null => {
    if (!on(cx, y)) return null;
    let l = cx;
    let r = cx;
    while (on(l - 1, y)) l -= 1;
    while (on(r + 1, y)) r += 1;
    return [l, r];
  };
  const lower = [];
  for (let y = Math.round(minY + tall * 0.58); y < minY + tall * 0.88; y += 2) {
    const r = run(y);
    if (r) lower.push(r);
  }
  if (lower.length < 10)
    throw new Error(
      'The garment outline could not be read. Use a flat front/back mockup on a plain background.',
    );
  cx = Math.round(median(lower.map(([l, r]) => (l + r) / 2)));
  const bodyWidth = median(lower.map(([l, r]) => r - l));

  // Walking up the body, the outline jumps outwards where the sleeve joins.
  const left = new Float32Array(height);
  const right = new Float32Array(height);
  const findArm = (edge: 0 | 1) => {
    let previous = run(Math.round(minY + tall * 0.7))?.[edge] ?? cx;
    for (let y = Math.round(minY + tall * 0.7); y > minY + tall * 0.2; y -= 1) {
      const current = run(y)?.[edge] ?? previous;
      if (Math.abs(current - previous) > bodyWidth * 0.04) return y + 3;
      previous = current;
    }
    return Math.round(minY + tall * 0.38);
  };
  const arms = [findArm(0), findArm(1)];
  ([left, right] as const).forEach((edges, side) => {
    const arm = arms[side];
    const lastRow = Math.round(maxY - tall * 0.05);
    const at = (y: number) =>
      run(Math.min(lastRow, Math.max(arm + 2, y)))?.[side] ??
      cx + ((side ? 1 : -1) * bodyWidth) / 2;
    const raw = Float32Array.from({ length: height }, (_, y) => at(y));
    for (let y = 0; y < height; y += 1) {
      let sum = 0;
      let n = 0;
      for (let k = -12; k <= 12; k += 3) {
        const v = raw[y + k];
        if (v !== undefined) {
          sum += v;
          n += 1;
        }
      }
      edges[y] = sum / n;
    }
  });

  // Coming in along the shoulder, the outline turns steeply upwards where the collar starts.
  const collarEdge = (sign: 1 | -1) => {
    const base = sign < 0 ? left[arms[0]] : right[arms[1]];
    const reach = Math.max(4, Math.round(bodyWidth * 0.018));
    for (let x = Math.round(base - sign * bodyWidth * 0.08); sign < 0 ? x < cx : x > cx; x -= sign)
      if (roof[x] - roof[x - sign * reach] > reach * 0.8) return { x, y: roof[x] };
    return null;
  };
  const cl = collarEdge(-1);
  const cr = collarEdge(1);
  const plausible = (v: number) => v > bodyWidth * 0.14 && v < bodyWidth * 0.38;
  const measured = [cl && cx - cl.x, cr && cr.x - cx].filter(
    (v): v is number => v !== null && plausible(v),
  );
  const rx = measured.length ? Math.max(...measured) * 1.08 : bodyWidth * 0.29;
  const shoulderAt = (x: number) => roof[Math.round(x)];
  const top = Math.min(shoulderAt(cx - rx - 3), shoulderAt(cx + rx + 3));

  const colors: [number[], number[], number[]] = [[], [], []];
  for (const sign of [-1, 1]) {
    for (let k = 0.03; k < 0.06; k += 0.006) {
      const x = Math.round(cx + sign * (rx - bodyWidth * k));
      const y = Math.round(top + bodyWidth * 0.012);
      if (!on(x, y)) continue;
      for (let c = 0; c < 3; c += 1) colors[c].push(rgb[(y * width + x) * 3 + c]);
    }
  }
  const color = colors.map(median) as [number, number, number];
  const isCollar = (y: number) => {
    const i = (y * width + cx) * 3;
    return Math.max(...[0, 1, 2].map((c) => Math.abs(rgb[i + c] - color[c]))) < 45;
  };
  let ry = 0;
  let count = 0;
  for (let y = Math.round(top); y < top + bodyWidth * 0.32; y += 1) {
    if (isCollar(y)) count += 1;
    else {
      // A collar rib is a narrow band; anything taller is artwork or a player name.
      if (count > bodyWidth * 0.02 && count < bodyWidth * 0.1) ry = y - top;
      count = 0;
    }
  }
  // A run that never ends means collar and shirt share a colour: use typical proportions.
  if (count > bodyWidth * 0.1 || !on(cx, Math.round(top + ry))) ry = bodyWidth * 0.19;

  const quad = (sign: 1 | -1): SleeveQuad | undefined => {
    const side = sign < 0 ? 0 : 1;
    const arm = arms[side];
    const edge = side ? right[arm] : left[arm];
    let outerHem: Point | undefined;
    let innerHem: Point | undefined;
    for (let x = sign < 0 ? x0 : x1 - 1; sign < 0 ? x < edge - 3 : x > edge + 3; x -= sign) {
      if (hem[x] < 0) continue;
      outerHem ??= { x, y: hem[x] };
      if (hem[x] < arm + tall * 0.15 && (!innerHem || hem[x] >= innerHem.y))
        innerHem = { x, y: hem[x] };
    }
    if (!outerHem || !innerHem || Math.abs(outerHem.x - edge) < bodyWidth * 0.12) return undefined;
    const sx = Math.round(edge + sign * bodyWidth * 0.12);
    return {
      shoulder: { x: sx, y: roof[sx] },
      outerHem,
      innerHem,
      armpit: { x: edge, y: arm },
      overlapped:
        on(outerHem.x, outerHem.y - 6) && mask[(outerHem.y - 6) * width + outerHem.x + sign] === 1,
    };
  };

  return {
    x0,
    x1,
    cx,
    top,
    bottom: maxY,
    left,
    right,
    hem,
    roof,
    collar: { rx, ry: Math.max(ry, bodyWidth * 0.02), color },
    sleeves: { left: quad(-1), right: quad(1) },
  };
}

/** Half-angle of the torso visible in a mockup: artwork is unrolled towards the side seams. */
const WRAP = 1.1;

export class BodyMap {
  private readonly half: number;

  constructor(
    private readonly view: GarmentView,
    private readonly piece: PatternPiece,
  ) {
    const rows: number[] = [];
    for (let k = 0.45; k < 0.9; k += 0.02) {
      const y = Math.round(view.top + (view.bottom - view.top) * k);
      rows.push((view.right[y] - view.left[y]) / 2);
    }
    this.half = median(rows);
  }

  /** Pattern centimetres to mockup pixels. */
  toSource(xCm: number, yCm: number): Point {
    const { view, piece } = this;
    const u = Math.max(-1, Math.min(1, (xCm - piece.width / 2) / (piece.width / 2)));
    const v = Math.max(0, Math.min(1, yCm / piece.height));
    let x = view.cx;
    let y = view.top + v * (view.bottom - view.top);
    // The hem curves, so row and column depend on each other: settle them together.
    for (let round = 0; round < 3; round += 1) {
      const row = Math.max(0, Math.min(view.left.length - 1, Math.round(y)));
      const actual = u < 0 ? view.cx - view.left[row] : view.right[row] - view.cx;
      // Only the sides follow the waist; the middle stays straight so numbers do not bend.
      const half = this.half + (actual - this.half) * Math.abs(u) ** 3;
      x = view.cx + (Math.sin(u * WRAP) / Math.sin(WRAP)) * half * 0.98;
      const floor = view.hem[Math.round(x)];
      y = view.top + v * ((floor > 0 ? floor : view.bottom) - 4 - view.top);
    }
    // The collar is a separate piece: fill its area with the artwork just outside it.
    const { rx, ry } = view.collar;
    const dx = (x - view.cx) / rx;
    const dy = (y - view.top) / ry;
    const r = Math.hypot(dx, dy);
    if (r < 1.06) {
      const push = 1.06 / Math.max(r, 0.05);
      x = view.cx + dx * rx * push;
      y = view.top + Math.max(dy, r < 0.05 ? 1 : 0) * ry * push;
    }
    const roof = view.roof[Math.round(x)] + 4;
    if (y < roof) y = roof;
    return { x, y };
  }

  /** Approximate inverse, used to place replacement names and numbers. */
  toPattern(x: number, y: number): Point {
    const { view, piece } = this;
    const s = Math.max(-1, Math.min(1, ((x - view.cx) / (this.half * 0.98)) * Math.sin(WRAP)));
    return {
      x: piece.width / 2 + (Math.asin(s) / WRAP) * (piece.width / 2),
      y: ((y - view.top) / (view.bottom - view.top)) * piece.height,
    };
  }
}

/** One half of a flat sleeve, from the fold (centre line) to the underarm seam. */
export class SleeveMap {
  private readonly scale: number;
  private readonly capCurve: number[] = [];

  constructor(
    private readonly quad: SleeveQuad,
    private readonly floor: Float32Array,
    private readonly piece: PatternPiece & { cap: number; hemHalf: number },
  ) {
    const { shoulder, outerHem } = quad;
    this.scale = Math.hypot(shoulder.x - outerHem.x, shoulder.y - outerHem.y) / piece.height;
    for (let i = 0; i <= 50; i += 1) {
      const t = i / 50;
      // Smooth approximation of the cap outline from fold (0) to underarm (cap).
      this.capCurve.push(piece.cap * t * t * (3 - 2 * t));
    }
  }

  get cmPerPixel(): number {
    return 1 / this.scale;
  }

  /** Nearest flat position for a mockup point: x is the distance from the fold. */
  toPattern(x: number, y: number): Point {
    let best: Point = { x: 0, y: this.piece.height / 2 };
    let closest = Infinity;
    for (let d = 0; d <= this.piece.width / 2; d += 0.5)
      for (let h = 0; h <= this.piece.height; h += 0.5) {
        const p = this.toSource(d, h);
        const gap = Math.hypot(p.x - x, p.y - y);
        if (gap < closest) {
          closest = gap;
          best = { x: d, y: h };
        }
      }
    return best;
  }

  toSource(fromFoldCm: number, yCm: number): Point {
    const { quad, piece, scale } = this;
    const c = piece.width / 2;
    const halfAt =
      yCm <= piece.cap
        ? c
        : c + ((piece.hemHalf - c) * (yCm - piece.cap)) / (piece.height - piece.cap);
    const s = Math.max(0, Math.min(1, fromFoldCm / halfAt));
    const mix = (a: Point, b: Point) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    // Where two views touch, skip the strip covered by the neighbouring sleeve.
    const t = quad.overlapped ? 0.22 + s * 0.68 : 0.1 + s * 0.8;
    const hem = mix(quad.outerHem, quad.innerHem);
    const edge = this.floor[Math.round(hem.x)];
    if (Math.abs(edge - hem.y) < 14) hem.y = edge;
    const seam = mix(quad.shoulder, quad.armpit);
    const available = Math.hypot(seam.x - hem.x, seam.y - hem.y) / scale;
    const needed = piece.height - this.capCurve[Math.round(s * 50)];
    const d = Math.max(0, piece.height - yCm);
    // Cuffs keep their real height; the rest is stretched to reach the armhole.
    const cuff = Math.min(4.5, available * 0.8);
    const reach =
      d <= cuff ? d : cuff + ((d - cuff) * (available - cuff)) / Math.max(0.1, needed - cuff);
    const k = Math.min(0.88, Math.max(0.015, reach / available));
    return { x: hem.x + (seam.x - hem.x) * k, y: hem.y + (seam.y - hem.y) * k };
  }
}
