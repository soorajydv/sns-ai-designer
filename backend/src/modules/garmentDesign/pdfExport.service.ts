import type { PDFFont, PDFImage, PDFPage } from 'pdf-lib';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import sharp from 'sharp';
import type { ExtractionResult, RgbaImage } from './cutoutExtraction.service';
import type { PieceLayerSpec } from './psdExport.service';

export interface PdfBuildInput {
  title: string;
  garmentType: string;
  orderReference?: string | null;
  prompt: string;
  version: number;
  generatedAt: Date;
  extraction: ExtractionResult;
  pieces: PieceLayerSpec[];
  sheetPng: Buffer;
  originalImagePath: string;
}

/** Pages are A4, so full-size panels are reduced to about 250 DPI at that size. */
const PAGE_PIXELS = { width: 2600, height: 2600, fit: 'inside', withoutEnlargement: true } as const;
const A4: [number, number] = [595.28, 841.89];
const MARGIN = 36;
const INK = rgb(0.13, 0.15, 0.12);
const MUTED = rgb(0.45, 0.47, 0.43);
const WARN = rgb(0.7, 0.42, 0.1);

/** Standard PDF fonts only cover Latin-1; replace anything else so printing never fails. */
function safe(text: string): string {
  return text.replace(/[^\x20-\x7e\xa0-\xff\n]/g, '?');
}

function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of safe(text).split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) line = candidate;
      else {
        if (line) lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  return lines;
}

async function rgbaToPng(image: RgbaImage): Promise<Buffer> {
  return sharp(Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength), {
    raw: { width: image.width, height: image.height, channels: 4 },
  })
    .resize(PAGE_PIXELS)
    .png()
    .toBuffer();
}

export class PdfExportService {
  async build(input: PdfBuildInput): Promise<Buffer> {
    const pdf = await PDFDocument.create();
    pdf.setTitle(safe(`${input.title} - cutting sheet v${input.version}`));
    pdf.setSubject('Garment cutout sheet for printing');
    pdf.setProducer('Garment Studio');
    pdf.setCreationDate(input.generatedAt);
    const regular = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

    const header = (page: PDFPage, heading: string, sub: string) => {
      const { width, height } = page.getSize();
      page.drawText(safe(heading), {
        x: MARGIN,
        y: height - MARGIN - 14,
        size: 15,
        font: bold,
        color: INK,
      });
      page.drawText(safe(sub), {
        x: MARGIN,
        y: height - MARGIN - 30,
        size: 9,
        font: regular,
        color: MUTED,
      });
      page.drawLine({
        start: { x: MARGIN, y: height - MARGIN - 40 },
        end: { x: width - MARGIN, y: height - MARGIN - 40 },
        thickness: 0.6,
        color: rgb(0.85, 0.86, 0.83),
      });
    };
    const footer = (page: PDFPage, text: string) => {
      page.drawText(safe(text), {
        x: MARGIN,
        y: MARGIN - 14,
        size: 7.5,
        font: regular,
        color: MUTED,
      });
    };
    const drawFitted = (page: PDFPage, image: PDFImage, top = 60, bottom = 20) => {
      const { width, height } = page.getSize();
      const boxW = width - MARGIN * 2;
      const boxH = height - MARGIN * 2 - top - bottom;
      const scale = Math.min(boxW / image.width, boxH / image.height);
      const w = image.width * scale;
      const h = image.height * scale;
      page.drawImage(image, {
        x: MARGIN + (boxW - w) / 2,
        y: MARGIN + bottom + (boxH - h) / 2,
        width: w,
        height: h,
      });
    };
    const pageFor = (w: number, h: number) => pdf.addPage(w >= h ? [A4[1], A4[0]] : A4);

    const meta = [
      input.garmentType,
      input.orderReference ? `Order ${input.orderReference}` : '',
      `Version ${input.version}`,
      input.generatedAt.toISOString().slice(0, 10),
    ]
      .filter(Boolean)
      .join('  |  ');
    const disclaimer =
      'AI-generated visual handoff. Verify sizes, seam allowance and grading with the tailor before cutting.';

    // 1. Full sheet.
    const sheetImage = await pdf.embedPng(
      await sharp(input.sheetPng, { limitInputPixels: false }).resize(PAGE_PIXELS).png().toBuffer(),
    );
    const sheetPage = pageFor(sheetImage.width, sheetImage.height);
    header(sheetPage, `${input.title} - Cutting Sheet`, meta);
    drawFitted(sheetPage, sheetImage);
    footer(sheetPage, disclaimer);

    // 2. One page per cutout piece so each can be printed on its own.
    const printable = input.extraction.pieces
      .map((piece, i) => ({ piece, spec: input.pieces[i] }))
      .filter(({ spec }) => spec?.kind !== 'notes' && spec?.kind !== 'overview');
    for (const [n, { piece, spec }] of printable.entries()) {
      const image = await pdf.embedPng(await rgbaToPng(piece.image));
      const page = pageFor(piece.image.width, piece.image.height);
      header(
        page,
        spec?.label ?? `Piece ${n + 1}`,
        `${input.title}  |  Piece ${n + 1} of ${printable.length}  |  ${piece.image.width} x ${piece.image.height} px`,
      );
      if (spec?.reviewRequired !== false) {
        const { width, height } = page.getSize();
        const note = 'Needs review';
        page.drawText(note, {
          x: width - MARGIN - bold.widthOfTextAtSize(note, 9),
          y: height - MARGIN - 14,
          size: 9,
          font: bold,
          color: WARN,
        });
      }
      drawFitted(page, image);
      footer(page, disclaimer);
    }

    // 3. Production brief, exactly as supplied.
    const briefPage = pdf.addPage(A4);
    header(briefPage, 'Production brief', meta);
    const lines = wrap(input.prompt, regular, 10, A4[0] - MARGIN * 2);
    let y = A4[1] - MARGIN - 64;
    for (const line of lines) {
      if (y < MARGIN + 20) break;
      briefPage.drawText(line, { x: MARGIN, y, size: 10, font: regular, color: INK });
      y -= 14;
    }
    if (printable.length) {
      y -= 12;
      briefPage.drawText('Pieces', { x: MARGIN, y, size: 11, font: bold, color: INK });
      y -= 16;
      for (const [n, { spec }] of printable.entries()) {
        if (y < MARGIN + 20) break;
        const status = spec?.reviewRequired === false ? 'confirmed' : 'needs review';
        briefPage.drawText(safe(`${n + 1}. ${spec?.label ?? `Piece ${n + 1}`} - ${status}`), {
          x: MARGIN,
          y,
          size: 10,
          font: regular,
          color: spec?.reviewRequired === false ? INK : WARN,
        });
        y -= 14;
      }
    }
    footer(briefPage, disclaimer);

    // 4. Original mockup for comparison.
    const originalPng = await sharp(input.originalImagePath)
      .rotate()
      .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
      .png()
      .toBuffer();
    const originalImage = await pdf.embedPng(originalPng);
    const originalPage = pageFor(originalImage.width, originalImage.height);
    header(originalPage, 'Original mockup (reference)', meta);
    drawFitted(originalPage, originalImage);
    footer(originalPage, 'Reference only. Print from the cutting sheet or the piece pages.');

    return Buffer.from(await pdf.save());
  }
}

export const pdfExportService = new PdfExportService();
