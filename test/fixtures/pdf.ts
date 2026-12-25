// A small PDF made by hand for the underlay's PDF tests (#477): made-up floor plans, a label in a standard font
// that is not embedded, and (asked for) a script, a link and an encryption dictionary that must do no harm.
export interface Page { width: number; height: number; rotate?: 0 | 90 | 180 | 270; label: string }

const PLAN = (w: number, h: number) => `6 w 0.1 G ${w * 0.1} ${h * 0.15} ${w * 0.8} ${h * 0.7} re S ${w * 0.55} ${h * 0.15} m ${w * 0.55} ${h * 0.85} l S ${w * 0.1} ${h * 0.5} m ${w * 0.3} ${h * 0.5} l S`;

export function pdf(pages: Page[], extra: { script?: boolean; encrypted?: boolean } = {}): Uint8Array {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body);           // object n is objects[n - 1]
  add('');                                                     // 1 catalog, 2 page tree: filled below
  add('');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const kids = pages.map((p) => {
    const content = `${PLAN(p.width, p.height)} BT /F1 36 Tf ${p.width * 0.15} ${p.height * 0.7} Td (${p.label}) Tj ET`;
    const stream = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    const link = extra.script ? ` /Annots [<< /Type /Annot /Subtype /Link /Rect [0 0 ${p.width} ${p.height}] /A << /S /URI /URI (http://example.invalid/linked) >> >>] /AA << /O << /S /JavaScript /JS (app.alert\\(1\\)) >> >>` : '';
    return add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.width} ${p.height}]${p.rotate ? ` /Rotate ${p.rotate}` : ''} /Resources << /Font << /F1 3 0 R >> >> /Contents ${stream} 0 R${link} >>`);
  });
  objects[0] = `<< /Type /Catalog /Pages 2 0 R${extra.script ? ' /OpenAction << /S /JavaScript /JS (app.launchURL\\("http://example.invalid/opened", true\\)) >>' : ''} >>`;
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  const lock = extra.encrypted ? add(`<< /Filter /Standard /V 1 /R 2 /P -4 /O <${'ab'.repeat(32)}> /U <${'cd'.repeat(32)}> >>`) : 0;

  let out = '%PDF-1.7\n';
  const at = objects.map((body, i) => { const here = out.length; out += `${i + 1} 0 obj\n${body}\nendobj\n`; return here; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${lock ? ` /Encrypt ${lock} 0 R /ID [<${'11'.repeat(16)}> <${'11'.repeat(16)}>]` : ''} >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
