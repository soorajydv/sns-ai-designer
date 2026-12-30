import sharp from 'sharp';
import { env } from '../../config/env';
import type { Rgb } from './colorSeparation';
import { colorName, fromHex, Palette, toHex } from './colorSeparation';
import type { Box, ExtractionResult, RgbaImage } from './cutoutExtraction.service';
import type { PatternPiece, SizeChart, SizeSpec } from './flatPattern';
import { bodyPattern, collarPattern, fallbackSize, findSize, sleevePattern } from './flatPattern';
import type { ComponentKind } from './garmentDesign.constants';
import type { GarmentView, Point, SourceImage } from './mockupGeometry';
import { BodyMap, garmentMask, measureView, SleeveMap, splitViews } from './mockupGeometry';
import type { BriefInstructions, MockupMark } from './mockupVision.service';

/**
 * Lifts the real artwork from an uploaded mockup and lays it on flat, true-to-size pattern
 * pieces. No image model redraws anything, so the design stays exactly as supplied.
 */

export interface MockupAnalysis {
  marks: MockupMark[];
  instructions: BriefInstructions;
  /** Upload the marks belong to; corrections are kept while the mockup stays the same. */
  sourceId?: string;
  /** True once a person has checked the boxes. */
  reviewed?: boolean;
}

export interface LogoFile {
  id: string;
  name: string;
  path: string;
}

export interface ComposeOptions {
  size?: string;
  playerName?: string;
  playerNumber?: string;
  /** A player file never shows the mockup's sample name or number. */
  forPlayer?: boolean;
  /** Printed beside the piece names so cut pieces stay together. */
  heading?: string;
}

interface BuiltPiece {
  piece: CutoutPiece;
  pattern: PatternPiece;
  image: RgbaImage;
}

interface Placement {
  view: number;
  box: Box;
  logo: LogoFile;
}

/** Everything read from the mockup once; many sizes and players can be composed from it. */
export interface PreparedMockup {
  render: RenderContext;
  views: GarmentView[];
  frontIndex: number;
  backIndex: number;
  hidden: Set<number>;
  placements: Placement[];
  /** Marks with boxes tightened around what was actually found. */
  marks: MockupMark[];
  instructions: BriefInstructions;
  notes: string[];
  dpi: number;
  cache?: { key: string; pieces: BuiltPiece[] };
}

interface RenderContext {
  source: SourceImage;
  upscale: number;
  clean: Uint8Array;
  original: Uint8Array;
  markIds: Uint8Array;
  marks: SourceMark[];
  palette: Palette;
  colors: Rgb[];
  flat: boolean;
  px: number;
}

export interface NamedLayer {
  name: string;
  image: RgbaImage;
  left: number; // relative to the piece
  top: number;
}

export interface CutoutPiece {
  label: string;
  kind: ComponentKind;
  /** Bottom-first artwork layers. */
  layers: NamedLayer[];
}

export interface MockupCutoutResult {
  sheetPng: Buffer;
  extraction: ExtractionResult;
  pieces: CutoutPiece[];
  cutLines: RgbaImage;
  colors: string[];
  notes: string[];
}

interface SourceMark {
  name: string;
  role: MockupMark['role'];
  view: number;
  box: Box;
  color: Rgb;
  pad: number;
}

type Sampler = (xCm: number, yCm: number) => { point: Point } | null;

const BLEED_CM = 0.5;
const GAP_CM = 3;
const LABEL_CM = 2;
const MAX_SOURCE = 2400;
/** Above this mismatch the artwork is photographic, so flat colours would damage it. */
const PHOTO_ERROR = 7;

const escapeXml = (value: string) =>
  value.replace(
    /[<>&"']/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!,
  );

function cropLayer(name: string, image: RgbaImage): NamedLayer | null {
  let x0 = image.width;
  let y0 = image.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0, i = 3; y < image.height; y += 1)
    for (let x = 0; x < image.width; x += 1, i += 4) {
      if (!image.data[i]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  if (x1 < 0) return null;
  const width = x1 - x0 + 1;
  const height = y1 - y0 + 1;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const from = ((y + y0) * image.width + x0) * 4;
    data.set(image.data.subarray(from, from + width * 4), y * width * 4);
  }
  return { name, image: { width, height, data }, left: x0, top: y0 };
}

function blend(target: RgbaImage, layer: RgbaImage, left: number, top: number) {
  for (let y = 0; y < layer.height; y += 1) {
    const ty = y + top;
    if (ty < 0 || ty >= target.height) continue;
    for (let x = 0; x < layer.width; x += 1) {
      const tx = x + left;
      if (tx < 0 || tx >= target.width) continue;
      const s = (y * layer.width + x) * 4;
      const a = layer.data[s + 3] / 255;
      if (!a) continue;
      const d = (ty * target.width + tx) * 4;
      const under = target.data[d + 3] / 255;
      const out = a + under * (1 - a);
      for (let c = 0; c < 3; c += 1)
        target.data[d + c] = (layer.data[s + c] * a + target.data[d + c] * under * (1 - a)) / out;
      target.data[d + 3] = out * 255;
    }
  }
}

async function rasterize(svg: string): Promise<RgbaImage> {
  const { data, info } = await sharp(Buffer.from(svg), { limitInputPixels: false })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8ClampedArray(data) };
}

