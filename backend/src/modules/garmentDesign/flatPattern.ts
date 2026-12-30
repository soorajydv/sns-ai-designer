/** Flat short-sleeve, round-neck jersey pieces drawn from a size chart. All values in cm. */

/** Measurements to the cutting line, so seam allowance is already included. */
export interface SizeSpec {
  label: string;
  chest: number; // body panel width at the underarm
  length: number; // highest shoulder point to hem
  shoulder: number; // shoulder tip to shoulder tip
  shoulderDrop: number; // highest shoulder point down to the tip
  armhole: number; // highest shoulder point down to the underarm
  neckWidth: number;
  frontNeckDepth: number;
  backNeckDepth: number;
  sleeveLength: number; // top of cap to hem
  bicep: number; // flat sleeve width at the underarm
  capHeight: number;
  sleeveOpening: number; // flat sleeve width at the hem
  collarLength: number;
  collarHeight: number;
}

export interface SizeChart {
  /** False while the generic sizes below are in use. */
  confirmed: boolean;
  sizes: SizeSpec[];
}

export const MEASUREMENTS = [
  'chest',
  'length',
  'shoulder',
  'shoulderDrop',
  'armhole',
  'neckWidth',
  'frontNeckDepth',
  'backNeckDepth',
  'sleeveLength',
  'bicep',
  'capHeight',
  'sleeveOpening',
  'collarLength',
  'collarHeight',
] as const satisfies ReadonlyArray<keyof SizeSpec>;

const round = (value: number) => Math.round(value * 10) / 10;

function generic(
  label: string,
  chest: number,
  length: number,
  sleeveLength: number,
  bicep: number,
): SizeSpec {
  return {
    label,
    chest,
    length,
    shoulder: round(chest * 0.82),
    shoulderDrop: round(length * 0.062),
    armhole: round(length * 0.33),
    neckWidth: 17,
    frontNeckDepth: 9,
    backNeckDepth: 2.5,
    sleeveLength,
    bicep,
    capHeight: round(sleeveLength * 0.56),
    sleeveOpening: round(bicep * 0.86),
    collarLength: 48,
    collarHeight: 7,
  };
}

/** Common retail measurements: a placeholder until the factory's own chart is entered. */
export const GENERIC_CHART: SizeChart = {
  confirmed: false,
  sizes: [
    generic('KIDS', 42, 58, 18, 34),
    generic('XS', 47, 66, 21, 38),
    generic('S', 50, 69, 22, 40),
    generic('M', 53, 72, 23, 42),
    generic('L', 56, 75, 24, 44),
    generic('XL', 59, 78, 25, 46),
    generic('XXL', 62, 80, 26, 48),
    generic('3XL', 66, 82, 27, 50),
  ],
};

const sizeKey = (value: string) =>
  value
    .trim()
    .toUpperCase()
    .replace(/^2XL$/, 'XXL')
    .replace(/^XXXL$/, '3XL');

export function findSize(chart: SizeChart, size?: string): SizeSpec | undefined {
  return size ? chart.sizes.find((entry) => sizeKey(entry.label) === sizeKey(size)) : undefined;
}

export function fallbackSize(chart: SizeChart): SizeSpec {
  return findSize(chart, 'M') ?? chart.sizes[Math.floor(chart.sizes.length / 2)];
}

/** Explains measurements that cannot form a garment piece; undefined when they are usable. */
export function sizeProblem(s: SizeSpec): string | undefined {
  if (s.shoulder > s.chest * 1.15) return 'shoulder is much wider than the chest';
  if (s.neckWidth >= s.shoulder) return 'neck width must be smaller than the shoulder';
  if (s.shoulderDrop >= s.armhole) return 'shoulder drop must be smaller than the armhole depth';
  if (s.armhole >= s.length * 0.7) return 'armhole depth is too large for the body length';
  if (s.frontNeckDepth >= s.armhole) return 'front neck must be shallower than the armhole';
  if (s.backNeckDepth > s.frontNeckDepth) return 'back neck must not be deeper than the front neck';
  if (s.capHeight >= s.sleeveLength) return 'sleeve cap must be shorter than the sleeve length';
  if (s.sleeveOpening > s.bicep * 1.3) return 'sleeve opening is much wider than the bicep';
  return undefined;
}

export interface PatternPiece {
  width: number;
  height: number;
  path: string; // closed SVG path in cm
}

export function bodyPattern(spec: SizeSpec, side: 'front' | 'back'): PatternPiece {
  const w = Math.max(spec.chest, spec.shoulder);
  const h = spec.length;
  const c = w / 2;
  const half = spec.chest / 2;
  const tip = spec.shoulder / 2;
  const drop = spec.shoulderDrop;
  const arm = spec.armhole;
  const depth = side === 'front' ? spec.frontNeckDepth : spec.backNeckDepth;
  const n = spec.neckWidth / 2;
  const armhole = (s: 1 | -1) => ({
    tip: `${c + s * tip} ${drop}`,
    c1: `${c + s * (tip - 1.8)} ${drop + (arm - drop) * 0.55}`,
    c2: `${c + s * (tip - 0.5)} ${arm - 1}`,
    pit: `${c + s * half} ${arm}`,
  });
  const l = armhole(-1);
  const r = armhole(1);
  return {
    width: w,
    height: h,
    path: `M ${c - n} 0 L ${l.tip} C ${l.c1} ${l.c2} ${l.pit} L ${c - half} ${h} L ${c + half} ${h} L ${r.pit} C ${r.c2} ${r.c1} ${r.tip} L ${c + n} 0 C ${c + n} ${depth * 0.75} ${c + n * 0.6} ${depth} ${c} ${depth} C ${c - n * 0.6} ${depth} ${c - n} ${depth * 0.75} ${c - n} 0 Z`,
  };
}

export function sleevePattern(spec: SizeSpec): PatternPiece & { cap: number; hemHalf: number } {
  const w = Math.max(spec.bicep, spec.sleeveOpening);
  const h = spec.sleeveLength;
  const c = w / 2;
  const b = spec.bicep / 2;
  const cap = spec.capHeight;
  const hemHalf = spec.sleeveOpening / 2;
  return {
    width: w,
    height: h,
    cap,
    hemHalf,
    path: `M ${c - b} ${cap} C ${c - b * 0.62} ${cap * 0.86} ${c - b * 0.55} 0 ${c} 0 C ${c + b * 0.55} 0 ${c + b * 0.62} ${cap * 0.86} ${c + b} ${cap} L ${c + hemHalf} ${h} L ${c - hemHalf} ${h} Z`,
  };
}

export function collarPattern(spec: SizeSpec): PatternPiece {
  const { collarLength: w, collarHeight: h } = spec;
  return { width: w, height: h, path: `M 0 0 H ${w} V ${h} H 0 Z` };
}
