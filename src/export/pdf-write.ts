// SVG pages to a PDF with every letter in it (#720): the font files are asked for only when a page has letters the
// PDF's own Helvetica lacks. When they cannot be had, or lack a letter too, the PDF is still made, the letter is
// written without its accent or as ?, and `missing` names it so the person can be told.

import { lettersOutside, svgsToPdf } from './pdf.ts';
import type { PdfFonts } from './pdf-font.ts';

export interface WrittenPdf { bytes: Uint8Array; missing: string[] }

export async function writePdf(svgs: string[], title: string, load: () => Promise<PdfFonts>): Promise<WrittenPdf> {
  let fonts: PdfFonts | undefined;
  if (lettersOutside(svgs).length) { try { fonts = await load(); } catch { /* offline, or a build without the font: said by `missing` */ } }
  const missing: string[] = [];
  return { bytes: svgsToPdf(svgs, { title, fonts, missing }), missing };
}