/** Joins words the vision model reported separately, e.g. "YOUR" + "LOGO". */
export function joinMarks(marks: MockupMark[]): MockupMark[] {
  const groups = marks.map((m) => ({ ...m, box: { ...m.box } }));
  for (let changed = true; changed;) {
    changed = false;
    outer: for (let i = 0; i < groups.length; i += 1)
      for (let j = i + 1; j < groups.length; j += 1) {
        const a = groups[i];
        const b = groups[j];
        if (a.role !== b.role) continue;
        const reach = Math.min(a.box.y2 - a.box.y1, b.box.y2 - b.box.y1) * 0.6;
        const dx = Math.max(a.box.x1, b.box.x1) - Math.min(a.box.x2, b.box.x2);
        const dy = Math.max(a.box.y1, b.box.y1) - Math.min(a.box.y2, b.box.y2);
        if (dx > reach * 0.7 || dy > reach) continue;
        a.text = a.text === b.text ? a.text : `${a.text} ${b.text}`.trim();
        a.box = {
          x1: Math.min(a.box.x1, b.box.x1),
          y1: Math.min(a.box.y1, b.box.y1),
          x2: Math.max(a.box.x2, b.box.x2),
          y2: Math.max(a.box.y2, b.box.y2),
        };
        groups.splice(j, 1);
        changed = true;
        break outer;
      }
  }
  return groups;
}

/** Turns raw AI marks into an editable list with one action each. Corrected lists pass through. */
export function prepareMarks({ marks, instructions, reviewed }: MockupAnalysis): MockupMark[] {
  if (reviewed) return marks;
  const plain = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
  return joinMarks(marks).map((mark) => {
    const text = plain(mark.text);
    const unwanted =
      mark.role === 'size-label' ||
      instructions.remove.some((entry) => {
        const a = plain(entry);
        return a.length > 1 && text.length > 1 && (a.includes(text) || text.includes(a));
      });
    return { ...mark, action: mark.action ?? (unwanted ? 'remove' : 'keep') };
  });
}

export class MockupCutoutService {
  /** Reads the mockup, separates its colours and lifts logos and text off the artwork. */
  async prepare(
    imagePath: string,
    analysis: MockupAnalysis,
    logos: LogoFile[] = [],
    dpi = env.printDpi,
  ): Promise<PreparedMockup> {
    const { instructions } = analysis;
    const notes: string[] = [];
    const px = dpi / 2.54;

    const { data, info } = await sharp(imagePath)
      .rotate()
      .flatten({ background: '#ffffff' })
      .toColourspace('srgb')
      .removeAlpha()
      .resize({ width: MAX_SOURCE, height: MAX_SOURCE, fit: 'inside', withoutEnlargement: true })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const source: SourceImage = {
      width: info.width,
      height: info.height,
      rgb: new Uint8Array(data),
    };
    const mask = garmentMask(source);
    const ranges = splitViews(mask, source.width, source.height);
    if (!ranges.length)
      throw new Error('No garment was found. Use a mockup on a plain, light background.');
    const views = ranges.map((range) => measureView(source, mask, range));
    const palette = Palette.from(source.rgb, source.width, mask);
    const flat = palette.error <= PHOTO_ERROR;
    if (!flat) notes.push('Artwork has gradients or photo detail, so it is kept as one layer.');

    // The player's name and number identify the back.
    const joined = prepareMarks(analysis);
    const viewOf = (m: MockupMark) => {
      const x = ((m.box.x1 + m.box.x2) / 2) * source.width;
      return ranges.findIndex(([a, b]) => x >= a && x < b);
    };
    const nameMark = joined.find((m) => m.role === 'player-name');
    const backHint = nameMark ?? joined.find((m) => m.role === 'player-number');
    const backIndex =
      views.length > 1 ? (backHint && viewOf(backHint) === 0 ? 0 : 1) : nameMark ? 0 : -1;
    const frontIndex = views.length > 1 ? 1 - backIndex : backIndex === 0 ? -1 : 0;

    // Lift logos and text off the artwork so each one becomes its own layer.
    const clean = Uint8Array.from(source.rgb);
    const markIds = new Uint8Array(source.width * source.height);
    const marks: SourceMark[] = [];
    const hidden = new Set<number>();
    const placements: Placement[] = [];
    const refined: MockupMark[] = [];
    for (const mark of joined) {
      const view = viewOf(mark);
      const action = mark.action ?? 'keep';
      let box = mark.box;
      if (view >= 0 && action !== 'place') {
        const lifted = this.liftMark(source, mask, palette, mark, clean, markIds, marks.length + 1);
        if (lifted) {
          marks.push({ name: mark.text || 'Logo', role: mark.role, view, ...lifted });
          if (action !== 'keep') hidden.add(marks.length);
          const { left, top, width, height } = lifted.box;
          box = {
            x1: (left + lifted.pad) / source.width,
            y1: (top + lifted.pad) / source.height,
            x2: (left + width - lifted.pad) / source.width,
            y2: (top + height - lifted.pad) / source.height,
          };
        } else if (action !== 'replace' && mark.role !== 'size-label')
          notes.push(
            action === 'remove'
              ? `"${mark.text || 'Logo'}" could not be removed cleanly. Adjust its box.`
              : `"${mark.text || 'Logo'}" could not be separated, so it stays in the artwork.`,
          );
      }
      refined.push({ ...mark, action, box });
      if (action !== 'replace' && action !== 'place') continue;
      const logo = logos.find((entry) => entry.id === mark.logoId);
      if (!logo || view < 0) {
        notes.push(`No uploaded logo is linked to "${mark.text || 'Logo'}", so nothing was added.`);
        continue;
      }
      placements.push({
        view,
        logo,
        box: {
          left: box.x1 * source.width,
          top: box.y1 * source.height,
          width: (box.x2 - box.x1) * source.width,
          height: (box.y2 - box.y1) * source.height,
        },
      });
    }

    // Requested colour changes apply to the whole palette at once.
    const colors = palette.colors.map((c) => [...c] as Rgb);
    for (const change of instructions.colorChanges) {
      const index = palette.closest(fromHex(change.from));
      notes.push(`Changed ${toHex(palette.colors[index])} to ${change.to}.`);
      colors[index] = fromHex(change.to);
    }

    const upscale = 2;
    const enlarge = async (rgb: Uint8Array) => {
      const out = await sharp(rgb, {
        raw: { width: source.width, height: source.height, channels: 3 },
      })
        .resize(source.width * upscale, source.height * upscale, { kernel: 'cubic' })
        .blur(1.1)
        .raw()
        .toBuffer();
      return new Uint8Array(out);
    };
    const render: RenderContext = {
      source,
      upscale,
      clean: await enlarge(clean),
      original: await enlarge(source.rgb),
      markIds,
      marks,
      palette,
      colors,
      flat,
      px,
    };

    return {
      render,
      views,
      frontIndex,
      backIndex,
      hidden,
      placements,
      marks: refined,
      instructions,
      notes,
      dpi,
    };
  }

