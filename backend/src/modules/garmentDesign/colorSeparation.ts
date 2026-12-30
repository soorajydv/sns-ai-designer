/** Reduces mockup artwork to a few flat print colours, ignoring fabric folds and lighting. */

export type Rgb = [number, number, number];
type Lab = [number, number, number];

const LIGHTNESS_WEIGHT = 0.5; // folds change lightness far more than hue

const LINEAR = Float32Array.from({ length: 256 }, (_, v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

function toLab(r: number, g: number, b: number): Lab {
  const R = LINEAR[r];
  const G = LINEAR[g];
  const B = LINEAR[b];
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.9505);
  const y = f(0.2126 * R + 0.7152 * G + 0.0722 * B);
  const z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.089);
  return [(116 * y - 16) * LIGHTNESS_WEIGHT, 500 * (x - y), 200 * (y - z)];
}

const distance = (a: Lab, b: Lab) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

type Cluster = { items: unknown[]; center: Lab };
function isShadow(shade: Cluster, main: Cluster): boolean {
  const chroma = Math.hypot(main.center[1], main.center[2]);
  const own = Math.hypot(shade.center[1], shade.center[2]);
  if (chroma < 15 || own < 10 || shade.items.length > main.items.length * 0.45) return false;
  const turn =
    (main.center[1] * shade.center[1] + main.center[2] * shade.center[2]) / (chroma * own);
  const light = shade.center[0] / main.center[0];
  return turn > 0.94 && light > 0.55 && light < 1.05;
}

export const toHex = (rgb: Rgb) =>
  `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
export const fromHex = (value: string): Rgb => [
  parseInt(value.slice(1, 3), 16),
  parseInt(value.slice(3, 5), 16),
  parseInt(value.slice(5, 7), 16),
];

export function colorName([r, g, b]: Rgb): string {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max < 60) return 'Black';
  if (max - min < 28) return max > 225 ? 'White' : max > 150 ? 'Light Grey' : 'Grey';
  const d = max - min;
  const hue =
    ((max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60) %
    360;
  const names: Array<[number, string]> = [
    [15, 'Red'],
    [42, 'Orange'],
    [68, 'Yellow'],
    [165, 'Green'],
    [200, 'Cyan'],
    [255, 'Blue'],
    [290, 'Purple'],
    [340, 'Pink'],
    [361, 'Red'],
  ];
  const name = names.find(([limit]) => hue < limit)?.[1] ?? 'Colour';
  return max < 130 ? `Dark ${name}` : name;
}

export class Palette {
  private readonly lookup: Uint8Array;

  private constructor(
    readonly colors: Rgb[],
    /** Average mismatch left after flattening; high for photos and gradients. */
    readonly error: number,
  ) {
    const labs = colors.map((c) => toLab(...c));
    this.lookup = new Uint8Array(1 << 18);
    for (let i = 0; i < this.lookup.length; i += 1) {
      const lab = toLab(((i >> 12) << 2) | 2, (((i >> 6) & 63) << 2) | 2, ((i & 63) << 2) | 2);
      let best = 0;
      for (let k = 1; k < labs.length; k += 1)
        if (distance(lab, labs[k]) < distance(lab, labs[best])) best = k;
      this.lookup[i] = best;
    }
  }

  index(r: number, g: number, b: number): number {
    return this.lookup[((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2)];
  }

  static from(rgb: Uint8Array, width: number, mask: Uint8Array, maxColors = 8): Palette {
    // Sample flat areas only: pixels on an edge are blends of two real colours.
    const samples: Array<{ rgb: Rgb; lab: Lab }> = [];
    const total = mask.reduce((sum, v) => sum + v, 0);
    const step = Math.max(1, Math.round(total / 40000));
    for (let p = width * 2; p < mask.length - width * 2; p += step) {
      if (!mask[p] || !mask[p - 2] || !mask[p + 2] || !mask[p - 2 * width] || !mask[p + 2 * width])
        continue;
      let contrast = 0;
      for (const q of [p - 2, p + 2, p - 2 * width, p + 2 * width])
        for (let c = 0; c < 3; c += 1)
          contrast = Math.max(contrast, Math.abs(rgb[p * 3 + c] - rgb[q * 3 + c]));
      if (contrast > 22) continue;
      const color: Rgb = [rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2]];
      samples.push({ rgb: color, lab: toLab(...color) });
    }
    if (!samples.length) return new Palette([[0, 0, 0]], 100);

    // Farthest-point seeds keep small accent colours that random seeds would miss.
    const centers: Lab[] = [samples[Math.floor(samples.length / 2)].lab];
    while (centers.length < 14) {
      let far = samples[0].lab;
      let best = -1;
      for (const s of samples) {
        const d = Math.min(...centers.map((c) => distance(s.lab, c)));
        if (d > best) {
          best = d;
          far = s.lab;
        }
      }
      if (best < 6) break;
      centers.push(far);
    }
    let groups: Array<typeof samples> = [];
    for (let round = 0; round < 8; round += 1) {
      groups = centers.map(() => []);
      for (const s of samples) {
        let best = 0;
        for (let k = 1; k < centers.length; k += 1)
          if (distance(s.lab, centers[k]) < distance(s.lab, centers[best])) best = k;
        groups[best].push(s);
      }
      groups.forEach((group, k) => {
        if (group.length)
          centers[k] = [0, 1, 2].map(
            (c) => group.reduce((sum, s) => sum + s.lab[c], 0) / group.length,
          ) as Lab;
      });
    }
    let clusters = groups
      .map((items, k) => ({ items, center: centers[k] }))
      .filter((c) => c.items.length);
    for (;;) {
      let pair: [number, number] | null = null;
      let closest = Infinity;
      for (let i = 0; i < clusters.length; i += 1)
        for (let j = i + 1; j < clusters.length; j += 1) {
          const d = distance(clusters[i].center, clusters[j].center);
          if (d < closest) {
            closest = d;
            pair = [i, j];
          }
        }
      if (!pair || (closest > 17 && clusters.length <= maxColors)) break;
      const [i, j] = pair;
      const a = clusters[i];
      const b = clusters[j];
      const n = a.items.length + b.items.length;
      const merged = {
        items: [...a.items, ...b.items],
        center: a.center.map(
          (v, c) => (v * a.items.length + b.center[c] * b.items.length) / n,
        ) as Lab,
      };
      clusters = clusters.filter((_, k) => k !== i && k !== j);
      clusters.push(merged);
    }
    clusters = clusters
      .filter((c) => c.items.length >= samples.length * 0.0015)
      .sort((a, b) => b.items.length - a.items.length);
    // A smaller, slightly darker cluster of the same hue is a fabric shadow, not a print colour.
    clusters = clusters.filter((c, i) => !clusters.slice(0, i).some((m) => isShadow(c, m)));
    const mid = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
    const colors = clusters.map(
      (c) => [0, 1, 2].map((k) => mid(c.items.map((s) => s.rgb[k]))) as Rgb,
    );
    const labs = colors.map((c) => toLab(...c));
    const error =
      samples.reduce((sum, s) => sum + Math.min(...labs.map((l) => distance(s.lab, l))), 0) /
      samples.length;
    return new Palette(colors, error);
  }

  closest(rgb: Rgb): number {
    return this.index(...rgb);
  }
}
