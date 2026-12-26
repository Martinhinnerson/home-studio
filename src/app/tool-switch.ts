// #762: a tool's options may switch to another tool (Walls or Fences to Railings and back: Railings is a mode of
// those, not a rail button of its own). main.ts sets `to` to its setTool; a tool calls railingMode(...).
import type { OptionBar } from './option-bar.ts';
import { t } from './i18n.ts';

export const toolSwitch = { to: (_name: string): void => {} };

/** The "Walls | Railing" or "Fences | Railing" chips at the head of a tool's options: `here` is the tool shown,
 *  `other` the one the first chip stands for. */
export function railingMode(bar: OptionBar, here: 'walls' | 'fences' | 'railings', other: 'walls' | 'fences'): void {
  bar.chips({ id: 'railing-mode', label: t('Draw'), value: here === 'railings' ? 'railings' : other, native: { id: 'railing-mode-native', label: t('Draw') },
    options: [{ value: other, label: other === 'walls' ? t('Walls') : t('Fences & hedges') },
      { value: 'railings', label: t('Railing'), title: t('Draw railings: on decks, balconies, galleries and stairs\' sides, edited like walls') }],
    onPick: (v) => { if (v !== here) toolSwitch.to(v); } });
}