  /** Lays a prepared mockup on one size, optionally with a player's name and number. */
  async compose(
    prepared: PreparedMockup,
    chart: SizeChart,
    options: ComposeOptions = {},
  ): Promise<MockupCutoutResult> {
    const { render, views, backIndex, instructions, dpi } = prepared;
    const { px } = render;
    const wanted = options.size ?? instructions.size;
    const found = findSize(chart, wanted);
    const spec = found ?? fallbackSize(chart);
    const notes = [...prepared.notes];
    const body = `${spec.chest} x ${spec.length} cm body`;
    if (!found)
      notes.push(
        wanted
          ? `Size "${wanted}" is not in the size chart, so size ${spec.label} was used (${body}).`
          : `No size was given, so size ${spec.label} was used (${body}).`,
      );
    else notes.push(`Size ${spec.label}: ${body}.`);
    if (!chart.confirmed)
      notes.push('These are generic sizes. Enter your own size chart before cutting fabric.');

    const name = options.forPlayer ? options.playerName : instructions.playerName;
    const number = options.forPlayer ? options.playerNumber : instructions.playerNumber;
    const hidden = new Set(prepared.hidden);
    render.marks.forEach((mark, i) => {
      if (mark.view !== backIndex) return;
      if (mark.role === 'player-name' && (options.forPlayer || name)) hidden.add(i + 1);
      if (mark.role === 'player-number' && (options.forPlayer || number)) hidden.add(i + 1);
    });

    // Only the name and number differ between players of one size, so the rest is reused.
    const key = `${spec.label}|${[...hidden].join(',')}`;
    if (prepared.cache?.key !== key) {
      prepared.cache = undefined;
      prepared.cache = { key, pieces: await this.basePieces(prepared, spec, hidden) };
    }
    const back = views[backIndex];
    const pattern = bodyPattern(spec, 'back');
    const text = await this.playerText(
      name,
      number,
      render,
      backIndex,
      back && new BodyMap(back, pattern),
      pattern,
    );
    const built = prepared.cache.pieces.map((entry) =>
      entry.piece.kind === 'back' ? this.withOverlays(entry, text) : entry,
    );
    for (const side of ['front', 'back'] as const)
      if (!views[side === 'front' ? prepared.frontIndex : backIndex])
        notes.push(`The ${side} is not visible on the mockup, so it is a plain panel.`);
    if (built.some((b) => b.piece.kind.endsWith('sleeve') && b.piece.layers.length === 1))
      notes.push('Sleeves with no visible artwork are plain. Check them against the mockup.');
    return this.layout(
      built,
      spec.label,
      px,
      dpi,
      render.colors.map(toHex),
      notes,
      options.heading,
    );
  }

