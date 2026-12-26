// The tool row along the foot of a narrow screen (#702): when it is wider than the screen it says so. The edge
// that has more is marked (data-more-start, data-more-end; touch.css draws the fade and keeps More at the right
// end), and the lit tool is brought into sight when it changes.

/** Which ends of a row hide something: `scroll` of `width` px shown out of `content`. */
export function hiddenEnds(scroll: number, width: number, content: number): { start: boolean; end: boolean } {
  const over = content - width;
  return { start: over > 1 && scroll > 1, end: over > 1 && scroll < over - 1 };
}

/** How far to scroll so that a button (its left and right edges, from the row's left) is in sight, clear of the
 *  `fade` at each side and of `pinned` px held at the right end. */
export function reveal(left: number, right: number, width: number, pinned: number, fade = 20): number {
  if (left < fade) return left - fade;
  const room = width - pinned - fade;
  return right > room ? Math.min(right - room, left - fade) : 0;
}

export function installToolRow(row: HTMLElement): void {
  let lit = '';
  const mark = () => {
    const { start, end } = hiddenEnds(row.scrollLeft, row.clientWidth, row.scrollWidth);
    row.toggleAttribute('data-more-start', start);
    row.toggleAttribute('data-more-end', end);
  };
  const update = () => {
    const button = row.querySelector<HTMLElement>(':scope > button.on[data-tool]:not([hidden])');
    // shown anew: another tool, another level or another width
    const key = button ? `${button.dataset.tool} ${row.clientWidth} ${row.scrollWidth}` : '';
    if (button && key !== lit && row.scrollWidth > row.clientWidth + 1) {
      const box = row.getBoundingClientRect(), b = button.getBoundingClientRect();
      const more = row.querySelector<HTMLElement>(':scope > #tools-more');
      row.scrollLeft += reveal(b.left - box.left, b.right - box.left, row.clientWidth, more?.offsetWidth ?? 0);
    }
    lit = key;
    mark();
  };
  row.addEventListener('scroll', mark, { passive: true });
  new ResizeObserver(update).observe(row);
  new MutationObserver(update).observe(row, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden'] });
}
