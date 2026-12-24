// The units lengths are shown and typed in, kept per browser (#474). Imported first by main.ts, so every label and
// field is made in the right units from the start; a change reloads the page like a change of language does.
import { reloadKeeping } from './i18n.ts';
import { displayUnits, imperial, isDisplayUnits, setDisplayUnits, showLength, type DisplayUnits } from '../core/display-units.ts';

const KEY = 'home-studio:units';
try { const saved = localStorage.getItem(KEY); if (isDisplayUnits(saved)) setDisplayUnits(saved); } catch { /* storage unavailable */ }

/** The snap steps that make sense in the units shown, in metres. */
export const snapSteps = (u: DisplayUnits = displayUnits()): { metres: number; usual?: boolean }[] =>
  imperial(u) ? [{ metres: 0.0127 }, { metres: 0.0254, usual: true }, { metres: 0.0762 }, { metres: 0.1524 }, { metres: 0.3048 }]
    : [{ metres: 0.01 }, { metres: 0.05, usual: true }, { metres: 0.1 }, { metres: 0.25 }, { metres: 0.5 }];

/** Wire the Settings choice and the status bar's snap steps. `ready`: may the page go now? */
export function mountUnits(choice: HTMLSelectElement, step: HTMLSelectElement, ready: () => boolean): void {
  choice.value = displayUnits();
  choice.onchange = () => {
    const next = choice.value;
    choice.value = displayUnits();                 // until the page really goes
    if (!isDisplayUnits(next) || next === displayUnits() || !ready()) return;
    reloadKeeping(() => { try { localStorage.setItem(KEY, next); } catch { /* storage unavailable */ } });
  };
  document.documentElement.dataset.units = displayUnits();       // wider fields for feet and inches (style.css)
  if (displayUnits() === 'm') return;
  step.replaceChildren(step.options[0]!, ...snapSteps().map((s) => new Option(showLength(s.metres), String(s.metres), !!s.usual, !!s.usual)));
}