  private async basePieces(
    prepared: PreparedMockup,
    spec: SizeSpec,
    hidden: Set<number>,
  ): Promise<BuiltPiece[]> {
    const { render, views, frontIndex, backIndex, placements } = prepared;
    const { palette, colors, px } = render;
    const mainColor = colors[0];
    const front = views[frontIndex];
    const back = views[backIndex];
    const built: BuiltPiece[] = [];
    const add = async (
      label: string,
      kind: ComponentKind,
      pattern: PatternPiece,
      sampler: Sampler,
      solid: Rgb,
      overlays: NamedLayer[] = [],
    ) => {
      const rendered = await this.renderPiece(render, pattern, sampler, solid, hidden);
      const entry = {
        piece: { label, kind, layers: rendered.layers },
        pattern,
        image: rendered.image,
      };
      built.push(this.withOverlays(entry, overlays));
    };

    /** Which part of the garment a logo box sits on: 0 body, -1 / 1 the sleeve on that side. */
    const partOf = ({ view, box }: Placement) => {
      const v = views[view];
      const x = box.left + box.width / 2;
      const y = Math.round(box.top + box.height / 2);
      const quad = v.sleeves;
      const sleeveAt = (side: 'left' | 'right') => {
        const q = quad[side];
        if (!q) return false;
        const t = Math.max(0, Math.min(1, (y - q.shoulder.y) / (q.armpit.y - q.shoulder.y || 1)));
        const seam = q.shoulder.x + (q.armpit.x - q.shoulder.x) * t;
        return y < q.innerHem.y && (side === 'left' ? x < seam : x > seam);
      };
      return sleeveAt('left') ? -1 : sleeveAt('right') ? 1 : 0;
    };

    for (const side of ['front', 'back'] as const) {
      const index = side === 'front' ? frontIndex : backIndex;
      const view: GarmentView | undefined = views[index];
      const pattern = bodyPattern(spec, side);
      const map = view && new BodyMap(view, pattern);
      const logos: NamedLayer[] = [];
      if (map)
        for (const placement of placements.filter((p) => p.view === index && partOf(p) === 0)) {
          const { box, logo } = placement;
          const midX = box.left + box.width / 2;
          const midY = box.top + box.height / 2;
          const width =
            map.toPattern(box.left + box.width, midY).x - map.toPattern(box.left, midY).x;
          const height =
            map.toPattern(midX, box.top + box.height).y - map.toPattern(midX, box.top).y;
          logos.push(await this.logoLayer(logo, map.toPattern(midX, midY), width, height, px));
        }
      await add(
        side === 'front' ? 'Front Body' : 'Back Body',
        side,
        pattern,
        (x, y) => (map ? { point: map.toSource(x, y) } : null),
        mainColor,
        logos,
      );
    }

    // On the wearer's left sleeve the front half is on the left of the flat piece.
    const sleeve = sleevePattern(spec);
    const half = (view: GarmentView | undefined, side: 'left' | 'right') => {
      const quad = view?.sleeves[side];
      return quad && new SleeveMap(quad, view.hem, sleeve);
    };
    const sleeves = [
      {
        label: 'Left Sleeve',
        kind: 'left-sleeve' as const,
        halves: [
          { map: half(front, 'right'), view: frontIndex, part: 1 },
          { map: half(back, 'left'), view: backIndex, part: -1 },
        ],
      },
      {
        label: 'Right Sleeve',
        kind: 'right-sleeve' as const,
        halves: [
          { map: half(back, 'right'), view: backIndex, part: 1 },
          { map: half(front, 'left'), view: frontIndex, part: -1 },
        ],
      },
    ];
    for (const { label, kind, halves } of sleeves) {
      const l = halves[0].map ?? halves[1].map;
      const r = halves[1].map ?? halves[0].map;
      const logos: NamedLayer[] = [];
      for (const [n, { map, view, part }] of halves.entries()) {
        if (!map) continue;
        for (const p of placements.filter((q) => q.view === view && partOf(q) === part)) {
          const at = map.toPattern(p.box.left + p.box.width / 2, p.box.top + p.box.height / 2);
          const center = { x: sleeve.width / 2 + (n === 0 ? -at.x : at.x), y: at.y };
          logos.push(
            await this.logoLayer(
              p.logo,
              center,
              p.box.width * map.cmPerPixel,
              p.box.height * map.cmPerPixel,
              px,
            ),
          );
        }
      }
      await add(
        label,
        kind,
        sleeve,
        (x, y) => {
          const d = x - sleeve.width / 2;
          const side = d < 0 ? l : r;
          return side ? { point: side.toSource(Math.abs(d), y) } : null;
        },
        mainColor,
        logos,
      );
    }
    const collarColor = colors[palette.closest((front ?? back).collar.color)];
    await add('Collar Rib', 'collar', collarPattern(spec), () => null, collarColor);
    return built;
  }

  private withOverlays(entry: BuiltPiece, overlays: NamedLayer[]): BuiltPiece {
    if (!overlays.length) return entry;
    const image = { ...entry.image, data: Uint8ClampedArray.from(entry.image.data) };
    for (const layer of overlays) blend(image, layer.image, layer.left, layer.top);
    return {
      ...entry,
      image,
      piece: { ...entry.piece, layers: [...entry.piece.layers, ...overlays] },
    };
  }

  /** An uploaded logo at full print resolution, fitted inside the box drawn for it. */
  private async logoLayer(
    logo: LogoFile,
    center: Point,
    widthCm: number,
    heightCm: number,
    px: number,
  ): Promise<NamedLayer> {
    const { data, info } = await sharp(logo.path)
      .resize(Math.max(4, Math.round(widthCm * px)), Math.max(4, Math.round(heightCm * px)), {
        fit: 'inside',
      })
      .toColourspace('srgb')
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return {
      name: `Logo: ${logo.name}`,
      image: { width: info.width, height: info.height, data: new Uint8ClampedArray(data) },
      left: Math.round((center.x + BLEED_CM) * px - info.width / 2),
      top: Math.round((center.y + BLEED_CM) * px - info.height / 2),
    };
  }

