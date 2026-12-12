import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readPsd, writePsdBuffer } from 'ag-psd';
import sharp from 'sharp';
import { env } from '../../config/env';
import type { GarmentDesignDocument } from './garmentDesign.model';

async function getLayerPixels(image: Buffer) {
  const { data, info } = await sharp(image)
    .rotate()
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    width: info.width,
    height: info.height,
    data: new Uint8ClampedArray(data),
  };
}

export class PsdExportService {
  async create(design: GarmentDesignDocument, originalImagePath: string, generatedImage: Buffer) {
    await mkdir(env.uploadDir, { recursive: true });
    const previewFilename = `${randomUUID()}-cutting-sheet.png`;
    const psdFilename = `${randomUUID()}-cutting-sheet.psd`;
    const previewPath = path.resolve(env.uploadDir, previewFilename);
    const psdPath = path.resolve(env.uploadDir, psdFilename);

    const sheetLayer = await getLayerPixels(generatedImage);
    const originalImage = await sharp(originalImagePath)
      .rotate()
      .resize(sheetLayer.width, sheetLayer.height, {
        fit: 'contain',
        background: { r: 255, g: 255, b: 255, alpha: 0 },
      })
      .ensureAlpha()
      .raw()
      .toBuffer();

    const originalLayer = {
      data: new Uint8ClampedArray(originalImage),
      width: sheetLayer.width,
      height: sheetLayer.height,
    };
    const psdBuffer = writePsdBuffer({
      width: sheetLayer.width,
      height: sheetLayer.height,
      imageData: sheetLayer,
      children: [
        {
          name: 'Tailor Cutting Sheet (AI generated)',
          top: 0,
          left: 0,
          bottom: sheetLayer.height,
          right: sheetLayer.width,
          imageData: sheetLayer,
        },
        {
          name: 'Original Jersey Mockup (reference)',
          hidden: true,
          top: 0,
          left: 0,
          bottom: originalLayer.height,
          right: originalLayer.width,
          imageData: originalLayer,
        },
      ],
    });

    const parsedPsd = readPsd(psdBuffer, {
      skipLayerImageData: true,
      skipCompositeImageData: true,
      skipThumbnail: true,
    });
    if (parsedPsd.children?.length !== 2 || parsedPsd.width !== sheetLayer.width) {
      throw new Error('PSD validation failed: expected editable sheet and source layers.');
    }

    await Promise.all([writeFile(previewPath, generatedImage), writeFile(psdPath, psdBuffer)]);
    return {
      previewFilename,
      psdFilename,
      width: sheetLayer.width,
      height: sheetLayer.height,
      previewPath,
      psdPath,
    };
  }
}

export const psdExportService = new PsdExportService();
