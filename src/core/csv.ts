// One cell of a CSV that people open in a spreadsheet (#799). Pure.

/** A text a spreadsheet would run as a formula (= + - @, a tab or a return first, as a room's name can have) gets a
 *  ' in front and is then shown as it is. Numbers, also signed ones in a text, and a lone sign stay. */
export function plainText(v: string): string {
  return /^[=+\-@\t\r]./s.test(v) && !/^[+-]\d+([.,]\d+)?$/.test(v) ? `'${v}` : v;
}

/** `safe` (the default): no text runs as a formula. Off only for output that programs read. */
export function csvCell(v: unknown, safe = true): string {
  const s = v == null ? '' : typeof v === 'string' && safe ? plainText(v) : String(v);
  return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
