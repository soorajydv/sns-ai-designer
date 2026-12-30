import type { Layer, Psd } from 'ag-psd';
import { readPsd, writePsdBuffer } from 'ag-psd';
import sharp from 'sharp';
import type { ComponentKind } from './garmentDesign.constants';
import type { ExtractionResult, RgbaImage } from './cutoutExtraction.service';
import type { NamedLayer } from './mockupCutout.service';

export interface PieceLayerSpec {
  label: string;
  kind: ComponentKind;
  reviewRequired: boolean;
}

export interface PsdBuildInput {
  title: string;
  version: number;
  dpi: number;
  extraction: ExtractionResult;
  pieces: PieceLayerSpec[]; // aligned with extraction.pieces
  originalImagePath: string;
  /** Editable colour, logo and text layers for each piece, plus the cutting outlines. */
  artwork?: { layers: NamedLayer[][]; cutLines: RgbaImage };
}

const OVERVIEW_KINDS: ComponentKind[] = ['overview'];
const NOTE_KINDS: ComponentKind[] = ['notes'];

function solidImage(width: number, height: number, rgb = 255): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  data.fill(rgb);
  return { width, height, data };
}

function imageLayer(
  name: string,
  image: RgbaImage,
  left = 0,
  top = 0,
  extra: Partial<Layer> = {},
): Layer {
  return {
    name,
    left,
    top,
    right: left + image.width,
    bottom: top + image.height,
    imageData: image,
    ...extra,
  };
}

function uniqueNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    return count === 1 ? name : `${name} ${count}`;
  });
}

function countLeafLayers(layers: Layer[] | undefined): number {
  return (layers ?? []).reduce(
    (sum, layer) => sum + (layer.children ? countLeafLayers(layer.children) : 1),
    0,
  );
}

export class PsdExportService {
  /**
   * Layer stack (top to bottom), named so a printer or tailor can find pieces quickly:
   *   Original Reference (hidden) › Labels & Notes › Finished Overview › Cutout Pieces
   *   › AI Sheet (flattened) › Paper
   * Pieces flagged for review get an orange layer colour; confirmed pieces are green.
   */
  async build(input: PsdBuildInput): Promise<Buffer> {
    const { extraction } = input;
    const { width, height } = extraction;

    const original = await sharp(input.originalImagePath)
      .rotate()
      .resize(width, height, { fit: 'inside', withoutEnlargement: false })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const originalImage: RgbaImage = {
      width: original.info.width,
      height: original.info.height,
      data: new Uint8ClampedArray(original.data),
    };

    const names = uniqueNames(input.pieces.map((piece) => piece.label));
    const pieceLayers = extraction.pieces.map((piece, i) => {
      const spec = input.pieces[i];
      const artwork = input.artwork?.layers[i];
      if (artwork?.length) {
        const layerNames = uniqueNames(artwork.map((layer) => layer.name));
        return {
          kind: spec?.kind ?? 'other',
          layer: {
            name: names[i] ?? `Piece ${i + 1}`,
            opened: false,
            layerColor: spec?.reviewRequired === false ? ('green' as const) : ('orange' as const),
            children: artwork.map((layer, n) =>
              imageLayer(
                layerNames[n],
                layer.image,
                piece.box.left + layer.left,
                piece.box.top + layer.top,
              ),
            ),
          } satisfies Layer,
        };
      }
      return {
        kind: spec?.kind ?? 'other',
        layer: imageLayer(
          names[i] ?? `Piece ${i + 1}`,
          piece.image,
          piece.box.left,
          piece.box.top,
          {
            layerColor: spec?.reviewRequired === false ? 'green' : 'orange',
          },
        ),
      };
    });
    const cutouts = pieceLayers.filter(
      (p) => !OVERVIEW_KINDS.includes(p.kind) && !NOTE_KINDS.includes(p.kind),
    );
    const overview = pieceLayers.filter((p) => OVERVIEW_KINDS.includes(p.kind));
    const notes = pieceLayers.filter((p) => NOTE_KINDS.includes(p.kind));

    // ag-psd lists children bottom-first.
    const children: Layer[] = [
      imageLayer('Paper (white)', solidImage(width, height), 0, 0, {
        protected: { all: true },
      }),
      imageLayer(
        input.artwork ? 'Cutting Sheet (flattened)' : 'AI Cutting Sheet (flattened)',
        extraction.sheet,
        0,
        0,
        {
          hidden: extraction.layered,
          layerColor: 'gray',
        },
      ),
    ];
    if (cutouts.length) {
      children.push({
        name: 'Cutout Pieces',
        opened: true,
        children: cutouts.map((p) => p.layer).reverse(),
      });
    }
    if (input.artwork) children.push(imageLayer('Cut Lines', input.artwork.cutLines));
    if (overview.length) {
      children.push({
        name: 'Finished Overview',
        opened: true,
        children: overview.map((p) => p.layer),
      });
    }
    const noteLayers = notes.map((p) => p.layer);
    if (extraction.annotations) {
      const { box, image } = extraction.annotations;
      noteLayers.push(imageLayer('Labels & Notes', image, box.left, box.top));
    }
    if (noteLayers.length) {
      children.push({ name: 'Labels & Notes', opened: false, children: noteLayers });
    }
    children.push({
      name: 'Original Reference',
      hidden: true,
      opened: false,
      children: [
        imageLayer(
          'Original Mockup',
          originalImage,
          Math.round((width - originalImage.width) / 2),
          Math.round((height - originalImage.height) / 2),
        ),
      ],
    });

    const psd: Psd = {
      width,
      height,
      imageData: extraction.sheet,
      children,
      imageResources: {
        resolutionInfo: {
          horizontalResolution: input.dpi,
          horizontalResolutionUnit: 'PPI',
          widthUnit: 'Inches',
          verticalResolution: input.dpi,
          verticalResolutionUnit: 'PPI',
          heightUnit: 'Inches',
        },
      },
    };
    const buffer = Buffer.from(writePsdBuffer(psd, { generateThumbnail: false }));

    // Read the file back so a broken PSD never reaches a printer.
    const parsed = readPsd(buffer, {
      skipLayerImageData: true,
      skipCompositeImageData: true,
      skipThumbnail: true,
    });
    if (
      parsed.width !== width ||
      parsed.height !== height ||
      countLeafLayers(parsed.children) !== countLeafLayers(children)
    ) {
      throw new Error('PSD validation failed: the layer manifest does not match the output.');
    }
    return buffer;
  }
}

export const psdExportService = new PsdExportService();