  /** Separates one logo or text from the artwork and repairs the area behind it. */
  private liftMark(
    source: SourceImage,
    mask: Uint8Array,
    palette: Palette,
    mark: MockupMark,
    clean: Uint8Array,
    markIds: Uint8Array,
    id: number,
  ): { box: Box; color: Rgb; pad: number } | null {
    const { width, height, rgb } = source;
    const pad = Math.max(6, Math.round((mark.box.y2 - mark.box.y1) * height * 0.08));
    let x0 = Math.max(0, Math.round(mark.box.x1 * width) - pad);
    let y0 = Math.max(0, Math.round(mark.box.y1 * height) - pad);
    let x1 = Math.min(width, Math.round(mark.box.x2 * width) + pad);
    let y1 = Math.min(height, Math.round(mark.box.y2 * height) + pad);
    if (mark.role === 'logo')
      [x0, y0, x1, y1] = this.fitBox(source, palette, [x0, y0, x1, y1], width * 0.07);
    const w = x1 - x0;
    const h = y1 - y0;
    if (w < 6 || h < 6) return null;
    const labels = new Uint8Array(w * h);
    const inside = new Float64Array(palette.colors.length);
    const ring = new Float64Array(palette.colors.length);
    let ringTotal = 0;
    for (let y = 0; y < h; y += 1)
      for (let x = 0; x < w; x += 1) {
        const p = (y + y0) * width + x + x0;
        const k = palette.index(rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2]);
        labels[y * w + x] = k;
        if (!mask[p]) continue;
        inside[k] += 1;
        if (x < 3 || y < 3 || x >= w - 3 || y >= h - 3) {
          ring[k] += 1;
          ringTotal += 1;
        }
      }
    const ringColor = ring.indexOf(Math.max(...ring));
    const plain = ring[ringColor] / Math.max(1, ringTotal) > 0.8;

