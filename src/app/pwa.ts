// The published site's own script (#632): the work is in site-app.ts, which reads texts while it loads and so waits for
// the editor's language (#910). Only tools/site.ts adds this script to a page. It comes before the editor's: once the
// person has agreed to a new version and the draft is kept, the browser's own "leave the page?" would ask a second time,
// and Chrome calls the listeners in order.
import { wordsReady } from './lang/ready.ts';
import { leaving } from './leaving.ts';

addEventListener('beforeunload', (e) => { if (leaving.agreed) e.stopImmediatePropagation(); });
void wordsReady.then(() => import('./site-app.ts'));
