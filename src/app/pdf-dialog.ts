// The dialog while a PDF is opened for the underlay (#477): reading, choosing the page from thumbnails when there
// is more than one, and drawing it. Cancel (or Escape) stops the work at any point; errors are said here.
import { openPdf, pagePng, PdfError, type PdfFile } from './pdf-page.ts';
import { t } from './i18n.ts';

export interface PickedPage {
  page: number;
  pages: number;
  png: Uint8Array;
  size: [number, number];             // paper size in points
  currentSize?: [number, number];     // of the page shown before, when choosing another
}

const THUMB = 280;                    // pixels on the longest side, sharp at twice the CSS size

/** The chosen page, drawn; null when cancelled or unreadable. `current`: ask even for one page, and mark that one. */
export function pickPdfPage(bytes: Uint8Array, name: string, current?: number): Promise<PickedPage | null> {
  const stop = new AbortController();
  const dialog = document.createElement('dialog');
  dialog.className = 'pdf-pages';
  dialog.setAttribute('aria-labelledby', 'pdf-pages-title');
  const title = document.createElement('h2'), status = document.createElement('p'), grid = document.createElement('div'), close = document.createElement('button');
  title.id = 'pdf-pages-title';
  title.textContent = name;
  status.setAttribute('role', 'status');
  status.textContent = t('Reading the PDF…');
  grid.className = 'pdf-grid';
  grid.hidden = true;
  close.type = 'button';
  close.className = 'pdf-close';
  close.textContent = t('Cancel');
  dialog.append(title, status, grid, close);
  document.body.append(dialog);

  return new Promise((resolve) => {
    let pdf: PdfFile | null = null, seen: IntersectionObserver | null = null, done = false;
    const finish = (result: PickedPage | null) => {
      if (done) return;
      done = true;
      seen?.disconnect();
      stop.abort();
      pdf?.close();
      dialog.close();
      dialog.remove();
      resolve(result);
    };
    const fail = (e: unknown) => {
      if (done || (e as Error).name === 'AbortError') return;
      seen?.disconnect();
      grid.hidden = true;
      dialog.classList.add('failed');
      status.setAttribute('role', 'alert');
      status.textContent = e instanceof PdfError ? e.message : t('This PDF cannot be read: the file is damaged or incomplete.');
      close.textContent = t('Close');
      close.focus();
    };
    close.onclick = () => finish(null);
    dialog.addEventListener('close', () => finish(null));   // however it was closed
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });
    // the editor's own shortcuts are for the plan behind
    dialog.addEventListener('keydown', (e) => e.stopPropagation());
    dialog.showModal();
    close.focus();

    const use = async (page: number) => {
      try {
        seen?.disconnect();
        grid.hidden = true;
        dialog.classList.remove('choosing');
        status.textContent = t('Drawing page {n}…', { n: page });
        close.focus();
        const file = pdf!, size = await file.size(page);
        const currentSize = current && current <= file.pages ? await file.size(current) : undefined;
        finish({ page, pages: file.pages, size, currentSize, png: page === current ? new Uint8Array() : await pagePng(file, page) });
      } catch (e) { fail(e); }
    };

    const choose = () => {
      const buttons: HTMLButtonElement[] = [];
      // one thumbnail at a time, only the ones in view
      let queue = Promise.resolve();
      seen = new IntersectionObserver((entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          seen!.unobserve(e.target);
          const b = e.target as HTMLButtonElement, n = Number(b.dataset.page);
          queue = queue.then(async () => {
            if (done || grid.hidden) return;
            try {
              const canvas = await pdf!.draw(n, (w, h) => THUMB / Math.max(w, h));
              canvas.setAttribute('aria-hidden', 'true');
              b.querySelector('.pdf-thumb')!.replaceChildren(canvas);
              b.dataset.drawn = '';
            } catch (err) {
              if ((err as Error).name !== 'AbortError') b.querySelector('.pdf-thumb')!.textContent = t('No preview');
            }
          });
        }
      }, { root: grid, rootMargin: '200px' });
      for (let n = 1; n <= pdf!.pages; n++) {
        const b = document.createElement('button'), thumb = document.createElement('span'), label = document.createElement('span');
        b.type = 'button';
        b.dataset.page = String(n);
        thumb.className = 'pdf-thumb';
        label.textContent = t('Page {n}', { n });
        if (n === current) { b.setAttribute('aria-current', 'page'); label.textContent = t('Page {n} (now)', { n }); }
        b.append(thumb, label);
        b.onclick = () => void use(n);
        buttons.push(b);
      }
      grid.replaceChildren(...buttons);
      grid.hidden = false;
      dialog.classList.add('choosing');
      status.textContent = t('Choose the page to trace over ({n} pages).', { n: pdf!.pages });
      grid.onkeydown = (e) => {
        const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (at < 0) return;
        const columns = buttons.filter((b) => b.offsetTop === buttons[0].offsetTop).length;
        const to = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'ArrowDown' ? at + columns
          : e.key === 'ArrowUp' ? at - columns : e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : null;
        if (to === null) return;
        e.preventDefault();
        buttons[Math.max(0, Math.min(buttons.length - 1, to))].focus();
      };
      (buttons[(current ?? 1) - 1] ?? buttons[0]).focus();
      for (const b of buttons) seen.observe(b);
    };

    openPdf(bytes, stop.signal).then((file) => {
      if (done) return file.close();
      pdf = file;
      if (file.pages === 1 && current === undefined) return void use(1);
      choose();
    }).catch(fail);
  });
}
