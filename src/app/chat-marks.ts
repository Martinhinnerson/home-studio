// The little markdown agents write whatever they are told (#273): **bold**, `code` and "## headings", so the dock does
// not show the marks. Returns runs of text for text nodes and elements; nothing is ever read as HTML. A mark not yet
// closed (the answer is still streaming) stays as typed.
export interface Mark { tag?: 'strong' | 'code'; text: string }

export function chatMarks(source: string): Mark[] {
  const out: Mark[] = [];
  let at = 0;
  for (const m of source.matchAll(/\*\*(?=\S)([^\n]*?\S)\*\*|`([^`\n]+)`|^#{1,6} +([^\n]+)/gm)) {
    if (m.index > at) out.push({ text: source.slice(at, m.index) });
    out.push(m[2] !== undefined ? { tag: 'code', text: m[2] } : { tag: 'strong', text: (m[1] ?? m[3]!).replaceAll('**', '') });
    at = m.index + m[0].length;
  }
  if (at < source.length) out.push({ text: source.slice(at) });
  return out;
}
