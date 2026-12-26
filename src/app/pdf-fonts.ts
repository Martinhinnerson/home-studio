// The font a PDF gets for letters outside Helvetica's set (#720): Liberation Sans, which pdf.js brings and every
// build already serves beside it. Fetched the first time a drawing needs it, never with the page.
import type { PdfFonts } from '../export/pdf-font.ts';
import { t } from './i18n.ts';

let loading: Promise<PdfFonts> | null = null;
export function pdfFonts(): Promise<PdfFonts> {
  const get = async (name: string) => {
    const r = await fetch(new URL(`pdfjs/standard_fonts/LiberationSans-${name}.ttf`, document.baseURI));
    if (!r.ok) throw Error(`${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  };
  loading ??= Promise.all([get('Regular'), get('Bold')]).then(([regular, bold]) => ({ regular: regular!, bold: bold! }), (e) => { loading = null; throw e; });
  return loading;
}

/** What to say when letters could not be written; empty when all were. */
export const missingLetters = (missing: string[]): string =>
  missing.length ? t('These letters could not be printed and are replaced in the PDF: {letters}', { letters: missing.join(' ') }) : '';
