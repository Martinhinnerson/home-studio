// Studio inside Home Assistant (#409): the script the integration loads next to the editor's bundle. The work is in
// panel-page.ts, which reads texts while it loads and so waits for the editor's language (#910).
import { wordsReady } from '../app/lang/ready.ts';

void wordsReady.then(() => import('./panel-page.ts'));
