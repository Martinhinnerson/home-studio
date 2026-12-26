// The font a PDF gets for letters outside Helvetica's set (#720), from pdf.js's own files; read only when needed.
import { readFile, writeFile } from 'node:fs/promises';
import { pdfjsFiles } from '../app/pdfjs-server.ts';
import type { PdfFonts } from '../export/pdf-font.ts';
import { writePdf } from '../export/pdf-write.ts';

async function pdfFonts(): Promise<PdfFonts> {
  const files = pdfjsFiles(), read = async (n: string) => new Uint8Array(await readFile(files.get(`standard_fonts/LiberationSans-${n}.ttf`)!));
  return { regular: await read('Regular'), bold: await read('Bold') };
}

/** Writes the pages as a PDF, and says which letters could not be printed. */
export async function savePdf(file: string, svgs: string[], title: string): Promise<void> {
  const { bytes, missing } = await writePdf(svgs, title, pdfFonts);
  await writeFile(file, bytes);
  if (missing.length) console.error(`These letters could not be printed and are replaced in the PDF: ${missing.join(' ')}`);
}
