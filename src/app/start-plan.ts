// "Start from a plan picture…" (#715): the file is picked and read first, so that cancelling the picker or a PDF's
// page dialog, or picking something else, leaves the start page as it was. Only then is there a new house.
import { showFileProblem, FileRefused } from './file-problem.ts';
import { t } from './i18n.ts';
import { pickPdfPage, type PickedPage } from './pdf-dialog.ts';
import { isPdf } from './pdf-page.ts';
import { pickPlanFile } from './underlay.ts';
import { imageKind } from './underlay-files.ts';

export function startFromPlan(use: (file: File, picked: PickedPage | undefined) => unknown): void {
  pickPlanFile(async (file) => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (isPdf(bytes)) {
        const picked = await pickPdfPage(bytes, file.name);
        if (picked) await use(file, picked);
      } else if (imageKind(bytes)) await use(file, undefined);
      else showFileProblem(file.name, new FileRefused(file.name, t('it is not a PNG, JPEG or WebP picture, or a PDF.'), t('Pick a picture or PDF of the floor plan.')));
    } catch (e) { showFileProblem(file.name, e); }
  });
}