    let selected = new Uint8Array(w * h);
    let color: number;
    if (plain) {
      for (let i = 0; i < selected.length; i += 1) selected[i] = labels[i] === ringColor ? 0 : 1;
      this.dropEdgeShapes(selected, labels, w, h);
      inside[ringColor] = 0;
      color = inside.indexOf(Math.max(...inside));
    } else {
      // Text over busy artwork: its fill is the colour that hardly occurs around it.
      const around = new Float64Array(palette.colors.length);
      for (let y = Math.max(0, y0 - h); y < Math.min(height, y1 + h); y += 2)
        for (let x = Math.max(0, x0 - 20); x < Math.min(width, x1 + 20); x += 2) {
          const p = y * width + x;
          if (!mask[p] || (x >= x0 && x < x1 && y >= y0 && y < y1)) continue;
          around[palette.index(rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2])] += 1;
        }
      color = -1;
      let best = 0;
      const area = w * h;
      const aroundTotal = around.reduce((a, b) => a + b, 1);
      inside.forEach((n, k) => {
        const score = n / area / (around[k] / aroundTotal + 0.02);
        if (n / area > 0.04 && score > best) {
          best = score;
          color = k;
        }
      });
      if (color < 0 || best < 3) return null;
      const seed = labels.map((k) => (k === color ? 1 : 0));
      const outline = Math.max(2, Math.round(h * 0.09));
      const darkest = palette.colors
        .map((c, k) => ({ k, v: c[0] + c[1] + c[2] }))
        .sort((a, b) => a.v - b.v)[0].k;
      const grown = this.grow(seed, w, h, outline);
      selected = grown.map((v, i) => (v && (seed[i] || labels[i] === darkest) ? 1 : 0));
    }
    const count = selected.reduce((a, b) => a + b, 0);
    if (count < 20) return null;

    // Repair: every covered pixel takes the nearest artwork colour outside the mark.
    const hole = this.grow(selected, w, h, plain ? 2 : 3);
    const queue: number[] = [];
    const filled = new Int16Array(w * h).fill(-1);
    for (let i = 0; i < hole.length; i += 1)
      if (!hole[i]) {
        filled[i] = plain ? ringColor : labels[i];
        queue.push(i);
      }
    for (let q = 0; q < queue.length; q += 1) {
      const i = queue[q];
      const x = i % w;
      for (const n of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w])
        if (n >= 0 && n < filled.length && filled[n] < 0) {
          filled[n] = filled[i];
          queue.push(n);
        }
    }
    for (let i = 0; i < hole.length; i += 1) {
      const p = (Math.floor(i / w) + y0) * width + (i % w) + x0;
      if (selected[i]) markIds[p] = id;
      if (!hole[i]) continue;
      const c = palette.colors[Math.max(0, filled[i])];
      clean.set(c, p * 3);
    }
    return { box: { left: x0, top: y0, width: w, height: h }, color: palette.colors[color], pad };
  }

  /**
   * Expands a box that cut through a badge until the whole badge is inside. Shapes that continue
   * far beyond the box are background artwork and are not followed.
   */
  private fitBox(
    { width, height, rgb }: SourceImage,
    palette: Palette,
    [x0, y0, x1, y1]: [number, number, number, number],
    limit: number,
  ): [number, number, number, number] {
    const reach = Math.round(limit);
    const left = Math.max(0, x0 - reach);
    const top = Math.max(0, y0 - reach);
    const right = Math.min(width, x1 + reach);
    const bottom = Math.min(height, y1 + reach);
    const w = right - left;
    const color = (x: number, y: number) => {
      const p = (y * width + x) * 3;
      return palette.index(rgb[p], rgb[p + 1], rgb[p + 2]);
    };
    const border: Array<[number, number]> = [];
    for (let x = x0; x < x1; x += 1) border.push([x, y0], [x, y1 - 1]);
    for (let y = y0; y < y1; y += 1) border.push([x0, y], [x1 - 1, y]);
    const counts = new Map<number, number>();
    for (const [x, y] of border) counts.set(color(x, y), (counts.get(color(x, y)) ?? 0) + 1);
    const background = [...counts].sort((a, b) => b[1] - a[1])[0][0];

    const box: [number, number, number, number] = [x0, y0, x1, y1];
    const seen = new Uint8Array(w * (bottom - top));
    for (const [sx, sy] of border) {
      const start = (sy - top) * w + sx - left;
      if (seen[start] || color(sx, sy) === background) continue;
      seen[start] = 1;
      const members = [start];
      const found = [sx, sy, sx + 1, sy + 1];
      let endless = false;
      for (let k = 0; k < members.length; k += 1) {
        const x = (members[k] % w) + left;
        const y = Math.floor(members[k] / w) + top;
        if (x === left || y === top || x === right - 1 || y === bottom - 1) {
          endless = true;
          continue;
        }
        found[0] = Math.min(found[0], x);
        found[1] = Math.min(found[1], y);
        found[2] = Math.max(found[2], x + 1);
        found[3] = Math.max(found[3], y + 1);
        for (const q of [members[k] - 1, members[k] + 1, members[k] - w, members[k] + w]) {
          if (seen[q] || color((q % w) + left, Math.floor(q / w) + top) === background) continue;
          seen[q] = 1;
          members.push(q);
        }
      }
      if (endless) continue;
      box[0] = Math.max(0, Math.min(box[0], found[0] - 3));
      box[1] = Math.max(0, Math.min(box[1], found[1] - 3));
      box[2] = Math.min(width, Math.max(box[2], found[2] + 3));
      box[3] = Math.min(height, Math.max(box[3], found[3] + 3));
    }
    return box;
  }

  /**
   * Artwork running through the box border is background, not part of the mark. Only the same
   * colour is followed, so lettering that touches it through its outline is still lifted.
   */
  private dropEdgeShapes(selected: Uint8Array, labels: Uint8Array, w: number, h: number) {
    const stack: number[] = [];
    const drop = (i: number, label: number) => {
      if (!selected[i] || labels[i] !== label) return;
      selected[i] = 0;
      stack.push(i);
    };
    for (let x = 0; x < w; x += 1) {
      drop(x, labels[x]);
      drop((h - 1) * w + x, labels[(h - 1) * w + x]);
    }
    for (let y = 0; y < h; y += 1) {
      drop(y * w, labels[y * w]);
      drop(y * w + w - 1, labels[y * w + w - 1]);
    }
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      if (x > 0) drop(i - 1, labels[i]);
      if (x < w - 1) drop(i + 1, labels[i]);
      if (i >= w) drop(i - w, labels[i]);
      if (i < w * (h - 1)) drop(i + w, labels[i]);
    }
  }

  private grow(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
    let current = mask;
    for (let step = 0; step < radius; step += 1) {
      const next = Uint8Array.from(current);
      for (let i = 0; i < current.length; i += 1) {
        if (!current[i]) continue;
        const x = i % w;
        if (x > 0) next[i - 1] = 1;
        if (x < w - 1) next[i + 1] = 1;
        if (i >= w) next[i - w] = 1;
        if (i < w * (h - 1)) next[i + w] = 1;
      }
      current = next;
    }
    return current;
  }

  /** Sharp replacement name and number, matching the position and colour on the mockup. */
  private async playerText(
    name: string | undefined,
    number: string | undefined,
    { marks, colors, palette, px }: RenderContext,
    backIndex: number,
    map: BodyMap | undefined,
    pattern: PatternPiece,
  ): Promise<NamedLayer[]> {
    const overlays: NamedLayer[] = [];
    const items = [
      { role: 'player-name', value: name, y: 0.16, height: 6.5, label: 'Name' },
      {
        role: 'player-number',
        value: number,
        y: 0.42,
        height: 24,
        label: 'Number',
      },
    ] as const;
    for (const item of items) {
      if (!item.value) continue;
      const index = marks.findIndex((m) => m.role === item.role && m.view === backIndex);
      const mark = marks[index];
      let center: Point = { x: pattern.width / 2, y: pattern.height * item.y };
      let height: number = item.height;
      let color: Rgb = colors.length > 1 ? colors[1] : [255, 255, 255];
      if (mark && map) {
        const { box } = mark;
        const a = map.toPattern(box.left + box.width / 2, box.top);
        const b = map.toPattern(box.left + box.width / 2, box.top + box.height);
        // Centre on the garment: mockup text is centred even when a detected box is not.
        center = { x: pattern.width / 2, y: (a.y + b.y) / 2 };
        height = (b.y - a.y) * 0.88;
        color = colors[palette.closest(mark.color)];
      }
      const text = item.value.toUpperCase();
      const size = 400;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.max(1, text.length) * size}" height="${size * 1.6}"><text x="${size * 0.1}" y="${size * 1.2}" font-family="${escapeXml(env.jerseyFont)}" font-weight="bold" font-size="${size}" letter-spacing="${size * 0.04}" fill="${toHex(color)}">${escapeXml(text)}</text></svg>`;
      const trimmed = await sharp(Buffer.from(svg)).trim().toBuffer({ resolveWithObject: true });
      const ratio = trimmed.info.width / trimmed.info.height;
      const width = Math.min(height * ratio, pattern.width * 0.66);
      height = Math.min(height, (width / ratio) * 1.25);
      const { data, info } = await sharp(trimmed.data)
        .resize(Math.round(width * px), Math.round(height * px), { fit: 'fill' })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      overlays.push({
        name: `${item.label}: ${text}`,
        image: { width: info.width, height: info.height, data: new Uint8ClampedArray(data) },
        left: Math.round((center.x + BLEED_CM) * px - info.width / 2),
        top: Math.round((center.y + BLEED_CM) * px - info.height / 2),
      });
    }
    return overlays;
  }

  private async renderPiece(
    r: RenderContext,
    pattern: PatternPiece,
    sampler: Sampler,
    solid: Rgb,
    hiddenMarks: Set<number>,
  ): Promise<{ layers: NamedLayer[]; image: RgbaImage }> {
    const { px, source, upscale } = r;
    const width = Math.round((pattern.width + BLEED_CM * 2) * px);
    const height = Math.round((pattern.height + BLEED_CM * 2) * px);
    const total = width * height;
    const shape = await rasterize(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><g transform="scale(${px}) translate(${BLEED_CM} ${BLEED_CM})"><path d="${pattern.path}" fill="#000" stroke="#000" stroke-width="${BLEED_CM * 2}" stroke-linejoin="round"/></g></svg>`,
    );
    const layers: NamedLayer[] = [];
    const push = (name: string, image: RgbaImage) => {
      const layer = cropLayer(name, image);
      if (layer) layers.push(layer);
    };
    const blank = (): RgbaImage => ({ width, height, data: new Uint8ClampedArray(total * 4) });
    const paintSolid = (name: string, color: Rgb) => {
      const image = blank();
      for (let i = 0; i < total; i += 1) {
        image.data.set(color, i * 4);
        image.data[i * 4 + 3] = shape.data[i * 4 + 3];
      }
      push(name, image);
    };

    if (!sampler(pattern.width / 2, pattern.height / 2)) {
      paintSolid(`${colorName(solid)} (base)`, solid);
    } else {
      const W = source.width * upscale;
      const H = source.height * upscale;
      const labels = new Uint8Array(total);
      const photo = r.flat ? null : blank();
      const markRgb = new Map<number, RgbaImage>();
      const rgb: Rgb = [0, 0, 0];
      const read = (image: Uint8Array, x: number, y: number) => {
        const fx = Math.max(0, Math.min(W - 1.001, x * upscale));
        const fy = Math.max(0, Math.min(H - 1.001, y * upscale));
        const ix = Math.floor(fx);
        const iy = Math.floor(fy);
        const tx = fx - ix;
        const ty = fy - iy;
        const a = (iy * W + ix) * 3;
        const b = a + W * 3;
        for (let c = 0; c < 3; c += 1)
          rgb[c] =
            (image[a + c] * (1 - tx) + image[a + 3 + c] * tx) * (1 - ty) +
            (image[b + c] * (1 - tx) + image[b + 3 + c] * tx) * ty;
      };
      const ids = r.markIds;
      for (let y = 0, i = 0; y < height; y += 1)
        for (let x = 0; x < width; x += 1, i += 1) {
          if (!shape.data[i * 4 + 3]) continue;
          const { point } = sampler(x / px - BLEED_CM, y / px - BLEED_CM)!;
          read(r.clean, point.x, point.y);
          labels[i] = r.palette.index(rgb[0] | 0, rgb[1] | 0, rgb[2] | 0);
          if (photo) {
            photo.data.set(rgb, i * 4);
            photo.data[i * 4 + 3] = shape.data[i * 4 + 3];
          }
          // Smooth the mark outline: a pixel belongs to it when most of its neighbourhood does.
          const mx = Math.floor(point.x - 0.5);
          const my = Math.floor(point.y - 0.5);
          const p = my * source.width + mx;
          if (p < 0 || p + source.width + 1 >= ids.length) continue;
          const id = ids[p] || ids[p + 1] || ids[p + source.width] || ids[p + source.width + 1];
          if (!id || hiddenMarks.has(id)) continue;
          const tx = point.x - 0.5 - mx;
          const ty = point.y - 0.5 - my;
          const cover =
            (ids[p] ? (1 - tx) * (1 - ty) : 0) +
            (ids[p + 1] ? tx * (1 - ty) : 0) +
            (ids[p + source.width] ? (1 - tx) * ty : 0) +
            (ids[p + source.width + 1] ? tx * ty : 0);
          if (cover < 0.35) continue;
          read(r.original, point.x, point.y);
          let image = markRgb.get(id);
          if (!image) {
            image = blank();
            markRgb.set(id, image);
          }
          // Small badges keep their own shades; flattening would destroy fine lettering.
          if (r.flat && r.marks[id - 1].role !== 'logo') {
            const k = r.palette.index(rgb[0] | 0, rgb[1] | 0, rgb[2] | 0);
            image.data.set(r.colors[k], i * 4);
          } else image.data.set(rgb, i * 4);
          image.data[i * 4 + 3] = Math.min(255, ((cover - 0.35) / 0.3) * 255);
        }

      if (photo) push('Artwork', photo);
      else {
        this.removeSpecks(labels, shape, width, height, Math.round(px * px * 0.035));
        const counts = new Float64Array(r.colors.length);
        for (let i = 0; i < total; i += 1) if (shape.data[i * 4 + 3]) counts[labels[i]] += 1;
        const order = [...counts.keys()]
          .filter((k) => counts[k])
          .sort((a, b) => counts[b] - counts[a]);
        const rank = new Uint8Array(r.colors.length);
        order.forEach((k, n) => {
          rank[k] = n;
        });
        order.forEach((k, n) => {
          const label = colorName(r.colors[k]);
          const name = layers.some((l) => l.name.startsWith(label)) ? `${label} ${n + 1}` : label;
          if (n === 0) return paintSolid(`${name} (base)`, r.colors[k]);
          // Each colour also runs under the ones above it, so no gaps show between them.
          const image = blank();
          for (let i = 0; i < total; i += 1) {
            if (!shape.data[i * 4 + 3]) continue;
            const x = i % width;
            let own = false;
            let cover = 0;
            let seen = 0;
            for (let dy = -1; dy <= 1; dy += 1)
              for (let dx = -1; dx <= 1; dx += 1) {
                const q = i + dy * width + dx;
                if (q < 0 || q >= total || x + dx < 0 || x + dx >= width) continue;
                if (!shape.data[q * 4 + 3]) continue;
                seen += 1;
                if (rank[labels[q]] >= n) cover += 1;
                if (labels[q] === k) own = true;
              }
            if (!own) continue;
            image.data.set(r.colors[k], i * 4);
            image.data[i * 4 + 3] = (cover / seen) * shape.data[i * 4 + 3];
          }
          push(name, image);
          return undefined;
        });
      }
      for (const [id, image] of markRgb) push(`Logo/Text: ${r.marks[id - 1].name}`, image);
    }

    const image = blank();
    for (const layer of layers) blend(image, layer.image, layer.left, layer.top);
    return { layers, image };
  }

  /** Merges tiny islands (fabric glints, JPEG noise) into the colour around them. */
  private removeSpecks(
    labels: Uint8Array,
    shape: RgbaImage,
    width: number,
    height: number,
    minimum: number,
  ) {
    const seen = new Uint8Array(labels.length);
    for (let start = 0; start < labels.length; start += 1) {
      if (seen[start] || !shape.data[start * 4 + 3]) continue;
      const own = labels[start];
      const members = [start];
      seen[start] = 1;
      const neighbours = new Map<number, number>();
      for (let k = 0; k < members.length; k += 1) {
        const p = members[k];
        const x = p % width;
        for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) {
          if (q < 0 || q >= width * height || !shape.data[q * 4 + 3]) continue;
          if (labels[q] !== own) neighbours.set(labels[q], (neighbours.get(labels[q]) ?? 0) + 1);
          else if (!seen[q]) {
            seen[q] = 1;
            members.push(q);
          }
        }
      }
      if (members.length >= minimum || !neighbours.size) continue;
      const [target] = [...neighbours].sort((a, b) => b[1] - a[1])[0];
      for (const p of members) labels[p] = target;
    }
  }

  private async layout(
    built: BuiltPiece[],
    size: string,
    px: number,
    dpi: number,
    colors: string[],
    notes: string[],
    heading?: string,
  ): Promise<MockupCutoutResult> {
    const cm = (value: number) => Math.round(value * px);
    const rows = [built.slice(0, 2), built.slice(2, 4), built.slice(4)];
    const rowWidth = (row: typeof built) =>
      row.reduce((sum, b) => sum + b.image.width, 0) + cm(GAP_CM) * (row.length - 1);
    const width = Math.max(...rows.map(rowWidth)) + cm(GAP_CM) * 2;
    let y = cm(GAP_CM);
    const boxes: Box[] = [];
    for (const row of rows) {
      let x = Math.round((width - rowWidth(row)) / 2);
      for (const { image } of row) {
        boxes.push({ left: x, top: y, width: image.width, height: image.height });
        x += image.width + cm(GAP_CM);
      }
      y += Math.max(...row.map((b) => b.image.height)) + cm(LABEL_CM + GAP_CM);
    }
    const height = y;

    const sheet: RgbaImage = {
      width,
      height,
      data: new Uint8ClampedArray(width * height * 4).fill(255),
    };
    built.forEach((b, i) => blend(sheet, b.image, boxes[i].left, boxes[i].top));

    const text = built
      .map(({ piece, pattern }, i) => {
        const box = boxes[i];
        return `<text x="${box.left + box.width / 2}" y="${box.top + box.height + cm(1.4)}" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="${cm(1.1)}" fill="#444">${escapeXml(`${piece.label.toUpperCase()}  |  ${size}  |  ${pattern.width} x ${pattern.height} cm${heading ? `  |  ${heading}` : ''}`)}</text>`;
      })
      .join('');
    const lines = built
      .map(
        ({ pattern }, i) =>
          `<g transform="translate(${boxes[i].left} ${boxes[i].top}) scale(${px}) translate(${BLEED_CM} ${BLEED_CM})"><path d="${pattern.path}" fill="none" stroke="#8c8c8c" stroke-width="0.07"/></g>`,
      )
      .join('');
    const svg = (content: string) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${content}</svg>`;
    const [annotation, cutLines] = await Promise.all([
      rasterize(svg(text)).then((image) => cropLayer('Labels', image)),
      rasterize(svg(lines)),
    ]);
    blend(sheet, cutLines, 0, 0);
    if (annotation) blend(sheet, annotation.image, annotation.left, annotation.top);

    const sheetPng = await sharp(
      Buffer.from(sheet.data.buffer, sheet.data.byteOffset, sheet.data.byteLength),
      { raw: { width, height, channels: 4 }, limitInputPixels: false },
    )
      .removeAlpha()
      .withMetadata({ density: dpi })
      .png()
      .toBuffer();

    return {
      sheetPng,
      pieces: built.map((b) => b.piece),
      cutLines,
      colors,
      notes,
      extraction: {
        width,
        height,
        sheet,
        layered: true,
        pieces: built.map((b, index) => ({
          index,
          box: boxes[index],
          areaRatio: (boxes[index].width * boxes[index].height) / (width * height),
          image: b.image,
        })),
        annotations: annotation
          ? {
              box: {
                left: annotation.left,
                top: annotation.top,
                width: annotation.image.width,
                height: annotation.image.height,
              },
              image: annotation.image,
            }
          : undefined,
      },
    };
  }
}

export const mockupCutoutService = new MockupCutoutService();
